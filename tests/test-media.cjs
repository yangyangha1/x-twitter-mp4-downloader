const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function element(tag = '') {
  return { tag,
    dataset: {}, style: {}, children: [], events: {}, isConnected: true,
    classList: { add() {} }, setAttribute() {},
    append(...items) {
      for (const child of items) {
        child.remove();
        child.parentElement = this;
        this.children.push(child);
      }
    },
    appendChild(item) { this.append(item); },
    querySelector(selector) {
      if (selector === 'svg path') return this.children.find(x => x.tag === 'svg')?.children.find(x => x.tag === 'path');
      if (selector === '[data-x-mp4-download-complete]') return this.children.find(x => x.dataset.xMp4DownloadComplete);
      return null;
    },
    remove() {
      if (!this.parentElement) return;
      const siblings = this.parentElement.children;
      siblings.splice(siblings.indexOf(this), 1);
      this.parentElement = null;
    },
    addEventListener(name, callback) { this.events[name] = callback; },
    click() { saved.push(this.download); }
  };
}

const video = { type: 'video', url: 'https://video.twimg.com/a.mp4?tag=1', formats: [
  { url: 'https://video.twimg.com/low.mp4', height: 360 },
  { url: 'https://video.twimg.com/high.mp4?tag=29', height: 1080 }
] };
const photo = { type: 'photo', url: 'https://pbs.twimg.com/media/a.jpg' };
const bad = { type: 'video', url: 'https://video.twimg.com/a.m3u8' };
const tweet = { id: '123', text: '正文', author: { name: '用户', screen_name: 'user' }, media: { all: [
  video, photo, { type: 'video', url: 'https://video.twimg.com/b.mp4', formats: [] },
  { type: 'photo', url: 'https://pbs.twimg.com/media/b?format=png&name=small' }
] } };
const ref = { handle: 'user', id: tweet.id };
const saved = [];
const requests = [];
const timers = new Map();
let clipboard;
let respond = () => ({ status: tweet });
let downloadError;
const browserCompletions = [];
let timerId = 0;
const context = vm.createContext({
  TextEncoder,
  URL: class extends URL {
    static createObjectURL() { return 'blob:mock'; }
    static revokeObjectURL() {}
  },
  setTimeout(callback, delay) { timers.set(++timerId, {callback, delay}); return timerId; },
  clearTimeout(id) { timers.delete(id); },
  document: { createElement: element, createElementNS: (_, tag) => element(tag), getElementById() { return null; }, head: element(), body: element() },
  location: { origin: 'https://x.com' },
  GM_info: { downloadMode: 'browser' },
  GM_setClipboard(value) { clipboard = value; },
  GM_download(request) {
    const error = downloadError?.(request);
    if (error) request.onerror({ error });
    else {
      saved.push(request.name);
      assert.equal(request.mode, 'browser');
      assert.equal(decodeURIComponent(new URL(request.url).hash.slice('#xdl-filename='.length)), request.name);
      assert.equal(request.saveAs, false);
      assert.equal(request.onprogress, undefined);
      assert.equal(typeof request.onload, 'function');
      browserCompletions.push(request.onload);
    }
  },
  GM_xmlhttpRequest(request) {
    assert.equal(request.responseType, undefined);
    requests.push(request.url);
    const payload = respond(request.url);
    request.onload({ status: payload.code || 200, responseText: JSON.stringify(payload) });
  }
});
const source = fs.readFileSync(__dirname + '/../x-twitter-mp4-downloader.user.js', 'utf8');
vm.runInContext(source.replace('  const initial = new Set();',
  '  globalThis.api = { collectMedia, buildFilename, submitDownloads, addButtons, getPostReference, resolveMedia, fetchMedia }; return;'), context);
const { collectMedia, buildFilename, submitDownloads, addButtons, getPostReference, resolveMedia, fetchMedia } = context.api;
const noop = () => {};

