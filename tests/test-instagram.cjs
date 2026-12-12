const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const requests = [], downloads = [];
const code = 'DAbC001a';
const origin = 'https://www.instagram.com';
const link = origin + '/p/' + code + '/';
const ref = { id: code, kind: 'p', pathname: '/p/' + code + '/', site: 'instagram', handle: 'author' };
const photoLow = 'https://scontent.cdninstagram.com/test/low.jpg?_nc=1';
const photoHigh = 'https://scontent.cdninstagram.com/test/high.jpg?_nc=2';
const videoUrl = 'https://video.fbcdn.net/test/a.mp4?sig=3';
const preview = { code, media_type: 1, display_url: photoLow, owner: { username: 'author' } };
const reel = { code, media_type: 2, video_versions: [
  { url: 'https://video.fbcdn.net/test/a.m3u8', width: 1080, height: 1920 },
  { url: videoUrl, width: 720, height: 1280 }
], user: { username: 'author' }, caption: { text: '短片' } };
const carousel = { code, media_type: 8, carousel_media_count: 2, carousel_media: [
  { media_type: 1, image_versions2: { candidates: [
    { url: photoLow, width: 100, height: 100 }, { url: photoHigh, width: 800, height: 800 }
  ] } }, reel
], user: { username: 'author', full_name: '测试作者' }, caption: { text: '轮播正文' } };

let scripts = [], response = { items: [carousel] }, status = 200;
const document = { getElementById: () => null, createElement: () => ({}), head: { appendChild() {} },
  querySelector: () => null, querySelectorAll: () => scripts.map(value => ({ textContent: JSON.stringify(value) })) };
const context = vm.createContext({
  TextEncoder, URL, AbortSignal, document, location: { hostname: 'www.instagram.com', origin, href: link },
  async fetch(url, options) {
    requests.push(url);
    assert.equal(options.credentials, 'same-origin');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Cookie, undefined);
    return { ok: status === 200, status, json: async () => response };
  },
  GM_info: { downloadMode: 'browser' },
  GM_download(request) { downloads.push(request); },
  GM_xmlhttpRequest() { assert.fail('Instagram must not use a third-party resolver'); }
});
const source = fs.readFileSync(__dirname + '/../x-twitter-mp4-downloader.user.js','utf8');
vm.runInContext(source.replace('  const initial = new Set();',
  '  globalThis.api = { instagramPermalink, instagramId, instagramFile, normalizeInstagramPost, fetchInstagramMedia, resolveMedia, submitDownloads }; return;'),context);
const { instagramPermalink, instagramId, instagramFile, normalizeInstagramPost, fetchInstagramMedia, resolveMedia, submitDownloads } = context.api;
const links = result => Array.from(result.media, x => x.url);

(async () => {
  assert.equal(instagramPermalink('/author/reel/' + code + '/?share=1').id, code);
  assert.equal(instagramPermalink('/stories/author/' + code), null);
  assert.equal(instagramPermalink('https://www.instagram.com.invalid/p/' + code), null);
  const numeric = instagramId(code);
  assert.match(numeric, /^\d+$/);
  assert.equal(instagramId('!!!!!!!!'), '');
  assert.equal(instagramId('zzzzzzzzzzzzzzzzzzzz'), '');
  assert.equal(instagramFile('https://evil.cdninstagram.com.invalid/file.jpg','image'), null);
  assert.equal(instagramFile('blob:https://www.instagram.com/abc','video'), null);
  assert.equal(instagramFile('https://video.fbcdn.net/manifest.mpd','video'), null);
  assert.deepEqual(links(normalizeInstagramPost(carousel, ref)), [photoHigh, videoUrl]);
  assert.deepEqual(links(normalizeInstagramPost(reel, ref)), [videoUrl]);

  scripts = [{ miscellaneous: preview }, { shaped: carousel }];
  const structured = await fetchInstagramMedia(ref);
  assert.deepEqual(links(structured), [photoHigh, videoUrl]);
  assert.equal(requests.length, 0);

  scripts = [];
  const [copy, data] = await Promise.all([resolveMedia(ref), resolveMedia(ref)]);
  assert.equal(copy, data);
  assert.deepEqual(requests, [origin + '/api/v1/media/' + numeric + '/info/']);
  assert.equal(data.authorHandle, 'author');
  assert.equal(submitDownloads(data, null, assert.fail).length, 0);
  assert.deepEqual(downloads.map(d => d.name), ['测试作者@author-轮播正文-1.jpg', '测试作者@author-轮播正文-2.mp4']);
  assert.deepEqual(downloads.map(d => d.url), [photoHigh, videoUrl]);
  assert.ok(downloads.every(d => d.mode === 'browser' && !d.onprogress));
  scripts = [{ shaped: carousel }];
  const newVideo = videoUrl + '&renewed=1';
  response = { items: [{ ...carousel, carousel_media: [carousel.carousel_media[0],
    { ...reel, video_versions: [{ url: newVideo }] }] }] };
  const refreshed = await resolveMedia(ref, true);
  assert.equal(refreshed.media[1].url, newVideo, 'Retry refreshes even a complete embedded carousel');
  scripts = [];
  response = { items: [{ ...carousel, code: 'different' }] };
  await assert.rejects(fetchInstagramMedia(ref), /没有返回对应帖子/);
  response = { items: [{ ...carousel, code: undefined, pk: numeric, carousel_media: [carousel.carousel_media[0]] }] };
  const incomplete = await fetchInstagramMedia(ref);
  assert.equal(incomplete.media.length, 1);
  assert.equal(incomplete.failures.length, 1);
  status = 403;
  await assert.rejects(fetchInstagramMedia(ref), /HTTP 403/);
  const fallback = await fetchInstagramMedia({ ...ref, kind: 'reel', article: { querySelectorAll: () => [{ src: videoUrl }] } });
  assert.deepEqual(links(fallback), [videoUrl]);
  console.log('PASS: Instagram shortcode, CDN scope, post/Reel/carousel, no remote resolver, ordered direct handoff');
})().catch(error => { console.error(error); process.exitCode = 1; });
