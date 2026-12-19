import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'

import { createTestContext, readManifest, runReply, runResolveUrl, runThread, runThreadList, type MockRoute } from '@romtenma/siki-site-plugin-sdk/testing'
import type { FetchInit } from '@romtenma/siki-site-plugin-sdk'
import plugin, { listTitle, listUrl, postTime, resUrl, THREAD_LIMIT, threadUrl, USER_AGENT, writeUrl, encodeForm, answerEncoding } from '../src/index'

// The pages and answers here are written in the form the 2ch2.net sites served them
// (December 2026) rather than copied, so the tests hold no one's posts. ctx.fetch gives
// text already decoded.

const { manifest, errors } = readManifest(join(__dirname, '..'))
const domains = manifest?.domains ?? []
const B = 'b.2ch2.net', V = 'v.2ch2.net', O = 'o.2ch2.net'
const KEY = '1797502673'
const board = { type: 'board', host: B, board: 'zatsudan' } as const
const thread = { type: 'thread', host: B, board: 'zatsudan', threadkey: KEY } as const
const UA = USER_AGENT

/** resUrl without the cache-busting `x`, as the routes are keyed. */
const res = (pre: number, now: number, host = B, b = 'zatsudan', key = KEY) => resUrl(host, b, key, pre, now, 0).replace(/&x=0$/, '')

/** A test ctx whose fetch drops get_res.v2.cgi's `x` before looking up the routes; `urls` keeps what was asked. */
function ctxOf(routes: Record<string, MockRoute>) {
  const ctx = createTestContext({ routes, domains, plugin: { id: '2ch2', version: '1.0.0' } })
  const urls: string[] = []
  const fetch = ctx.fetch.bind(ctx)
  ctx.fetch = (url: string, init?: FetchInit) => {
    urls.push(url)
    return fetch(url.replace(/&x=\d+$/, ''), init)
  }
  return Object.assign(ctx, { urls })
}

const v2 = (posts: string, total: number) => `success\x04${posts}\x04${total}\x041797520158`
const bPost = (n: number, time: number, idHtml: string, body: string, name = '') => [
  `<div class="res" n="${n}">`,
  `<div class="info" resnum="${n}"><a class=num href="#">${n}</a>:<font size=2><span class=name>${name}</span> <d><date time="${time}`,
  `" text="2026/12/17 19:17">2026/12/17 19:17</date>${idHtml}</d></font><ar></ar></div>`,
  `<div class="mess" n="${n}">${body}</div>`,
  '</div>', '<hr>', '',
].join('\n')
const vPost = (n: number, date: string, extra: string, body: string) => [
  `<div class="res" n="${n}">`,
  `<div class="info" resnum="${n}"><a class=num href="#">${n}</a>: ${date}${extra}<ar></ar></div>`,
  `<div class="mess" n="${n}">${body}</div>`,
  '</div>', '<hr>', '',
].join('\n')
/** A post on a thread page (read.cgi), which closes the name's tags after the body. */
const pagePost = (n: number, date: string, body: string, name = '') => [
  `<a name=res></a><div class="res" n="${n}">`,
  `<div class=info><a class=num href=#>${n}</a>:<font size=2><span class=name>${name}</span> <d>${date}</d></font><ar></ar></div>`,
  '<div class=mess>', `${body}</font></b>`, '</div>', n === 2 ? '<!-- ad -->\n</div>' : '</div>', '<hr>', '',
].join('\n')
const threadPage = (title: string, boardTitle: string, posts = '', total = 0, form = '') =>
  `<html><head><title>${title} - ${boardTitle}</title></head><body>\n<font>1/1頁 (${total}件)</font>\n${posts}\n${form}</body></html>`

test('the manifest is valid and declares the domain and replies', () => {
  assert.deepEqual(errors, [])
  assert.equal(manifest?.id, '2ch2')
  assert.deepEqual(manifest?.domains, ['2ch2.net'])
  assert.deepEqual(manifest?.post, { reply: true })
  assert.equal(manifest?.thread, undefined)
})

