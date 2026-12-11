const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function element() {
  return {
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
let blobType = 'video/mp4';
let downloadError;
let timerId = 0;
const context = vm.createContext({
  URL: class extends URL {
    static createObjectURL() { return 'blob:mock'; }
    static revokeObjectURL() {}
  },
  setTimeout(callback, delay) { timers.set(++timerId, {callback, delay}); return timerId; },
  clearTimeout(id) { timers.delete(id); },
  document: { createElement: element, createElementNS: element, head: element(), body: element() },
  location: { origin: 'https://x.com' },
  GM_setClipboard(value) { clipboard = value; },
  GM_download(request) {
    const error = downloadError?.(request);
    if (error) request.onerror({ error });
    else {
      saved.push(request.name);
      request.onload();
    }
  },
  GM_xmlhttpRequest(request) {
    if (request.responseType === 'blob') {
      request.onload({ status: 200, response: { size: 100, type: blobType } });
      return;
    }
    requests.push(request.url);
    const payload = respond(request.url);
    request.onload({ status: payload.code || 200, responseText: JSON.stringify(payload) });
  }
});
const source = fs.readFileSync(__dirname + '/x-twitter-mp4-downloader.user.js', 'utf8');
vm.runInContext(source.replace('  scan(document);',
  '  globalThis.api = { collectMedia, buildFilename, downloadMedia, downloadAllMedia, addButtons, getPostReference, resolveMedia, fetchMedia }; return;'), context);
const { collectMedia, buildFilename, downloadMedia, downloadAllMedia, addButtons, getPostReference, resolveMedia, fetchMedia } = context.api;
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
  assert.equal(collectMedia({ media: { all: [video, duplicate] } }).media.length, 1);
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
  assert.equal(requests.length, 10);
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
  return resolveMedia(ref);
}

async function testDownloads(result) {
  assert.equal(buildFilename(ref, '正文', '用户', '@user'), '用户@user-正文.mp4');
  assert.equal(buildFilename(ref, '', '用户', 'user'), '用户@user-123.mp4');
  const long = buildFilename(ref, '😀'.repeat(200), '用户', 'user', '.png', 1, 4);
  assert.ok(long.length <= 220 && !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(long));
  const attempted = [];
  const progress = [];
  let active = 0;
  let peak = 0;
  const failures = await downloadAllMedia(result, null, (done, total, message, percent) => {
    progress.push({done, total, percent});
  }, async (url, filename, report) => {
    report('直链下载', {loaded: 50, total: 100});
    attempted.push(filename);
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    if (filename.endsWith('-2.jpg')) throw new Error('网络错误');
  });
  assert.equal(peak, 3);
  assert.equal(progress.at(-1).done, 4);
  assert.ok(progress.some(item => item.percent === '50%'));
  assert.equal(new Set(attempted).size, 4);
  assert.equal(failures.length, 1);
  assert.equal(failures[0].index, 1);
  downloadError = () => 'not_permitted';
  const originalRequest = context.GM_xmlhttpRequest;
  let transfer;
  context.GM_xmlhttpRequest = request => {
    transfer = request;
    return { abort() { request.onabort(); } };
  };
  const stalled = downloadMedia(video.url, 'stalled.mp4', noop);
  const idleTimer = timerId;
  transfer.onprogress({ loaded: 1, total: 2 });
  assert.ok(!timers.has(idleTimer));
  assert.equal(timers.get(timerId).delay, 90000);
  timers.get(timerId).callback();
  await assert.rejects(stalled, /90 秒/);
  context.GM_xmlhttpRequest = originalRequest;
  await downloadMedia(video.url, 'fallback.mp4', noop);
  assert.equal(saved.pop(), 'fallback.mp4');
  blobType = 'text/html';
  await assert.rejects(downloadMedia(video.url, 'bad.mp4', noop), /类型不符/);
  downloadError = () => 'not_succeeded';
  await assert.rejects(downloadMedia(video.url, 'cancel.mp4', noop), /not_succeeded/);
  assert.equal(saved.length, 0);
  downloadError = null;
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
  assert.equal(copy.children[1].textContent, '已复制');
  downloadError = request => request.name.endsWith('-2.jpg') ? 'not_succeeded' : null;
  await button.events.click(click);
  assert.equal(saved.length, 3);
  assert.match(button.title, /第 2 项/);
  downloadError = null;
  await button.events.click(click);
  assert.equal(saved.length, 4);
  assert.equal(saved.at(-1), '用户@user-正文-2.jpg');
  downloadError = () => 'not_succeeded';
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
  await partialButton.events.click(click);
  assert.equal(saved.length, 2);
  assert.match(partialButton.title, /第 2 项/);
  respond = () => ({ status: { ...tweet, id: '456', media: { all: [video, tweet.media.all[2], photo] } } });
  await partialButton.events.click(click);
  assert.equal(saved.length, 3);
  assert.equal(saved.at(-1), '用户@user-正文-2.mp4');
}

(async () => {
  const result = await testSources();
  await testDownloads(result);
  await testButtons(result);
  console.log('PASS: sources, media, filenames, concurrent downloads, retries and button recovery');
})().catch(error => { console.error(error); process.exitCode = 1; });