async function testSources() {
  const { media } = collectMedia(tweet);
  assert.equal(media.length, 4);
  assert.equal(media[0].url, 'https://video.twimg.com/high.mp4?tag=29');
  assert.equal(media[1].url, 'https://pbs.twimg.com/media/a.jpg?name=orig');
  assert.equal(media[3].extension, '.png');
  assert.equal(collectMedia({ media: { videos: [video], photos: [photo] } }).media.length, 2);
  assert.equal(collectMedia({ media: { all: [video, video] } }).media.length, 1);
  const duplicate = { type: 'video', url: 'https://video.twimg.com/high.mp4?tag=31' };
  const deduplicated = collectMedia({ media: { all: [video, duplicate] } });
  assert.equal(deduplicated.media.length, 1);
  assert.equal(deduplicated.total, 1);
  const compact = collectMedia({ media: { all: [video, duplicate, bad, photo] } });
  assert.equal(compact.total, 3);
  assert.equal(compact.failures[0].index, 1);
  assert.equal(compact.media[1].index, 2);
  const mixed = collectMedia({ media: { all: [video, bad, photo, { type: 'photo', url: 'https://evil.test/a.jpg' }] } });
  assert.equal(mixed.media.length, 2);
  assert.equal(mixed.failures.length, 2);
  assert.equal(mixed.media[1].index, 2);
  const variants = [
    { url: 'https://video.twimg.com/vid/720x1280/a.mp4', bitrate: 500 },
    { url: 'https://video.twimg.com/vid/1080x1920/b.mp4', bitrate: 200 },
    { url: 'https://video.twimg.com/vid/1080x1920/c.mp4', bitrate: 300 }
  ];
  respond = url => url.includes('/2/thread/') ? { status: tweet } : { code: 404 };
  const [copy, download] = await Promise.all([resolveMedia(ref), resolveMedia(ref)]);
  assert.equal(copy, download);
  assert.equal(requests.length, 2);
  respond = url => url.includes('/i/status/') ? { tweet } : { code: 404 };
  assert.equal((await fetchMedia(ref)).media.length, 4);
  respond = url => url.includes('/user/status/') ? { tweet } : { code: 404 };
  assert.equal((await fetchMedia(ref)).media.length, 4);
  assert.equal(await resolveMedia(ref), copy);
  assert.equal(requests.length, 12);
  respond = url => url.includes('syndication') ? {
    id_str: ref.id, user: tweet.author, mediaDetails: [
      { type: 'video', video_info: { variants } }, { type: 'photo', media_url_https: photo.url }
    ]
  } : { status: { ...tweet, id: '999' } };
  const embedded = await fetchMedia(ref);
  assert.equal(embedded.media[0].url, variants[2].url);
  assert.equal(embedded.media[1].extension, '.jpg');
  respond = () => ({ code: 404 });
  await assert.rejects(resolveMedia(ref, true), /未获取到.*404/);
  respond = () => ({ tweet: { ...tweet, media: { all: [video, bad, photo] } } });
  const partial = await resolveMedia(ref);
  assert.equal(partial.media.length, 2);
  assert.equal(partial.failures[0].index, 1);
  respond = () => ({ tweet });
  const originalRequest = context.GM_xmlhttpRequest;
  context.GM_xmlhttpRequest = request => {
    if (!request.url.includes('/2/status/')) originalRequest(request);
  };
  const fastResult = await Promise.race([
    fetchMedia(ref),
    new Promise((_, reject) => setImmediate(() => reject(new Error('Slow status blocked the thread endpoint'))))
  ]);
  assert.equal(fastResult.media.length, 4);
  context.GM_xmlhttpRequest = originalRequest;
  return resolveMedia(ref);
}

function testDownloads(result) {
  assert.equal(buildFilename(ref, '正文', '用户', '@user'), '用户@user-正文.mp4');
  const long = buildFilename(ref, '很长的正文😀'.repeat(70), '长名称'.repeat(70), '@user', '.jpg', 1, 2);
  assert.ok(Buffer.byteLength(long, 'utf8') <= 220);
  assert.match(long, /@user-.+-2\.jpg$/u);
  assert.doesNotMatch(long, /[\uD800-\uDFFF]/u);
  assert.equal(buildFilename(ref, '', '', '@user'), 'user@user-123.mp4');
  assert.equal(buildFilename(ref, '正文', '../.', '@user'), '_@user-正文.mp4');
  const failures = submitDownloads(result, null, noop);
  assert.equal(failures.length, 0);
  assert.deepEqual(saved.splice(0), [
    '用户@user-正文-1.mp4', '用户@user-正文-2.jpg', '用户@user-正文-3.mp4', '用户@user-正文-4.png'
  ]);
  context.GM_info.downloadMode = 'native';
  assert.throws(() => submitDownloads(result, null, noop), /浏览器 API/);
  context.GM_info.downloadMode = 'browser';
}