test('URLs resolve with the built-in interpreter\'s host, board and key; o.2ch2.net\'s visualtanuki is o_visualtanuki', async () => {
  const ctx = createTestContext()
  const resolve = async (url: string) => {
    const r = await runResolveUrl(plugin, url, ctx, domains)
    assert.equal(r.error, undefined, url)
    return r.ref
  }
  assert.deepEqual(await resolve(`https://${B}/zatsudan/`), board)
  assert.deepEqual(await resolve(`https://${B}/zatsudan/i/`), board)
  assert.deepEqual(await resolve(`http://${B}/zatsudan`), board)
  assert.deepEqual(await resolve(`https://${B}/test/read.cgi/zatsudan/${KEY}/`), thread)
  assert.deepEqual(await resolve(`https://${B}/test/read.cgi/zatsudan/${KEY}/i?guid=on`), thread, 'the site\'s own links')
  assert.deepEqual(await resolve(`https://${B}/test/read.cgi/zatsudan/${KEY}/i&i=t`), thread, 'previous-thread links in posts')
  assert.deepEqual(await resolve(`https://${B}/test/read.cgi/zatsudan/${KEY}/7i?guid=on`), { ...thread, res: 7 })
  assert.deepEqual(await resolve(`https://${B}/test/read.cgi/zatsudan/${KEY}/5-10`), { ...thread, res: 5 })
  assert.deepEqual(await resolve(`https://${B}/test/read.cgi/zatsudan/${KEY}/l50`), thread)
  assert.deepEqual(await resolve(`https://${V}/visualtanuki/i/`), { type: 'board', host: V, board: 'visualtanuki' })
  const old = { type: 'thread', host: O, board: 'o_visualtanuki', threadkey: '1318669194' } as const
  assert.deepEqual(await resolve(`https://${O}/visualtanuki/i/`), { type: 'board', host: O, board: 'o_visualtanuki' })
  assert.deepEqual(await resolve(`https://${O}/test/read.cgi/visualtanuki/1318669194/`), old)
  assert.equal(plugin.buildUrl(old), `https://${O}/test/read.cgi/visualtanuki/1318669194/`, 'URLs go to the site\'s board')
  assert.equal(plugin.buildUrl({ type: 'board', host: O, board: 'o_visualtanuki' }), `https://${O}/visualtanuki/`)
  assert.equal(plugin.buildUrl({ ...thread, res: 3 }), `https://${B}/test/read.cgi/zatsudan/${KEY}/3`)
  assert.equal(plugin.buildUrl(board), `https://${B}/zatsudan/`)
  for (const url of [`https://${B}/`, `https://${B}/test/`, `https://${B}/lib/`, `https://${B}/img/xmas/`, `https://${B}/zatsudan/SETTING.TXT`,
    `https://${B}/test/read.cgi/zatsudan/12345/`, 'https://r.2ch2.net/bbs/i/', 'https://mbox.2ch2.net/sp/', 'https://2ch2.net/zatsudan/', 'https://example.org/zatsudan/']) {
    assert.equal((await runResolveUrl(plugin, url, ctx, domains)).ref, null, url)
  }
})

