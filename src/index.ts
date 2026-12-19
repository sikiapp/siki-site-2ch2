// Siki site plugin for たぬき掲示板 (2ch2.net): 雑談たぬき (b.2ch2.net), V (v.2ch2.net) and
// O, the old たぬき (o.2ch2.net).
//
//   https://<host>/<board>/[i/]                                    → board
//   https://<host>/test/read.cgi/<board>/<key>/[<n>…]              → thread [post n]
//
// References use the same host, board and key as the built-in interpreter, so its logs
// (site 2ch2.net) continue. As the built-in, o.2ch2.net's visualtanuki is the board
// o_visualtanuki, apart from v.2ch2.net's visualtanuki.
//
// The site serves no subject.txt or dat (403). Reading: the board's mobile pages for the
// list, SETTING.TXT, and the posts from /test/ajax/get_res.v2.cgi, which the site's own
// thread page uses; the title from the thread page. o.2ch2.net answers 500 for ranges
// that hold some old posts, which its thread pages still show, 20 at a time.
// Writing: /test/bbs.cgi?guid=on in UTF-8 with the thread page's form, as the site's page
// posts it (mode=ajax). See docs/Site_Plugin_2ch_Compatible_Plan.md §14 in the Siki
// repository.

import type {
  BoardInfo, BoardMenuCategory, BoardMenuEntry, BoardRef, FetchResult, Post, PostContext, PostDraft, PostResult,
  SiteContext, SitePlugin, SiteRef, ThreadFetchOptions, ThreadPage, ThreadRef, ThreadRow,
} from '@romtenma/siki-site-plugin-sdk'
import { boardInfoOf, parseSetting, plainText } from '@romtenma/siki-site-plugin-sdk/bbs2ch'

export const HOSTS = ['b.2ch2.net', 'v.2ch2.net', 'o.2ch2.net']
const O_HOST = 'o.2ch2.net'
/** o.2ch2.net's visualtanuki, under the board key the built-in stored it. */
const O_BOARD = 'visualtanuki'
const O_BOARD_KEY = 'o_visualtanuki'

const BOARD_RE = /^[A-Za-z0-9_]{1,64}$/
/** Top-level paths of the sites that are not boards. */
const NOT_BOARDS = new Set(['test', 'lib', 'img', 'i', 'ad', 'css', 'js', 'bbs'])
const KEY_RE = /^\d{9,10}$/

/** The board key Siki stores for a board of the site. */
export const boardKey = (host: string, board: string) => host === O_HOST && board === O_BOARD ? O_BOARD_KEY : board
/** The site's board for a stored board key. */
export const siteBoard = (host: string, key: string) => host === O_HOST && key === O_BOARD_KEY ? O_BOARD : key

const boardOk = (board: string) => BOARD_RE.test(board) && !NOT_BOARDS.has(board.toLowerCase())
const refOk = (ref: SiteRef) => HOSTS.includes(ref.host) && boardOk(ref.board) && (ref.type === 'board' || KEY_RE.test(ref.threadkey))

export const boardUrl = (host: string, board: string) => `https://${host}/${siteBoard(host, board)}/`

/** The three known 2ch2.net boards for BBSMenu. */
export const KNOWN_BOARDS: readonly BoardMenuEntry[] = [
  { title: '雑談たぬき', url: boardUrl('b.2ch2.net', 'zatsudan') },
  { title: 'V系初代たぬき', url: boardUrl('v.2ch2.net', 'visualtanuki') },
  { title: '旧たぬき', url: boardUrl(O_HOST, O_BOARD_KEY) },
]
export const threadUrl = (host: string, board: string, key: string, rest = '') =>
  `https://${host}/test/read.cgi/${siteBoard(host, board)}/${key}/${rest}`
export const listUrl = (host: string, board: string, page: number) => page <= 1
  ? `https://${host}/${siteBoard(host, board)}/i/`
  : `https://${host}/test/pageview.cgi?bbs=${siteBoard(host, board)}&page=${page}&imode=true`
/**
 * Posts after `pre` up to `now`, as the site's thread page asks for them. The site's CDN
 * keeps these answers for hours, so each request has its own `x` (milliseconds), as the
 * built-in sent.
 */
