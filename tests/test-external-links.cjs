const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(__dirname + '/../x-twitter-mp4-downloader.user.js', 'utf8');
const a = 'https://f.video.weibocdn.com/sample.mp4?signature=keep&expire=123';
const alternate = 'https://f.video.weibocdn.com/alt.mp4?signature=keep2';
const b = 'https://wx1.sinaimg.cn/large/photo.jpg';
const c = 'https://scontent.cdninstagram.com/example/test.jpg?abc=more&oe=ABC';
const mp4 = Uint8Array.from([0, 0, 0, 24, 102, 116, 121, 112, 105, 115, 111, 109]);
const jpg = Uint8Array.from([255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, 1]);
let status = 206;
let mime = 'video/mp4';
let signature = mp4;
let cancelled = 0, blockedByCors = false;
let requests = [];
const getResponseBody = () => ({
  getReader() { return {
    read: async () => ({ value: signature, done: false }),
    cancel: async () => { cancelled++; }
  }; },
  cancel: async () => { cancelled++; }
});
const ctx = vm.createContext({
  TextEncoder, TextDecoder, URL, AbortSignal, Uint8Array, setTimeout, clearTimeout,
  location: { hostname: 'weibo.com', origin: 'https://weibo.com' },
  document: { getElementById: () => null, createElement: () => ({}), head: { appendChild() {} } },
  async fetch(url, options) {
    requests.push(url);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.referrerPolicy, 'no-referrer');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Range, 'bytes=0-63');
    if (blockedByCors) throw new TypeError('CORS failure');
    return { status, headers: { get: () => mime }, body: getResponseBody() };
  },
  GM_xmlhttpRequest() { assert.fail('external probes use the browser fetch transport'); }
});
vm.runInContext(source.replace('  const initial = new Set();',
  '  globalThis.api = { verifyExternalLink, externalMediaLinks }; return;'), ctx);
const { verifyExternalLink, externalMediaLinks } = ctx.api;
(async () => {
  const file = { url:a, extension:'.mp4', index:0 };
  assert.equal(await verifyExternalLink(file, 'weibo'), true);
  assert.equal(cancelled, 1);
  status = 403;
  assert.equal(await verifyExternalLink(file, 'weibo'), false);
  status = 200; mime = 'text/html';
  assert.equal(await verifyExternalLink(file, 'weibo'), false);
  mime = 'video/mp4'; signature = new TextEncoder().encode('<html>denied</html>');
  assert.equal(await verifyExternalLink(file, 'weibo'), false);
  blockedByCors = true;
  mime = 'image/jpeg'; signature = jpg;
  assert.equal(await verifyExternalLink({url:c,extension:'.jpg'}, 'instagram'), null);
  const knownImg = {ref:{site:'instagram'},media:[{url:c,extension:'.jpg',index:0}],failures:[]};
  const corsUnknown = await externalMediaLinks(knownImg, async () => null);
  assert.deepEqual(Array.from(corsUnknown.urls),[c]);
  assert.equal(corsUnknown.unchecked,1);
  const hardDenied = await externalMediaLinks(knownImg, async () => false);
  assert.equal(hardDenied.urls.length,0);
  assert.equal(await verifyExternalLink({url:'https://example.com/test.mp4',extension:'.mp4'}, 'instagram'), false);
  assert.equal(await verifyExternalLink({url:a,extension:'.mov'}, 'weibo'), false);
  const result = {ref:{site:'weibo'},failures:[],media:[
    {...file, variants:[{url:alternate,extension:'.mp4'}]},
    {url:b,extension:'.jpg',index:1},
    {...file,index:2}
  ]};
  let flags = new Map([[alternate,true],[b,true]]);
  const partial = await externalMediaLinks(result, async x=>flags.get(x.url)===true);
  // One output per successfully verified item, original order, no query stripping.
  assert.deepEqual(Array.from(partial.urls),[alternate,b]);
  assert.deepEqual(Array.from(partial.failures,x=>x.index),[2]);
  const xResult = await externalMediaLinks({...result,ref:{}}, () => assert.fail('Existing X route altered'));
  assert.deepEqual(Array.from(xResult.urls),[a,b,a]);
  console.log('PASS: external media only, no referrer/cookie, HTML and HTTP rejection, readable bytes, alternate variant and post order');
})().catch(e => {console.error(e);process.exitCode=1;});