test('the board reads SETTING.TXT and the list from the board\'s page and the pages after it', async () => {
  const BASE = `https://${B}/zatsudan/`
  const ctx = ctxOf({
    [`${BASE}SETTING.TXT`]: 'zatsudan@xxxx\nBBS_TITLE=雑談たぬき\nBBS_NONAME_NAME=\n',
    [listUrl(B, 'zatsudan', 1)]: [
      '<div>2/12<a href=https://v.2ch2.net/test/read.cgi/visualtanuki/1581499189/i?guid=on>【新機能】お知らせ</a></div>',
      `<div key=${KEY} class=tt><a href="/test/read.cgi/zatsudan/${KEY}/i?guid=on">スレの題名11(1586)</a></div>`,
      `<div key=1796548520 class=tt><a href="/test/read.cgi/zatsudan/1796548520/i?guid=on"><i class='fas fa-rss'></i>長い題名の途中で切れ..(988)</a></div>`,
      `<div key=1796883005 class=tt>6<font size=1>人</font> <a href=/test/read.cgi/zatsudan/1796883005/i?guid=on>人数順の題名...(1196)</a></div>`,
    ].join('\n'),
    [listUrl(B, 'zatsudan', 2)]: '<a href="1791450679/i">題名　&#128047;(1419)</a><br> <a href="1797432940/i">題名&#1.....(581)</a><br>',
    [listUrl(B, 'zatsudan', 3)]: `<a href="1775978313/i">三頁目(1030)</a><br> <a href="${KEY}/i">スレの題名11(1587)</a><br>`,
    [listUrl(B, 'zatsudan', 4)]: '<html>no threads</html>',
  })
  assert.deepEqual(await plugin.getBoardInfo!(board, ctx), { title: '雑談たぬき', threadLimit: THREAD_LIMIT })
  const { rows, warnings } = await runThreadList(plugin, board, ctx)
  assert.deepEqual(warnings, [])
  assert.deepEqual(rows.map(r => [r.threadkey, r.title, r.resCount]), [
    [KEY, 'スレの題名11', 1586],
    ['1796548520', '長い題名の途中で切れ..', 988],
    ['1791450679', '題名 🐯', 1419],
    ['1797432940', '題名.....', 581],
    ['1775978313', '三頁目', 1030],
  ], 'notices and the ranking are not threads; a thread that moved between pages is listed once')
  assert.equal(rows[0].createdAt, Number(KEY) * 1000)
  assert.deepEqual(ctx.urls, [`${BASE}SETTING.TXT`, listUrl(B, 'zatsudan', 1), listUrl(B, 'zatsudan', 2), listUrl(B, 'zatsudan', 3), listUrl(B, 'zatsudan', 4)])
  assert.equal(ctx.requests[0].init.encoding, 'auto', 'SETTING.TXT is Shift_JIS on b and v, UTF-8 on o')
  for (const r of ctx.requests.slice(1)) assert.equal(r.init.encoding, 'utf8')
  for (const r of ctx.requests) assert.equal(r.init.headers?.['user-agent'], UA)

  const later = ctxOf({ [listUrl(B, 'zatsudan', 1)]: `<a href="/test/read.cgi/zatsudan/${KEY}/i?guid=on">題名(1)</a>`, [listUrl(B, 'zatsudan', 2)]: { status: 503 } })
  assert.equal((await runThreadList(plugin, board, later)).rows.length, 1, 'a later page that fails only shortens the list')
  await assert.rejects(plugin.getThreadList(board, ctxOf({})), (e: any) => e.code === 'not_found')
  assert.deepEqual(await plugin.getBoardInfo!(board, ctxOf({})), { threadLimit: THREAD_LIMIT })
  assert.equal(listTitle('題名&amp;..'), '題名&..', 'a whole reference before the dots stays')
})

test('a thread on b.2ch2.net is read whole from get_res.v2.cgi, with its title from the thread page', async () => {
  const posts = [
    bPost(1, 1797502673, ` ID:3GQ<a href="?q=ID:主"><font color='blue'>主</font></a>`,
      '本文<br>前スレ<a href="https://b.2ch2.net/test/read.cgi/zatsudan/1797249086/i&i=t">(2ch2ｽﾚ)</a>'),
    bPost(2, 1797502868, '', '!okpic<div><font color=orange><font class="star" color="teal">★</font>画像許可</font></div>'),
    bPost(4, 1797502900, ' ID:<a href=?q=ID:ZFA>ZFA</a>',
      '<a resnum="2" class=ank href=2i?guid=on>2</a><br><a href="https://i.imgur.com/abcdefgh.jpg?123">i.imgur.co</a><div class=twitter><blockquote><a href="https://twitter.com/x/status/1"></a><script async src="https://platform.twitter.com/widgets.js"></script></blockquote></div>',
      '<a href="https://mbox.2ch2.net/sp/?q=00ff&guid=on"><font color=red>〒</font></A></A>名前'),
  ].join('\n')
  const ctx = ctxOf({
    [res(0, 3000)]: v2(posts, 4),
    [threadUrl(B, 'zatsudan', KEY, '1')]: threadPage('スレの題名 - 副題11', '雑談たぬき'),
  })
  const { page, warnings } = await runThread(plugin, thread, ctx)
  assert.deepEqual(warnings, [])
  assert.equal(page.title, 'スレの題名 - 副題11', 'only the board\'s title comes off')
  assert.equal(page.cursor, undefined)
  assert.deepEqual(page.posts, [
    { num: 1, name: '', postedAt: 1797502673000, id: '主', body: '本文<br>前スレhttps://b.2ch2.net/test/read.cgi/zatsudan/1797249086/i&i=t' },
    { num: 2, name: '', postedAt: 1797502868000, body: '!okpic<div><font color=orange><font class="star" color="teal">★</font>画像許可</font></div>' },
    { num: 4, name: '名前', postedAt: 1797502900000, id: 'ZFA', body: '&gt;&gt;2<br>https://i.imgur.com/abcdefg.jpg<div class=twitter><blockquote>https://twitter.com/x/status/1</blockquote></div>' },
  ], 'a removed post (3) leaves a gap; the link to message the poster is not part of the name')
  assert.match(ctx.urls[0], new RegExp(`^${res(0, 3000).replace(/[?.]/g, '\\$&')}&x=\\d+$`), 'each request has its own x: the CDN keeps the answers')
  for (const r of ctx.requests) {
    assert.equal(r.init.encoding, 'cp932')
    assert.equal(r.init.headers?.['user-agent'], UA)
  }

  const none = ctxOf({ [res(0, 3000)]: '' })
  await assert.rejects(plugin.getThread(thread, { knownCount: 0, retry: false }, none), (e: any) => e.code === 'not_found', 'no such thread')
  await assert.rejects(plugin.getThread(thread, { knownCount: 0, retry: false }, ctxOf({ [res(0, 3000)]: '<html>' })), /no posts/)
})