export const resUrl = (host: string, board: string, key: string, pre: number, now: number, x = Date.now()) =>
  `https://${host}/test/ajax/get_res.v2.cgi/${siteBoard(host, board)}/${key}/?pre=${pre}&now=${now}&x=${x}`
export const writeUrl = (host: string) => `https://${host}/test/bbs.cgi?guid=on`

/** Posts a thread may hold, as the built-in set it. */
export const THREAD_LIMIT = 2002
/** Posts asked for at once: more than a thread can hold. */
const SPAN = 3000
/** Posts asked for at once after the site failed a whole range. */
export const CHUNK = 100
/** Posts on a thread page (read.cgi/<from>-<to> shows at most this many). */
export const PAGE = 20
/** The list's pages after the board's own page; the site has had three. */
const MAX_LIST_PAGES = 10

/** The posts and thread pages are Shift_JIS on b and v, UTF-8 on o. The lists are UTF-8. */
export const threadEncoding = (host: string) => host === O_HOST ? 'utf8' : 'cp932'

/**
 * Sent with every read and post, as the built-in did. Without a user agent the site
 * answers 403, and bbs.cgi takes posts only with an iPhone's or iPad's. Cloudflare stops a
 * browser's user agent over HTTP/1.1; this one passes over HTTP/1.1 and HTTP/2.
 */
export const USER_AGENT =
  // 'Monazilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1'
  'Monazilla/5.0 (iPad; CPU OS 17_1_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1.2 Mobile/15E148 Safari/604.1'
const fetchWith = (ctx: SiteContext, url: string, encoding: string) => ctx.fetch(url, { encoding, headers: { 'user-agent': USER_AGENT } })


/**
 * A list title as plain text. The site cuts long titles with dots, sometimes inside a
 * character reference (`&#1.....`); the cut reference is dropped and the dots kept.
 */