async function testButtons(result) {
  const article = element();
  const link = path => ({
    getAttribute: () => 'https://x.com/' + path,
    closest: selector => selector.startsWith('article') ? article : null,
    querySelector: () => null
  });
  const links = [link('user'), link('quoted/status/789'), link('user/status/123'), link('user/status/123/analytics')];
  const bar = element();
  const player = element();
  const groups = [player];
  article.querySelectorAll = selector => selector === 'a[href]' ? links : groups;
  bar.closest = player.closest = selector => selector.startsWith('article') ? article : null;
  player.querySelector = () => ({});
  bar.querySelector = () => null;
  const action = {
    closest: selector => selector.startsWith('article') ? article : bar,
    matches: selector => selector.includes('[data-engagement-action="share"]')
  };
  bar.querySelectorAll = () => [action];
  assert.equal(getPostReference(article).id, ref.id);
  addButtons(article);
  assert.equal(article.children.length, 1);
  groups.push(bar);
  addButtons(article);
  assert.equal(article.children.length, 0);
  assert.equal(player.children.length, 0);
  assert.equal(bar.children.length, 2);
  bar.children[0].remove();
  addButtons(article);
  addButtons(article);
  assert.equal(bar.children.length, 2);
  const copy = bar.children[0].children[0];
  const button = bar.children[1].children[0];
  const click = { preventDefault() {}, stopPropagation() {} };
  await copy.events.click(click);
  assert.equal(clipboard, result.media.map(item => item.url).join('\r\n'));
  assert.equal(copy.children[1].textContent, '链接');
  assert.equal(copy.dataset.xMp4State, 'success');
  assert.match(copy.title, /已复制 4 条/);
  browserCompletions.length = 0;
  const completion = button.children.at(-1);
  assert.equal(completion.textContent, '');
  downloadError = request => request.name.endsWith('-2.jpg') ? 'not_permitted' : null;
  await button.events.click(click);
  assert.equal(saved.length, 3);
  assert.match(button.title, /第 2 项/);
  browserCompletions[0]();
  browserCompletions[0](); // Duplicate callbacks must not count twice.
  browserCompletions[1]();
  browserCompletions[2]();
  assert.equal(completion.textContent, '');
  downloadError = null;
  await button.events.click(click);
  assert.equal(saved.length, 4);
  assert.equal(saved.at(-1), '用户@user-正文-2.jpg');
  assert.equal(completion.textContent, '');
  browserCompletions[3]();
  assert.equal(completion.textContent, '√');
  downloadError = () => 'not_permitted';
  await button.events.click(click);
  assert.equal([...timers.values()].some(t => t.delay === 1800), false);
  assert.equal(button.disabled, false);
  assert.equal(copy.disabled, false);
  clipboard = '';
  await copy.events.click(click);
  assert.equal(clipboard.split('\r\n').length, 4);
  downloadError = null;
  saved.length = 0;
  links.splice(1, 3, link('user/status/456'));
  respond = () => ({ status: { ...tweet, id: '456', media: { all: [video, bad, photo] } } });
  addButtons(article);
  const partialButton = bar.children[1].children[0];
  assert.equal(partialButton.children.at(-1).textContent, '');
  browserCompletions.length = 0;
  await partialButton.events.click(click);
  assert.equal(saved.length, 2);
  assert.match(partialButton.title, /第 2 项/);
  respond = () => ({ status: { ...tweet, id: '456', media: { all: [video, tweet.media.all[2], photo] } } });
  await partialButton.events.click(click);
  assert.equal(saved.length, 3);
  assert.equal(saved.at(-1), '用户@user-正文-2.mp4');
  browserCompletions[2]();
  browserCompletions[0]();
  assert.equal(partialButton.children.at(-1).textContent, '');
  links.splice(1, 1, link('user/status/567'));
  addButtons(article); // Detach the clicked button, then rebuild the original post.
  links.splice(1, 1, link('user/status/456'));
  addButtons(article);
  const redrawnMarker = bar.children[1].children[0].children.at(-1);
  const originalQuery = context.document.querySelectorAll;
  context.document.querySelectorAll = () => [redrawnMarker.parentElement];
  browserCompletions[1]();
  assert.equal(redrawnMarker.textContent, '√');
  context.document.querySelectorAll = originalQuery;
  links.splice(1, 1, link('user/status/567'));
  addButtons(article);
  links.splice(1, 1, link('user/status/456'));
  addButtons(article);
  assert.equal(bar.children[1].children[0].children.at(-1).textContent, '√');

  const handedOff = [];
  context.GM_download = request => handedOff.push(request);
  const clickDownload = () => bar.children[1].children[0].events.click(click);
  function render(id) {
    links.splice(1, 1, link('user/status/' + id));
    addButtons(article);
    respond = () => ({ status: { ...tweet, id, media: { all: [video, photo] } } });
    return bar.children[1].children[0];
  }
  render('700');
  await clickDownload();
  handedOff[0].onload();
  handedOff[1].onerror({ error: 'not_succeeded' });
  render('701');
  const remounted = render('700');
  assert.match(remounted.title, /第 2 项/);
  await clickDownload();
  assert.equal(handedOff.length, 3);
  assert.equal(handedOff[2].name, handedOff[1].name);
  handedOff[2].onload();
  assert.equal(remounted.dataset.xMp4State, 'success');

  handedOff.length = 0;
  const racing = render('702');
  await clickDownload();
  handedOff[0].onerror();
  await clickDownload();
  handedOff[1].ontimeout();
  handedOff[2].onload();
  handedOff[0].onload(); // A stale terminal event cannot overwrite a newer outcome.
  assert.match(racing.title, /第 2 项/);
  await clickDownload();
  assert.equal(handedOff.length, 4);
  assert.equal(handedOff[3].name, handedOff[1].name);
  handedOff[3].onload();
  assert.equal(racing.dataset.xMp4State, 'success');

  handedOff.length = 0;
  const unique = render('703');
  respond = () => ({ status: { ...tweet, id: '703', media: { all: [video, video] } } });
  await clickDownload();
  assert.equal(handedOff.length, 1);
  assert.equal(handedOff[0].name, '用户@user-正文.mp4');
  handedOff[0].onload();
  assert.equal(unique.dataset.xMp4State, 'success');
}


(async () => {
  const result = await testSources();
  await testDownloads(result);
  await testButtons(result);
  console.log('PASS: parallel lookup, filenames, browser handoff, retries and button recovery');
})().catch(error => { console.error(error); process.exitCode = 1; });