test('an update reads the posts after the stored ones; a year missing from the date follows the thread', async () => {
  // A thread on v.2ch2.net started at 2025-12-31 23:00 JST; v gives MM/dd only.
  const key = String(Date.UTC(2025, 11, 31, 14, 0) / 1000)
  const ref = { type: 'thread', host: V, board: 'visualtanuki', threadkey: key } as const
  const posts = [
    vPost(3, '12/31 23:59', '<font color=red size=9>↓</font>', 'あと一分'),
    vPost(4, '01/01 00:01', ` ID:jac<a href="?q=ID:主"><font color='red'>主</font></a>`, 'あけおめ'),
  ].join('\n')
  const ctx = ctxOf({ [res(2, 3002, V, 'visualtanuki', key)]: v2(posts, 4) })
  const { page } = await runThread(plugin, ref, ctx, { knownCount: 2, lastFetchedAt: Date.UTC(2025, 11, 31, 14, 30) })
  assert.equal(page.title, undefined, 'the title is read with post 1')
  assert.deepEqual(page.posts, [
    { num: 3, name: '', mail: 'sage', postedAt: Date.UTC(2025, 11, 31, 14, 59), body: 'あと一分' },
    { num: 4, name: '', postedAt: Date.UTC(2025, 11, 31, 15, 1), id: '主', body: 'あけおめ' },
  ])
  assert.equal(ctx.urls.length, 1)

  // b answers nothing, o `success\x04\x04<total>`, when no post is after the stored ones.
  await assert.rejects(plugin.getThread(thread, { knownCount: 4, retry: false }, ctxOf({ [res(4, 3004)]: '' })), (e: any) => e.code === 'unchanged')
  await assert.rejects(plugin.getThread(thread, { knownCount: 4, retry: false }, ctxOf({ [res(4, 3004)]: v2('', 4) })), (e: any) => e.code === 'unchanged')
  const retry = ctxOf({ [res(0, 3000)]: v2(bPost(1, 1797502673, '', 'a'), 1) })
  assert.equal((await runThread(plugin, thread, retry, { knownCount: 4, retry: true })).page.posts.length, 1, 'retry reads the whole thread')

  const floor = Date.UTC(2026, 0, 10)
  assert.equal(postTime('12/05/20 21:09', floor), Date.UTC(2012, 4, 20, 12, 9), 'old thread pages give yy/MM/dd')
  assert.equal(postTime('01/09 12:00', floor), Date.UTC(2026, 0, 9, 3, 0), 'a day before the floor is still that year')
  assert.equal(postTime('01/08 12:00', floor), Date.UTC(2027, 0, 8, 3, 0))
  assert.equal(postTime('no date', floor), undefined)
})