export function listTitle(html: string): string {
  let text = html.replace(/<[^>]*>/g, '')
  text = text.replace(/&#?[0-9A-Za-z]*(?=\.{2,}$)/, '')
  return plainText(text)
}

/**
 * The threads of a list page: the board's own page (/<board>/i/, `<a
 * href="/test/read.cgi/<board>/<key>/i?guid=on">`) or a later one (pageview.cgi, `<a
 * href="<key>/i">`). Each is `title(count)`. Other links on the pages (the ranking, the
 * site's notices) are not quoted or have no count.
 */
export function parseList(html: string): ThreadRow[] {
  const rows: ThreadRow[] = []
  for (const m of html.matchAll(/<a href="(?:\/test\/read\.cgi\/[A-Za-z0-9_]+\/)?(\d{9,10})\/i[^"]*">([\s\S]*?)\((\d+)\)<\/a>/g)) {
    const title = listTitle(m[2])
    if (title) rows.push({ threadkey: m[1], title, resCount: Number(m[3]), createdAt: Number(m[1]) * 1000 })
  }
  return rows
}

/** The thread's title from its page's `<title>title - board</title>`; error pages have no board. */
export function pageTitle(html: string): string | undefined {
  const title = html.match(/<title>([\s\S]*?)<\/title>/i)?.[1]
  const at = title?.lastIndexOf(' - ') ?? -1
  return at > 0 ? plainText(title!.slice(0, at)) || undefined : undefined
}

/** get_res.v2.cgi's answer: `success\x04<posts>\x04<total>\x04<updated>`, or nothing when no post is after `pre`. */
export function splitAnswer(text: string): { html: string, total?: number } | undefined {
  if (!text) return { html: '' }
  if (!text.startsWith('success')) return undefined
  const parts = text.split('\x04')
  const total = Number(parts[2])
  return { html: parts[1] ?? '', ...(Number.isInteger(total) && total > 0 ? { total } : {}) }
}

const JST = 9 * 60 * 60 * 1000
const DAY = 24 * 60 * 60 * 1000
const jst = (y: number, mo: number, d: number, h: number, mi: number, s: number) => Date.UTC(y, mo - 1, d, h, mi, s) - JST
const jstYear = (ms: number) => new Date(ms + JST).getUTCFullYear()

/**
 * When a post was written. b.2ch2.net gives the time (`<date time="…">`); old posts on
 * o.2ch2.net's thread pages give yy/MM/dd; the others give MM/dd only. Those take the
 * first year from `floor` (the thread's start, or a post before) on that is not a day
 * before it. The site writes Japan time.
 */
export function postTime(info: string, floor: number): number | undefined {
  const unix = info.match(/<date time="(\d{9,10})\s*"/)?.[1]
  if (unix) return Number(unix) * 1000
  const m = info.replace(/<[^>]*>/g, ' ').match(/(?:(\d{2}|\d{4})\/)?(\d{1,2})\/(\d{1,2}) (\d{1,2}):(\d{2})(?::(\d{2}))?/)
  if (!m) return undefined
  const [mo, d, h, mi, s] = [m[2], m[3], m[4], m[5], m[6] ?? '0'].map(Number)
  if (m[1]) return jst(m[1].length === 2 ? 2000 + Number(m[1]) : Number(m[1]), mo, d, h, mi, s)
  const first = jstYear(floor)
  for (let y = first; y <= first + 2; y++) {
    const t = jst(y, mo, d, h, mi, s)
    if (t >= floor - DAY) return t
  }
  return jst(first, mo, d, h, mi, s)
}

/**
 * The name, as HTML. The link that lets readers message the poster (`〒`, to
 * mbox.2ch2.net) is not part of it.
 */
export function postName(info: string): string {
  const html = info.match(/<span class=name>([\s\S]*?)<\/span>/i)?.[1] ?? ''
  return html.replace(/<a [^>]*mbox\.2ch2\.net[^>]*>[\s\S]*?<\/a>/gi, '').replace(/<[^>]*>/g, '').trim()
}

const withoutName = (info: string) => info.replace(/<span class=name>[\s\S]*?<\/span>/i, '')

/** The poster's ID after `ID:`. A thread starter's posts are `主`, as the built-in showed them. */
export function postId(info: string): string | undefined {
  const m = withoutName(info).match(/ID:([\s\S]*?)(?:<\/d>|<ar>|$)/)
  if (!m) return undefined
  const id = m[1].replace(/<[^>]*>/g, '').replace(/[↓\s]/g, '')
  if (id.includes('主')) return '主'
  return id || undefined
}

/** A body as Siki shows it, as the built-in rewrote it. */
export function postBody(html: string): string {
  return html
    // The site's thread pages close the name's tags after every body.
    .replace(/(?:<\/font><\/b>)+\s*$/i, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    // Replies: <a resnum="7" class=ank href=7i?guid=on>7</a>
    .replace(/<a [^>]*\bresnum=[^>]*>([\s\S]*?)<\/a>/gi, (_all, text: string) => `&gt;&gt;${text.replace(/<[^>]*>/g, '').trim()}`)
    // Links show a cut text or a thumbnail; the built-in showed the address, which Siki links.
    .replace(/<a [^>]*\bhref=(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>[\s\S]*?<\/a>/gi, (_all, a?: string, b?: string, c?: string) => {
      const href = a ?? b ?? c ?? ''
      return href.startsWith('//') ? `https:${href}` : href
    })
    // imgur thumbnails: the image itself, as the built-in.
    .replace(/(i\.imgur\.com\/\w+)\w(\.\w+)\?\d+/g, '$1$2')
    .trim()
}

/**
 * The posts of get_res.v2.cgi's markup or a thread page: `<div class="res" n="<n>">` with
 * an info line (number, name, date, ID, ↓ for sage) and the body. Times without a year
 * follow `floor` (see postTime).
 */
export function parsePosts(html: string, floor: number): Post[] {
  const posts: Post[] = []
  const parts = html.split(/<div class="res" n="(\d+)">/)
  for (let i = 1; i < parts.length; i += 2) {
    const num = Number(parts[i])
    const block = parts[i + 1]
    const info = block.match(/<div class="?info"?[^>]*>([\s\S]*?)<\/div>/i)?.[1]
    const mess = block.match(/<div class="?mess"?[^>]*>/i)
    if (!info || !mess || !(num >= 1)) continue
    // A body is one line: after the tag in get_res.v2.cgi (`…</div>`), on the next line on
    // a thread page (`…</font></b>`, then `</div>`, sometimes with an ad before the post ends).
    const line = block.slice(mess.index! + mess[0].length).replace(/^\r?\n/, '').split('\n', 1)[0]
    const body = postBody(line.replace(/<\/div>\s*$/i, ''))
    const postedAt = postTime(info, floor)
    if (postedAt !== undefined) floor = Math.max(floor, postedAt)
    const id = postId(info)
    posts.push({
      num,
      name: postName(info),
      // The site marks posts written with its sage box.
      ...(/↓/.test(withoutName(info)) ? { mail: 'sage' } : {}),
      ...(postedAt !== undefined ? { postedAt } : { dateText: plainText(withoutName(info).replace(/<a class=num[^>]*>\d+<\/a>:?/, '')) }),
      ...(id ? { id } : {}),
      body,
    })
  }
  return posts
}

/** The thread's post count a thread page shows: `2/80頁 (1589件)`. */
export function pageTotal(html: string): number | undefined {
  const total = Number(html.match(/\d+\/\d+頁\s*\((\d+)件\)/)?.[1])
  return Number.isInteger(total) && total > 0 ? total : undefined
}

/**
 * The posts after `pre`. Where get_res.v2.cgi fails, it is asked CHUNK posts at a time,
 * and a chunk that still fails is read from thread pages. Post numbers can have gaps (a
 * removed post is not shown), so the end is the thread's count, which both give.
 */
async function readPosts(ref: ThreadRef, pre: number, floor: number, ctx: SiteContext): Promise<Post[]> {
  const { host, board, threadkey } = ref
  const encoding = threadEncoding(host)
  const url = resUrl(host, board, threadkey, pre, pre + SPAN)
  const res = await fetchWith(ctx, url, encoding)
  if (res.status === 200) return parsePosts(answerOf(res).html, floor)
  if (res.status < 500) throw new Error(`HTTP ${res.status}`)
  ctx.log.info(`${url} answered HTTP ${res.status}; reading ${CHUNK} posts at a time`)
  const posts: Post[] = []
  const last = () => posts.at(-1)?.postedAt ?? floor
  let total: number | undefined
  for (let from = pre; from < (total ?? pre + THREAD_LIMIT + CHUNK); from += CHUNK) {
    const chunk = await fetchWith(ctx, resUrl(host, board, threadkey, from, from + CHUNK), encoding)
    if (chunk.status === 200) {
      const answer = answerOf(chunk)
      const got = parsePosts(answer.html, last())
      posts.push(...got)
      total = answer.total ?? total
      // Nothing after `from`: the thread ends before it.
      if (!got.length && total === undefined) break
      continue
    }
    if (chunk.status < 500) throw new Error(`HTTP ${chunk.status}`)
    // Some old posts break the site's markup there; its thread pages still show them.
    for (let a = from + 1; a <= from + CHUNK && a <= (total ?? Infinity); a += PAGE) {
      const page = await fetchWith(ctx, threadUrl(host, board, threadkey, `${a}-${a + PAGE - 1}`), encoding)
      if (page.status !== 200) throw new Error(`HTTP ${page.status}`)
      total = pageTotal(page.text) ?? total
      const got = parsePosts(page.text, last()).filter(p => p.num >= a && p.num < a + PAGE)
      posts.push(...got)
      if (total === undefined && !got.length) return posts
    }
  }
  return posts
}

function answerOf(res: FetchResult): { html: string, total?: number } {
  const answer = splitAnswer(res.text)
  if (!answer) throw new Error('get_res.v2.cgi gave no posts')
  return answer
}

/** The title from the thread's first page; a failure leaves the stored title. */
async function readTitle(ref: ThreadRef, ctx: SiteContext): Promise<string | undefined> {
  try {
    const res = await fetchWith(ctx, threadUrl(ref.host, ref.board, ref.threadkey, '1'), threadEncoding(ref.host))
    return res.status === 200 ? pageTitle(res.text) : undefined
  } catch (e) {
    ctx.log.info(`the thread's title could not be read: ${e instanceof Error ? e.message : e}`)
    return undefined
  }
}

/**
 * The fields of the thread page's post form (form1), in the page's order, as the page
 * sends them (its submit_form adds sjis_skip=1&mode=ajax): the hidden fields as given,
 * FROM, mail and MESSAGE from the draft, and the sage box when the mail says sage.
 */
export function replyForm(page: string, draft: PostDraft): Record<string, string> | undefined {
  const html = page.match(/<form[^>]*\bid=["']?form1["']?[^>]*>([\s\S]*?)<\/form>/i)?.[1]
  if (!html) return undefined
  const attr = (tag: string, name: string) =>
    tag.match(new RegExp(`\\s${name}=(?:"([^"]*)"|'([^']*)'|([^\\s>]*))`, 'i'))?.slice(1).find(v => v !== undefined)
  const form: Record<string, string> = {}
  for (const [tag] of html.matchAll(/<(?:input|textarea)\b[^>]*>/gi)) {
    const name = attr(tag, 'name')
    if (!name || name in form) continue
    const type = (attr(tag, 'type') ?? (tag.toLowerCase().startsWith('<textarea') ? 'textarea' : 'text')).toLowerCase()
    if (name === 'FROM') form.FROM = draft.name
    else if (name === 'mail') form.mail = draft.mail
    else if (name === 'MESSAGE') form.MESSAGE = draft.message
    else if (type === 'hidden') form[name] = attr(tag, 'value') ?? ''
    else if (type === 'checkbox' && name === 'sage' && /sage/i.test(draft.mail)) form.sage = attr(tag, 'value') ?? 'checked'
  }
  if (!form.session || !form.bbs || !form.key) return undefined
  form.FROM ??= draft.name
  form.mail ??= draft.mail
  form.MESSAGE ??= draft.message
  form.sjis_skip = '1'
  form.mode = 'ajax'
  return form
}

/**
 * The form as application/x-www-form-urlencoded in UTF-8, as Siki encodes a form body.
 * Sent as a string so that the send's encoding names only the answer's.
 */
export function encodeForm(form: Record<string, string>): string {
  const esc = (text: string) => encodeURIComponent(text).replace(/[!'()~]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())
  return Object.entries(form).map(([k, v]) => `${esc(k)}=${esc(v)}`).join('&')
}

/** bbs.cgi's answer is in the thread pages' encoding: Shift_JIS on b and v (as the built-in read it), UTF-8 on o. */
export const answerEncoding = threadEncoding

/** bbs.cgi's answer, as the built-in read it: success[:<n>], or an error the site wrote. */
export function readAnswer(res: FetchResult): PostResult {
  const text = res.text ?? ''
  const ok = text.match(/^success(?::(\d+))?/m)
  if (ok) {
    const num = Number(ok[1])
    return Number.isInteger(num) && num >= 1 ? { status: 'posted', num } : { status: 'posted' }
  }
  const error = text.match(/エラー:[\s\S]*?<font[^>]*>([\s\S]*?)<\/font>/)?.[1] ?? text.match(/エラー：(.*)/)?.[1] ?? text
  const message = plainText(error).slice(0, 500)
  return { status: 'error', message: message || `書き込めませんでした（HTTP ${res.status}）` }
}

const plugin: SitePlugin = {
  resolveUrl(url: URL): SiteRef | null {
    const host = url.hostname.toLowerCase()
    if (!HOSTS.includes(host) || !/^https?:$/.test(url.protocol)) return null
    const path = url.pathname
    const thread = path.match(/^\/(?:[A-Za-z0-9_]+\/)?test\/read\.cgi\/([^/]+)\/(\d{9,10})(?:\/(.*))?$/)
    if (thread) {
      const [, board, threadkey, rest] = thread
      if (!boardOk(board)) return null
      // …/5, …/5-10, …/5i (the site's own links) name post 5; l50 and i name no post.
      const n = Number(rest?.match(/^(\d+)(?:[-in,]|$)/)?.[1] ?? 0)
      return { type: 'thread', host, board: boardKey(host, board), threadkey, ...(n >= 1 ? { res: n } : {}) }
    }
    const board = path.match(/^\/([^/]+)(?:\/i)?\/?$/)
    if (board && boardOk(board[1])) return { type: 'board', host, board: boardKey(host, board[1]) }
    return null
  },

  buildUrl(ref: SiteRef): string {
    return ref.type === 'board'
      ? boardUrl(ref.host, ref.board)
      : threadUrl(ref.host, ref.board, ref.threadkey, ref.res ? String(ref.res) : '')
  },

  async getBoards(): Promise<BoardMenuCategory[]> {
    return [{ category: 'たぬき掲示板', boards: KNOWN_BOARDS.map(b => ({ ...b })) }]
  },

  async getBoardInfo(ref: BoardRef, ctx: SiteContext): Promise<BoardInfo> {
    if (!refOk(ref)) throw ctx.errors.notFound()
    // SETTING.TXT is Shift_JIS on b and v, UTF-8 on o, whatever the header says.
    const res = await fetchWith(ctx, `${boardUrl(ref.host, ref.board)}SETTING.TXT`, 'auto')
    const info = res.status === 200 ? boardInfoOf(parseSetting(res.text)) : {}
    return { ...info, threadLimit: THREAD_LIMIT }
  },

  async getThreadList(ref: BoardRef, ctx: SiteContext): Promise<ThreadRow[]> {
    if (!refOk(ref)) throw ctx.errors.notFound()
    const read = async (page: number) => {
      const url = listUrl(ref.host, ref.board, page)
      const res = await fetchWith(ctx, url, 'utf8').catch((e: unknown) => {
        if (page === 1) throw e
        ctx.log.info(`${url} could not be read: ${e instanceof Error ? e.message : e}`)
        return undefined
      })
      if (!res) return []
      if (res.status === 200) return parseList(res.text)
      if (page === 1) throw res.status === 404 ? ctx.errors.notFound() : new Error(`HTTP ${res.status}`)
      // The board's own page opens the list; a later page that fails only shortens it.
      ctx.log.info(`${url} answered HTTP ${res.status}`)
      return []
    }
    const pages = await Promise.all([1, 2, 3].map(read))
    for (let page = 4; page <= MAX_LIST_PAGES && pages[pages.length - 1].length; page++) pages.push(await read(page))
    const seen = new Set<string>()
    return pages.flat().filter(row => !seen.has(row.threadkey) && !!seen.add(row.threadkey))
  },

  async getThread(ref: ThreadRef, opts: ThreadFetchOptions, ctx: SiteContext): Promise<ThreadPage> {
    if (!refOk(ref)) throw ctx.errors.notFound()
    const pre = opts.retry ? 0 : Math.max(0, opts.knownCount)
    const created = Number(ref.threadkey) * 1000
    // Times without a year follow the thread's start, or the last fetch for new posts.
    const floor = pre ? Math.max(created, (opts.lastFetchedAt ?? created) - DAY) : created
    const [posts, title] = await Promise.all([
      readPosts(ref, pre, floor, ctx),
      pre === 0 ? readTitle(ref, ctx) : undefined,
    ])
    const fresh = posts.filter(p => p.num > pre)
    if (!fresh.length) throw pre ? ctx.errors.unchanged() : ctx.errors.notFound()
    return { posts: fresh, ...(title ? { title } : {}) }
  },

  post: {
    async reply(ref: ThreadRef, draft: PostDraft, ctx: PostContext): Promise<PostResult> {
      if (!refOk(ref)) return { status: 'error', message: 'スレッドの URL が正しくありません' }
      const referer = threadUrl(ref.host, ref.board, ref.threadkey)
      // The form carries a session the site checks; each thread page gives a fresh one.
      const page = await fetchWith(ctx, threadUrl(ref.host, ref.board, ref.threadkey, '1'), threadEncoding(ref.host))
      if (page.status !== 200) return { status: 'error', message: `スレッドを読めませんでした（HTTP ${page.status}）` }
      const form = replyForm(page.text, draft)
      if (!form) {
        const title = plainText(page.text.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? '')
        return { status: 'error', message: /エラー/.test(title) ? title : 'このスレッドには書き込めません' }
      }
      const res = await ctx.send(writeUrl(ref.host), {
        method: 'POST',
        headers: {
          referer,
          'user-agent': USER_AGENT,
          'content-type': 'application/x-www-form-urlencoded',
          accept: '*/*',
          'upgrade-insecure-requests': '1',
        },
        body: encodeForm(form),
        encoding: answerEncoding(ref.host),
      })
      const result = readAnswer(res)
      if (result.status === 'error') ctx.log.info(`bbs.cgi answered HTTP ${res.status}: ${result.message}`)
      return result
    },
  },
}

export default plugin
