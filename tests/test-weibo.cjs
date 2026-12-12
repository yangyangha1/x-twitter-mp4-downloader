const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const requests = [], downloads = [];
const id = 'AbC123xy';
const ref = { site: 'weibo', id, handle: '1234567890' };
const author = { idstr: '9876543210', screen_name: '测试作者' };
const image = 'https://wx1.sinaimg.cn/large/one.jpg';
const motion = 'https://us.sinaimg.cn/livephoto/motion.mov';
const video = 'https://f.video.weibocdn.com/example/one.mp4?token=one';
const streaming = 'https://f.video.weibocdn.com/example/only.m3u8';
const photo = { largest: { url: image }, video: motion };
const playback = { playback_list: [
  { play_info: { url: streaming } }, { play_info: { url: video } }
] };
const sample = { mblogid: id, idstr: '4189191225395228', user: author, text_raw: '测试正文',
  pic_infos: { a: photo },
  mix_media_info: { items: [
    { type: 'pic', data: photo },
    { type: 'video', data: { media_info: playback } },
    { type: 'pic', data: { largest: { url: image } } }
  ] } };
let response = sample;
let status = 200;
let invalidJson = false;
let mediaResponse;


const context = vm.createContext({
  TextEncoder, TextDecoder, URL, AbortSignal, AbortController, setTimeout, clearTimeout,
  location: { hostname: 'weibo.com', origin: 'https://weibo.com' },
  document: {
    getElementById: () => null, createElement: () => ({}), head: { appendChild() {} }
  },
  async fetch(url, options) {
    if (url === video && mediaResponse) {
      assert.equal(options.credentials, 'omit');
      assert.equal(options.referrerPolicy, 'strict-origin-when-cross-origin');
      return mediaResponse;
    }
    requests.push(url);
    assert.equal(options.credentials, 'same-origin');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Cookie, undefined);
    return { ok: status === 200, status,
      json: async () => { if (invalidJson) throw new SyntaxError('HTML'); return response; } };
  },
  GM_info: { downloadMode: 'browser' },
  GM_download(request) { downloads.push(request); },
  GM_xmlhttpRequest() { assert.fail('Weibo should not use a third-party resolver'); }
});
const source = fs.readFileSync(__dirname + '/../x-twitter-mp4-downloader.user.js', 'utf8');
// Execute the unmodified startup and observer against Weibo's native error
// panel. The old script navigated away even if the panel was hidden.
{
  const href = 'https://weibo.com/?layerid=5374563152040409';
  const body = {};
  const errorPanel = { textContent: '抱歉，该昵称目前不存在哦', querySelector: () => null };
  let errorPanels = [errorPanel];
  let observe;
  const pageLocation = { hostname: 'weibo.com', origin: 'https://weibo.com', href,
    replace: () => assert.fail('Weibo navigation must remain native'),
    assign: () => assert.fail('Weibo navigation must remain native') };
  Object.freeze(pageLocation);
  vm.runInNewContext(source, {
    TextEncoder, TextDecoder, URL,
    location: pageLocation,
    document: {
      body, head: { appendChild() {} }, getElementById: () => null, createElement: () => ({}),
      querySelectorAll: selector => selector.includes('_layer_') ? errorPanels : []
    },
    MutationObserver: class { constructor(callback) { observe = callback; } observe() {} }
  });
  assert.equal(typeof observe, 'function');
  errorPanels = [];
  observe([{ target: body, addedNodes: [], removedNodes: [] }]);
  errorPanels = [errorPanel];
  observe([{ target: body, addedNodes: [], removedNodes: [] }]);
  assert.equal(pageLocation.href, href);
}

vm.runInContext(source.replace('  const initial = new Set();',
  '  globalThis.api = { getWeiboReference, getWeiboPermalink, getWeiboLayerId, getWeiboVideoViewer, getWeiboActionBar, collectWeiboMedia, fetchWeiboMedia, resolveMedia, submitDownloads, getWeiboBlob }; return;'), context);
const { getWeiboReference, getWeiboPermalink, getWeiboLayerId, getWeiboVideoViewer, getWeiboActionBar, collectWeiboMedia, fetchWeiboMedia, resolveMedia, submitDownloads, getWeiboBlob } = context.api;
const names = r => Array.from(r.media, x => [x.url, x.extension, x.index]);