test('where o.2ch2.net fails a range, the posts are read in chunks and from thread pages', async () => {
  const key = '1318669194'
  const ref = { type: 'thread', host: O, board: 'o_visualtanuki', threadkey: key } as const
  const posts1to20 = Array.from({ length: 20 }, (_, i) => i + 1).filter(n => n !== 3)
    .map(n => pagePost(n, `11/10/15 ${String(10 + Math.floor(n / 10)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`, `本文${n}`, n === 5 ? '<a href="https://mbox.2ch2.net/sp/?q=00&guid=on"><font color=red>〒</font></A>' : '')).join('')
  const posts21to25 = [21, 22, 23, 24, 25].map(n => pagePost(n, `12/01/0${n - 20} 09:00`, `本文${n}`)).join('')
  const ctx = ctxOf({
    [res(0, 3000, O, 'visualtanuki', key)]: { status: 500 },
    [res(0, 100, O, 'visualtanuki', key)]: { status: 500 },
    [threadUrl(O, 'o_visualtanuki', key, '1-20')]: threadPage('沖縄スレ', 'v系初代たぬきの掲示板', posts1to20, 25),
    [threadUrl(O, 'o_visualtanuki', key, '21-40')]: threadPage('沖縄スレ', 'v系初代たぬきの掲示板', posts21to25, 25),
    [threadUrl(O, 'o_visualtanuki', key, '1')]: threadPage('沖縄スレ', 'v系初代たぬきの掲示板', '', 25),
  })
  const { page, warnings } = await runThread(plugin, ref, ctx)
  assert.deepEqual(warnings, [])
  assert.equal(page.title, '沖縄スレ')
  assert.deepEqual(page.posts.map(p => p.num), [1, 2, ...Array.from({ length: 22 }, (_, i) => i + 4)], 'the missing post 3 does not end the thread')
  assert.equal(page.posts[0].postedAt, Date.UTC(2011, 9, 15, 1, 1))
  assert.equal(page.posts[1].body, '本文2', 'an ad before the post ends is not in the body; the closing tags come off')
  assert.equal(page.posts[3].name, '', 'the link to message the poster is not part of the name')
  assert.equal(page.posts.at(-1)!.postedAt, Date.UTC(2012, 0, 5, 0, 0))
  assert.deepEqual(ctx.urls.map(u => u.replace(/&x=\d+$/, '')), [
    res(0, 3000, O, 'visualtanuki', key), threadUrl(O, 'o_visualtanuki', key, '1'), res(0, 100, O, 'visualtanuki', key),
    threadUrl(O, 'o_visualtanuki', key, '1-20'), threadUrl(O, 'o_visualtanuki', key, '21-40'),
  ], 'the thread\'s count (25) ends the reading')
  assert.ok(ctx.urls[3].startsWith(`https://${O}/test/read.cgi/visualtanuki/`))
  for (const r of ctx.requests) assert.equal(r.init.encoding, 'utf8', 'o.2ch2.net is UTF-8')

  // A chunk that answers gives the count; a later chunk past it is not asked for.
  const chunked = ctxOf({
    [res(0, 3000, O, 'visualtanuki', key)]: { status: 500 },
    [res(0, 100, O, 'visualtanuki', key)]: v2(vPost(1, '10/15 17:59', '', 'a'), 150),
    [res(100, 200, O, 'visualtanuki', key)]: { status: 500 },
    [threadUrl(O, 'o_visualtanuki', key, '101-120')]: { status: 404 },
  })
  await assert.rejects(plugin.getThread(ref, { knownCount: 0, retry: false }, chunked), /HTTP 404/)
})