(async () => {
  const article = { querySelectorAll: () => links };
  const anchor = (href, { quoted, nested } = {}) => ({
    getAttribute: () => href,
    closest: selector => selector === 'article' ? (nested ? {} : article) : (quoted ? {} : null)
  });
  const own = anchor('/1234567890/AbC123xy?from=feed#comment');
  const alias = anchor('https://www.weibo.com/detail/AbC123xy?from=home');
  const links = [own, anchor('/u/1234567890'), alias,
    anchor('/9876543210/Other123', { quoted: true }),
    anchor('/9876543210/Other456', { nested: true }),
    anchor('https://weibo.com.example.invalid/9876543210/Other789')
  ];
  assert.equal(getWeiboReference(article).id, id);
  assert.equal(getWeiboPermalink(getWeiboReference(article)), 'https://weibo.com/1234567890/AbC123xy');
  links.reverse();
  assert.equal(getWeiboPermalink(getWeiboReference(article)), 'https://weibo.com/1234567890/AbC123xy');
  links.push(anchor('/9876543210/Fake890'));
  assert.equal(getWeiboPermalink(getWeiboReference(article)), null);
  links.pop();
  links.push(anchor('/9876543210/AbC123xy'));
  assert.equal(getWeiboPermalink(getWeiboReference(article)), 'https://weibo.com/detail/AbC123xy');
  links.splice(0, links.length, alias);
  assert.equal(getWeiboPermalink(getWeiboReference(article)), 'https://weibo.com/detail/AbC123xy');
  assert.equal(getWeiboPermalink({ site: 'weibo', id: 'unsafe/id', handle: '1234567890' }), null);
  assert.equal(getWeiboPermalink({ site: 'instagram', id, handle: '1234567890' }), null);
  const layerUrl = 'https://weibo.com/?layerid=5374563152040409';
  const guestUrl = 'https://weibo.com/newlogin?openLoginLayer=0&url=';
  assert.equal(getWeiboLayerId(layerUrl), '5374563152040409');
  assert.equal(getWeiboLayerId(guestUrl + encodeURIComponent(layerUrl)), '5374563152040409');
  assert.equal(getWeiboLayerId(guestUrl.replace('=0&', '=1&') + encodeURIComponent(layerUrl)), null);
  assert.equal(getWeiboLayerId(guestUrl + 'https://example.invalid/?layerid=5374563152040409'), null);
  assert.equal(getWeiboLayerId(layerUrl + '&layerid=5374563152040410'), null);
  assert.equal(getWeiboLayerId('https://weibo.com/?layerid=notapost'), null);
  assert.equal(getWeiboLayerId('https://weibo.com/detail/5374563152040409?layerid=5374563152040409'), null);
  context.location.href = layerUrl;
  const validPanel = { querySelectorAll: () => [modalOnly] };
  const modalOnly = { querySelectorAll: () => [], closest: selector => selector.includes('_layer_') ? validPanel : null };
  const unrelated = { querySelectorAll: () => [], closest: () => null };
  assert.equal(getWeiboPermalink(getWeiboReference(modalOnly)), 'https://weibo.com/detail/5374563152040409');
  assert.equal(getWeiboReference(unrelated), null);
  validPanel.querySelectorAll = () => [modalOnly, modalOnly];
  assert.equal(getWeiboReference(modalOnly), null);
  context.location.href = undefined;

  // The live video viewer puts its player beside the post, not in it.
  const viewerPost = { contains: () => false };
  const viewerPlayer = {};
  const viewerFooter = { closest: selector => selector === 'article' ? viewerPost : null };
  const viewerShell = {
    children: [{ getAttribute: name => name === 'title' ? '关闭弹层' : null }],
    querySelectorAll: selector => selector === '.viewerVideoContainer' ? [viewerPlayer] : [viewerFooter],
    contains: node => node === viewerPost || node === viewerPlayer
  };
  viewerPost.parentElement = { children: [], parentElement: viewerShell };
  viewerPlayer.parentElement = { children: [], parentElement: viewerShell };
  assert.equal(getWeiboVideoViewer(viewerPost).player, viewerPlayer);
  assert.equal(getWeiboVideoViewer(viewerPlayer).article, viewerPost);
  assert.equal(getWeiboVideoViewer({ parentElement: viewerShell }), null);
  viewerShell.children = [];
  assert.equal(getWeiboVideoViewer(viewerPost), null);

  // The right-side share lane and the left engagement cluster sit in one
  // outer layout; the userscript belongs inside the actual engagement row.
  const flex = native => ({ matches: () => true, querySelector: () => native });
  const repost = flex(true), comment = flex(true), like = flex(true), share = flex(false);
  const row = { children: [repost, comment, like] };
  const shell = { children: [flex(true), share] };
  const legacyToolbar = {};
  const footer = {
    closest(selector) { return selector === 'article' ? article : null; },
    querySelectorAll(selector) { return selector === '.woo-box-flex' ? [shell, row] : []; },
    querySelector: () => null
  };
  article.querySelectorAll = () => [footer];
  assert.equal(getWeiboActionBar(article), row);
  footer.querySelectorAll = () => [];
  footer.querySelector = () => legacyToolbar;
  assert.equal(getWeiboActionBar(article), legacyToolbar);
  footer.querySelector = () => null;
  assert.equal(getWeiboActionBar(article), null); // not the raw, stacked <footer>
  assert.equal(requests.length, 0);
  assert.deepEqual(names(collectWeiboMedia(sample)), [[image, '.jpg', 0], [motion, '.mov', 1], [video, '.mp4', 2]]);
  const ordered = collectWeiboMedia({ pic_ids: ['b', 'a'], pic_infos: {
    a: photo, b: { large: { url: '//wx1.sinaimg.cn/large/two.png' } }
  } });
  assert.equal(ordered.media[0].extension, '.png');
  assert.equal(ordered.total, 3);
  const missing = collectWeiboMedia({ pic_ids: ['a', 'b'], pic_infos: { b: { url: image } } });
  assert.equal(missing.total, 2);
  assert.equal(missing.failures[0].index, 0);
  assert.equal(missing.media[0].index, 1);
  const recovered = collectWeiboMedia({ pic_ids: ['a', 'b'], pic_infos: { b: { url: image } },
    pics: [{ pid: 'a', url: 'https://wx1.sinaimg.cn/large/another.png' }] });
  assert.equal(recovered.media.length, 2);
  assert.equal(recovered.media[0].extension, '.png');
  const videoOnly = collectWeiboMedia({ page_info: { type: 'video', media_info: playback } });
  assert.deepEqual(names(videoOnly), [[video, '.mp4', 0]]);
  const extless = collectWeiboMedia({ page_info: { type: 'video', media_info: {
    playback_list: [{ play_info: { url: 'https://f.video.weibocdn.com/file/abc?sign=1', mime: 'video/mp4' } }]
  } } });
  assert.equal(extless.media[0].extension, '.mp4');
  assert.equal(collectWeiboMedia({ page_info: { type: 'video', media_info: { stream_url: streaming } } }).failures.length, 1);
  assert.equal(collectWeiboMedia({ pic_infos: { a: { url: 'https://sinaimg.cn.evil.invalid/large/file.jpg' } } }).media.length, 0);
  assert.equal(collectWeiboMedia({ pic_infos: { a: { url: 'blob:https://wx1.sinaimg.cn/abc' } } }).media.length, 0);

  const [copy, result] = await Promise.all([resolveMedia(ref), resolveMedia(ref)]);
  assert.equal(copy, result);
  assert.deepEqual(requests, ['https://weibo.com/ajax/statuses/show?id=' + id]);
  assert.equal(result.authorHandle, '9876543210');
  assert.equal(result.text, '测试正文');
  const completed = [];
  assert.equal(submitDownloads(result, null, assert.fail, index => completed.push(index)).length, 0);
  assert.deepEqual(downloads.map(x => x.name), [
    '测试作者@9876543210-测试正文-1.jpg', '测试作者@9876543210-测试正文-2.mov',
    '测试作者@9876543210-测试正文-3.mp4'
  ]);
  assert.deepEqual(downloads.map(x => x.url), [image, motion, video]);
  for (const request of downloads) {
    assert.equal(request.mode, 'browser');
    assert.equal(request.onprogress, undefined);
    request.onload();
  }
  assert.deepEqual(completed, [0, 1, 2]);

  response = { mblogid: id, retweeted_status: { ...sample, mblogid: 'Other123', user: { ...author, screen_name: '原作者' } } };
  assert.equal((await fetchWeiboMedia(ref)).authorName, '原作者');
  response = { mblogid: 'Another' };
  await assert.rejects(fetchWeiboMedia(ref), /未返回对应帖子/);
  invalidJson = true;
  await assert.rejects(fetchWeiboMedia(ref), /未返回帖子数据/);
  invalidJson = false;
  status = 403;
  await assert.rejects(fetchWeiboMedia(ref), /HTTP 403/);
  const chosen = { url: video, extension: '.mp4', index: 0 };
  let cancelled = false;
  mediaResponse = { ok: true, status: 200, headers: { get: () => 'text/html' },
    body: { async cancel() { cancelled = true; } } };
  await assert.rejects(getWeiboBlob(chosen), /没有返回完整的原文件/);
  assert.equal(cancelled, true);
  mediaResponse.headers.get = () => 'video/mp4';
  mediaResponse.blob = async () => new Blob(['<!DOCTYPE html>not media']);
  await assert.rejects(getWeiboBlob(chosen), /不是媒体文件/);
  const valid = new Blob([Uint8Array.from([0, 0, 0, 24, 102, 116, 121, 112, 105, 115, 111, 109])],
    {type:'video/mp4'});
  mediaResponse.blob = async () => valid;
  assert.equal(await getWeiboBlob(chosen), valid);
  mediaResponse.status = 206;
  await assert.rejects(getWeiboBlob(chosen), /没有返回完整的原文件/);
  console.log('PASS: Weibo photos, live photo, video, mixed order, repost, scope, and page-context media validation');
})().catch(error => { console.error(error); process.exitCode = 1; });