test('a reply posts the thread page\'s form in UTF-8, as the site\'s page does', async () => {
  const form = [
    '<form method=POST action="/test/read.cgi/zatsudan/1/1-" id="session_form"><input type=hidden name=session value="" id=session><input type=hidden name=mode value="set"></form>',
    '<form id=form1 method="POST" action="/test/bbs.cgi?guid=on">',
    '<input type="hidden" name="guid" value="on">', '<input name="m" value="m" type="hidden">',
    '<input style="display:none" autocomplete=off placeholder="名前" id=from name=FROM size=6>',
    '<input style="display:none" autocomplete=off  placeholder="ﾒｰﾙ" id=mail name=mail size=4>',
    '<textarea class="text" data-name="x" placeholder="めっせーじを入力" id=MESSAGE name=MESSAGE cols=10 rows=2></textarea>',
    '<input type=hidden value="投稿" name=submit id=btn_submit>',
    '<input type="checkbox" id="sage" name="sage" value="checked"  />', '<input type="checkbox" id="use_id" class="checkbox" name="use_id"  value="checked" />',
    '<input name=no_id type=hidden value="checked">', '<input type=hidden name=time value=1797520025 size="5">', '<input type=hidden name=imode value=1>',
    '<input type=hidden name=bbs value=zatsudan>', `<input type=hidden name=key value=${KEY}>`, '<input type=hidden name=sjis_skip value=1>',
    '<input type=hidden name=session value=AoPmxlesiC0>', '</form>',
  ].join('\n')
  let answer = 'success:13'
  const ctx = ctxOf({
    [threadUrl(B, 'zatsudan', KEY, '1')]: threadPage('題名', '雑談たぬき', '', 12, form),
    [`POST ${writeUrl(B)}`]: () => answer,
  })
  const { result } = await runReply(plugin, thread, ctx, { name: '名無し', mail: 'sage', message: '〜テスト～\n2行目' }, domains)
  assert.deepEqual(result, { status: 'posted', num: 13 })
  assert.equal(ctx.requests[0].init.headers?.['user-agent'], UA)
  const [{ url, init }] = ctx.sends
  assert.equal(url, `https://${B}/test/bbs.cgi?guid=on`)
  assert.equal(init.encoding, 'cp932', 'the answer is Shift_JIS on b and v')
  assert.equal(answerEncoding('o.2ch2.net'), 'utf8')
  assert.deepEqual(init.headers, {
    referer: `https://${B}/test/read.cgi/zatsudan/${KEY}/`, 'user-agent': UA,
    'content-type': 'application/x-www-form-urlencoded', accept: '*/*', 'upgrade-insecure-requests': '1',
  })
  assert.equal(typeof init.body, 'string', 'sent as a string, so the encoding is only the answer\'s')
  assert.deepEqual([...new URLSearchParams(init.body as string)], [
    ['guid', 'on'], ['m', 'm'], ['FROM', '名無し'], ['mail', 'sage'], ['MESSAGE', '〜テスト～\n2行目'], ['submit', '投稿'], ['sage', 'checked'],
    ['no_id', 'checked'], ['time', '1797520025'], ['imode', '1'], ['bbs', 'zatsudan'], ['key', KEY], ['sjis_skip', '1'], ['session', 'AoPmxlesiC0'], ['mode', 'ajax'],
  ])

  assert.equal((await runReply(plugin, thread, ctx, { message: 'a' }, domains)).result.status, 'posted')
  assert.equal(new URLSearchParams(ctx.sends[1].init.body as string).get('sage'), null, 'the sage box only with sage in the mail')
  answer = 'success'
  assert.deepEqual((await runReply(plugin, thread, ctx, { message: 'a' }, domains)).result, { status: 'posted' })
  answer = 'エラー：連続投稿ですか？'
  assert.deepEqual((await runReply(plugin, thread, ctx, { message: 'a' }, domains)).result, { status: 'error', message: '連続投稿ですか？' })
  answer = '<html>エラー: <font color=red><b>本文がありません</b></font></html>'
  assert.deepEqual((await runReply(plugin, thread, ctx, { message: 'a' }, domains)).result, { status: 'error', message: '本文がありません' })

  assert.equal(encodeForm({ 'a b': "!'()~*-._ 〜\n", c: '' }), 'a%20b=%21%27%28%29%7E*-._%20%E3%80%9C%0A&c=', 'as Siki encodes a UTF-8 form')

  const gone = ctxOf({ [threadUrl(B, 'zatsudan', KEY, '1')]: '<html><title>エラー：そんなスレないです。</title></html>' })
  assert.deepEqual((await runReply(plugin, thread, gone, { message: 'a' }, domains)).result, { status: 'error', message: 'エラー：そんなスレないです。' })
  assert.equal(gone.sends.length, 0)
})

test('getBoards returns the three known 2ch2.net boards', async () => {
  const categories = await plugin.getBoards!(ctxOf({}))
  assert.deepEqual(categories, [
    {
      category: 'たぬき掲示板',
      boards: [
        { title: '雑談たぬき', url: plugin.buildUrl({ type: 'board', host: B, board: 'zatsudan' }) },
        { title: 'V系初代たぬき', url: plugin.buildUrl({ type: 'board', host: V, board: 'visualtanuki' }) },
        { title: '旧たぬき', url: plugin.buildUrl({ type: 'board', host: O, board: 'o_visualtanuki' }) },
      ],
    },
  ])
})
