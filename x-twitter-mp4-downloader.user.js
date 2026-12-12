// ==UserScript==
// @name         X/Twitter MP4 direct links + download
// @namespace    local.codex
// @version      1.11.0
// @updateURL    https://raw.githubusercontent.com/yangyangha1/x-twitter-mp4-downloader/main/x-twitter-mp4-downloader.user.js
// @downloadURL  https://raw.githubusercontent.com/yangyangha1/x-twitter-mp4-downloader/main/x-twitter-mp4-downloader.user.js
// @description  Copy media links or download images and videos from X/Twitter, Weibo and Instagram posts.
// @match        https://x.com/*
// @match        https://twitter.com/*
// @match        https://weibo.com/*
// @match        https://www.weibo.com/*
// @match        https://www.instagram.com/*
// @match        https://instagram.com/*
// @grant        GM_xmlhttpRequest
// @grant        GM_setClipboard
// @grant        GM_download
// @grant        GM_info
// @connect      api.fxtwitter.com
// @connect      cdn.syndication.twimg.com
// @connect      video.twimg.com
// @connect      pbs.twimg.com
// @connect      sinaimg.cn
// @connect      weibocdn.com
// @connect      cdninstagram.com
// @connect      fbcdn.net
// @run-at       document-idle
// ==/UserScript==

(() => {
  'use strict';

  const weiboPage = /^(?:www\.)?weibo\.com$/i.test(location.hostname || '');
  const instagramPage = /^(?:www\.)?instagram\.com$/i.test(location.hostname || '');
  const postSelector = weiboPage ? 'article' : instagramPage ?
    'article, [role="dialog"], main[data-x-mp4-ig-single]' : 'article, [role="article"]';
  const quoteSelector = weiboPage ? 'blockquote, [class*="retweeted_"], [class*="retweet_"]' :
    instagramPage ? 'blockquote' : '[data-testid="quoteTweet"], blockquote';
  const mediaCache = new Map();
  const pending = new Map();
  const controls = new WeakMap();
  // In-memory only: a new page load starts with no completion marks.
  const downloadStatus = new Map();

  if (document.getElementById('x-mp4-downloader-style')) return;
  const style = document.createElement('style');
  style.id = 'x-mp4-downloader-style';
  style.textContent = `
    [data-x-mp4-group="1"] {
      display: flex !important;
      align-items: center !important;
      justify-content: space-between !important;
      width: 100% !important;
      max-width: none !important;
      gap: 0 !important;
      box-sizing: border-box !important;
    }

    [data-x-mp4-group="1"] > * {
      flex: 0 0 auto !important;
      margin-left: 0 !important;
      margin-right: 0 !important;
      min-width: 0 !important;
    }

    [data-x-mp4-fallback] {
      display: flex;
      justify-content: flex-end;
      gap: clamp(.3em, 1.2vw, .75em);
      width: 100%;
    }

    [data-x-mp4-post-tree] .x-mp4-action-item:not([data-x-mp4-action-owner]),
    [data-x-mp4-post-tree] [data-x-mp4-fallback]:not([data-x-mp4-action-owner]) {
      display: none !important;
    }

    .x-mp4-action-item {
      display: inline-flex !important;
      align-items: center !important;
      justify-content: center !important;
      flex: 0 0 auto !important;
      margin: 0 !important;
      padding: 0 !important;
    }

    .x-mp4-button {
      --x-mp4-icon: 1.45em;
      appearance: none;
      background: transparent;
      border: 0;
      border-radius: 9999px;
      color: rgb(83, 100, 113);
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: .32em;
      min-block-size: 2.55em;
      margin: 0;
      padding-inline: .25em;
      font: inherit;
      font-size: 12px;
      font-weight: 400;
      line-height: 1;
      white-space: nowrap;
    }

    .x-mp4-button:hover,
    .x-mp4-button:focus-visible {
      color: rgb(29, 155, 240);
      background: rgba(29, 155, 240, 0.1);
    }

    .x-mp4-pair {
      display: inline-flex;
      flex: 0 0 auto;
      align-items: center;
      justify-content: center;
      gap: clamp(.3em, 1.2vw, .75em);
      min-inline-size: max-content;
      white-space: nowrap;
    }

    .x-mp4-weibo-slot { flex: 1 1 0%; }

    .x-mp4-button[data-x-mp4-site="weibo"] {
      --x-mp4-icon: 1.12em;
      color: var(--w-sub, #808080);
      background: transparent;
      border-radius: 0;
      min-block-size: 2em;
      font-size: 14px;
    }

    .x-mp4-button[data-x-mp4-site="weibo"]:is(:hover, :focus-visible) {
      color: var(--w-brand, #ff8200);
      background: transparent;
    }

    .x-mp4-button[data-x-mp4-site="instagram"] {
      --x-mp4-icon: 1.45em;
      color: inherit;
      background: transparent;
      min-block-size: 2em;
      font-size: 1rem;
    }

    .x-mp4-button[data-x-mp4-site="instagram"]:is(:hover, :focus-visible) {
      opacity: .7;
    }

    .x-mp4-button:disabled { cursor: default; }
    .x-mp4-button > svg {
      inline-size: var(--x-mp4-icon);
      block-size: var(--x-mp4-icon);
      flex: none;
    }
    .x-mp4-button[data-x-mp4-state="success"] > svg { color: #009a67; }
    .x-mp4-button[data-x-mp4-state="error"] > svg { color: #d94c4c; }
    .x-mp4-button[data-x-mp4-state="partial"] > svg { color: #ad6900; }
    .x-mp4-button[data-x-mp4-state="busy"] > svg {
      animation: x-mp4-spin .9s linear infinite;
    }
    @keyframes x-mp4-spin { to { transform: rotate(1turn); } }
    @media (prefers-reduced-motion: reduce) {
      .x-mp4-button[data-x-mp4-state="busy"] > svg { animation: none; }
    }
    .x-mp4-a11y {
      position: absolute;
      inline-size: 1px;
      block-size: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  `;
  document.head.appendChild(style);

  function getPostReference(article, signals) {
    const posts = new Map();
    const profiles = new Set();
    for (const link of article.querySelectorAll('a[href]')) {
      if (link.closest(postSelector) !== article || link.closest('[data-testid="quoteTweet"], blockquote')) continue;
      let url;
      try {
        url = new URL(link.getAttribute('href'), location.origin);
      } catch {
        continue;
      }
      if (!/^(?:www\.)?(?:x|twitter)\.com$/i.test(url.hostname)) continue;
      const profile = url.pathname.match(/^\/(\w+)\/?$/);
      if (profile) profiles.add(profile[1].toLowerCase());
      const match = url.pathname.match(/^\/(\w+)\/(?:web\/)?status\/(\d+)(?:\/(analytics))?\/?$/);
      if (!match) continue;
      const [, handle, id, analytics] = match;
      const post = posts.get(id) || { handle, id };
      if (analytics) {
        post.analytics = true;
        signals?.analytics.add(id);
      }
      if (link.querySelector('time')) {
        post.timestamp = true;
        signals?.times.add(id);
      }
      posts.set(id, post);
    }
    const all = [...posts.values()];
    const timed = all.filter(post => post.timestamp);
    const stats = all.filter(post => post.analytics);
    // A recycled card can still contain the previous post's analytics link.
    // Wait for the two signals to agree before enabling either action.
    if (timed.length > 1 || stats.length > 1 ||
        (timed.length && stats.length && timed[0] !== stats[0])) return null;
    const matchesAuthor = post => !profiles.size || post.handle === 'i' || profiles.has(post.handle.toLowerCase());
    const candidates = all.filter(matchesAuthor);
    const match = timed[0] || stats[0] || (candidates.length === 1 && candidates[0]);
    if (!match || !matchesAuthor(match)) return null;
    return { handle: match.handle, id: match.id };
  }

  function requestJson(url) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'GET',
        url,
        headers: { Accept: 'application/json' },
        anonymous: true,
        timeout: 8000,
        onload(response) {
          if (response.status < 200 || response.status >= 300) {
            reject(new Error('HTTP ' + response.status));
            return;
          }
          try {
            resolve(JSON.parse(response.responseText));
          } catch {
            reject(new Error('返回格式异常'));
          }
        },
        onerror: () => reject(new Error('网络错误')),
        onabort: () => reject(new Error('请求中断')),
        ontimeout: () => reject(new Error('请求超时'))
      });
    });
  }

  async function fetchMedia(ref) {
    const { id, handle } = ref;
    const fx = 'https://api.fxtwitter.com/';
    const token = (Number(id) / 1e15 * Math.PI).toString(36).replace(/[0.]/g, '');
    const sources = [
      ['FxTwitter v2', fx + '2/status/' + id],
      ['FxTwitter 对话', fx + '2/thread/' + id],
      ['FxTwitter ID', fx + 'i/status/' + id],
      ['X 嵌入页', 'https://cdn.syndication.twimg.com/tweet-result?id=' + id + '&lang=en&token=' + token]
    ];
    if (handle !== 'i') sources.push(['FxTwitter 作者', fx + handle + '/status/' + id]);

    const errors = [];
    let partial;
    let active = true;
    async function lookup([name, url]) {
      try {
        const data = await requestJson(url);
        const tweet = data.status?.id ? data.status : data.tweet || data;
        if (String(tweet.id_str || tweet.id) !== id) throw new Error('未返回对应帖子');
        const { media, failures, total } = collectMedia(tweet);
        if (!media.length) throw new Error(failures[0]?.message || '未找到可用媒体');
        const author = tweet.author || tweet.user;
        const result = {
          ref, media, failures, total,
          text: tweet.text || '',
          authorName: author?.name || author?.display_name || handle,
          authorHandle: author?.screen_name || author?.screenName || author?.username || handle
        };
        if (!failures.length && (!partial || total >= partial.total)) return result;
        if (active && (!partial || (total >= partial.total && media.length > partial.media.length))) partial = result;
        throw new Error('部分媒体不可用');
      } catch (error) {
        if (active) errors.push(name + ' ' + error.message);
        throw error;
      }
    }
    for (const group of [sources.slice(0, 2), sources.slice(2)]) {
      try {
        const result = await Promise.any(group.map(lookup));
        active = false;
        return result;
      } catch {
        // Try the next group of sources.
      }
    }
    if (partial) return partial;
    throw new Error('未获取到可下载媒体。' + errors.join('，'));
  }

  function isMp4Url(value) {
    try {
      const url = new URL(value);
      return url.protocol === 'https:'
        && url.hostname === 'video.twimg.com'
        && /\.mp4$/i.test(url.pathname);
    } catch {
      return false;
    }
  }

  function videoHeight(format) {
    const dimensions = new URL(format.url).pathname.match(/\/(\d+)x(\d+)\//i);
    return Number(format.height) || Number(dimensions?.[2]) || 0;
  }

  function bestMp4(video) {
    const formats = video.formats || video.video_info?.variants || [];
    const candidates = Array.isArray(formats) ? formats.filter(format =>
      isMp4Url(format?.url) && (!format.container || format.container === 'mp4')) : [];
    if (isMp4Url(video.url) && !candidates.some(format => format.url === video.url)) {
      candidates.push({ url: video.url });
    }
    candidates.sort((a, b) => videoHeight(b) - videoHeight(a)
      || (Number(b.bitrate) || 0) - (Number(a.bitrate) || 0));
    return candidates[0]?.url;
  }

  function cleanTweetText(value) {
    return String(value || '').replace(/\s+/g, ' ').trim();
  }

  function photoMedia(value) {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.hostname !== 'pbs.twimg.com'
      || !url.pathname.startsWith('/media/')) throw new Error('图片链接无效');
    const format = (url.searchParams.get('format')
      || url.pathname.match(/\.(jpg|jpeg|png|webp|gif)(?::\w+)?$/i)?.[1] || '').toLowerCase();
    if (!['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(format)) {
      throw new Error('不支持的图片格式');
    }
    url.pathname = url.pathname.replace(/:\w+$/, '');
    url.searchParams.set('name', 'orig');
    url.hash = '';
    return { url: url.href, extension: '.' + format };
  }

  function collectMedia(tweet) {
    const data = tweet.media || {};
    const items = Array.isArray(data.all) && data.all.length ? data.all : tweet.mediaDetails || [
      ...(Array.isArray(data.videos) ? data.videos : []),
      ...(Array.isArray(data.photos) ? data.photos : [])
    ];
    const media = [];
    const failures = [];
    const seen = new Set();
    items.forEach(item => {
      const index = media.length + failures.length;
      try {
        let file;
        if (item.type === 'photo' || (!item.type && !item.formats && !isMp4Url(item.url))) {
          file = photoMedia(item.media_url_https || item.url);
        } else {
          const url = bestMp4(item);
          if (!url) throw new Error('没有可用 MP4');
          file = { url, extension: '.mp4' };
        }
        const key = new URL(file.url);
        key.searchParams.delete('tag');
        key.hash = '';
        if (seen.has(key.href)) return;
        seen.add(key.href);
        media.push({ ...file, index });
      } catch (error) {
        failures.push({ index, message: error.message });
      }
    });
    return { media, failures, total: media.length + failures.length };
  }

  function sanitizeFilename(value) {
    return String(value || '')
      .replace(/[\\/:*?"<>|]/g, '_')
      .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '')
      .replace(/\s+/g, ' ')
      .replace(/[. ]+$/g, '')
      .trim();
  }

  const filenameEncoder = new TextEncoder();

  function truncateFilenamePart(value, maxBytes) {
    let output = '';
    for (const character of value) {
      const bytes = filenameEncoder.encode(character).length;
      if (bytes > maxBytes) break;
      maxBytes -= bytes;
      output += character;
    }
    return output.trimEnd();
  }

  function buildFilename(ref, text, authorName, authorHandle, extension = '.mp4', index = 0, total = 1) {
    const handle = sanitizeFilename(authorHandle || ref.handle).replace(/^@+/, '') || ref.handle || 'i';
    const candidate = sanitizeFilename(authorName) || sanitizeFilename(ref.handle) || handle;
    const suffix = (total > 1 ? '-' + (index + 1) : '') + extension;
    // Allow for both POSIX byte limits and Chrome's duplicate suffix, without splitting Unicode.
    const handleAndSuffix = '@' + handle + '-' + suffix;
    const nameBudget = Math.max(1, Math.min(96, 220 - filenameEncoder.encode(handleAndSuffix + ref.id).length));
    const name = truncateFilenamePart(candidate, nameBudget).replace(/^\.+/, '') || 'X';
    const prefix = name + '@' + handle + '-';
    const budget = Math.max(1, 220 - filenameEncoder.encode(prefix + suffix).length);
    const content = truncateFilenamePart(sanitizeFilename(cleanTweetText(text)), budget)
      || truncateFilenamePart(ref.id, budget);
    return prefix + content + suffix;
  }

  async function resolveMedia(ref, refresh = false) {
    const cacheKey = (ref.site || 'x') + ':' + ref.id;
    const cached = mediaCache.get(cacheKey);
    if (!refresh && cached && cached.expires > Date.now()) return cached.result;
    if (pending.has(cacheKey)) return pending.get(cacheKey);
    mediaCache.delete(cacheKey);
    const request = ref.site === 'weibo' ? fetchWeiboMedia(ref) :
      ref.site === 'instagram' ? fetchInstagramMedia(ref, refresh) : fetchMedia(ref);
    pending.set(cacheKey, request);
    try {
      const result = await request;
      if (!result.failures.length) {
        if (mediaCache.size >= 100) mediaCache.delete(mediaCache.keys().next().value);
        mediaCache.set(cacheKey, { result, expires: Date.now() + 300000 });
      }
      return result;
    } finally {
      pending.delete(cacheKey);
    }
  }

  // Weibo's own post response supplies the same original image and playback data
  // used by its web UI. Resolve only the clicked post; do not fetch feed pages.
  const weiboLayerSelector = '[class*="_layer_"], [role="dialog"]';

  const weiboViewerPlayer = '.viewerVideoContainer';
  const weiboViewerFooter = 'footer[class*="_isInViewer_"]';

  function getWeiboVideoViewer(node) {
    // The player and post footer live in sibling panes in Weibo's video viewer.
    // Require the native close control on their shared shell, not the feed.
    for (let shell = node.parentElement, depth = 0; shell && depth < 6; shell = shell.parentElement, depth++) {
      if (![...shell.children].some(child => child.getAttribute('title') === '关闭弹层')) continue;
      const players = shell.querySelectorAll(weiboViewerPlayer);
      const footers = shell.querySelectorAll(weiboViewerFooter);
      if (players.length !== 1 || footers.length !== 1) return null;
      const article = footers[0].closest('article');
      if (!article || !shell.contains(article) || article.contains(players[0])) return null;
      if (article !== node && players[0] !== node) return null;
      return { shell, article, player: players[0] };
    }
    return null;
  }

  function getWeiboReference(article) {
    const candidates = new Map();
    for (const link of article.querySelectorAll('header a[href]')) {
      if (link.closest(postSelector) !== article || link.closest(quoteSelector)) continue;
      let url;
      try { url = new URL(link.getAttribute('href'), location.origin); } catch { continue; }
      if (url.protocol !== 'https:' || !/^(?:www\.)?weibo\.com$/i.test(url.hostname)) continue;
      const match = url.pathname.match(/^\/(detail|\d{4,24})\/([A-Za-z0-9]{5,24})\/?$/);
      if (!match) continue;
      const [, uid, id] = match;
      const handles = candidates.get(id) || new Set();
      if (uid !== 'detail') handles.add(uid);
      candidates.set(id, handles);
    }
    if (!candidates.size && article.closest) {
      // Some valid single-post overlays omit the date/permalink. Use the
      // requested ID only inside that single visible overlay article.
      const panel = article.closest(weiboLayerSelector);
      const layerId = panel && getWeiboLayerId(location.href);
      if (layerId) {
        const posts = [...panel.querySelectorAll('article')].filter(post =>
          !post.closest(quoteSelector) && post.closest(weiboLayerSelector) === panel);
        if (posts.length === 1 && posts[0] === article) return { site: 'weibo', id: layerId, handle: '' };
      }
    }
    if (candidates.size !== 1) return null;
    const [[id, handles]] = candidates;
    // Prefer the account-specific permalink, regardless of link order. In case
    // of conflicting author aliases, the ID-specific detail URL is safer.
    return { site: 'weibo', id, handle: handles.size === 1 ? handles.values().next().value : '' };
  }

  function getWeiboPermalink(ref) {
    if (ref?.site !== 'weibo' || !/^[A-Za-z0-9]{5,24}$/.test(ref.id || '')) return null;
    const owner = /^\d{4,24}$/.test(ref.handle || '') ? ref.handle : 'detail';
    // Construct from the clicked post's validated path segments only; never
    // use location.href, quoted links, a CDN, query parameters or fragments.
    return 'https://weibo.com/' + owner + '/' + ref.id;
  }

  function getWeiboLayerId(href) {
    let url;
    try { url = new URL(href); } catch { return null; }
    if (url.protocol !== 'https:' || !/^(?:www\.)?weibo\.com$/i.test(url.hostname)) return null;
    // A native guest overlay can be wrapped in a same-origin continuation.
    // Read its post ID only; never follow the continuation ourselves.
    if (url.pathname === '/newlogin' && url.searchParams.get('openLoginLayer') === '0') {
      const continuations = url.searchParams.getAll('url');
      if (continuations.length !== 1) return null;
      let continuation;
      try { continuation = new URL(continuations[0]); } catch { return null; }
      if (continuation.origin !== url.origin) return null;
      url = continuation;
    }
    if (url.pathname !== '/') return null;
    const ids = url.searchParams.getAll('layerid');
    return ids.length === 1 && /^\d{15,20}$/.test(ids[0]) ? ids[0] : null;
  }

  function getWeiboActionBar(article) {
    for (const footer of article.querySelectorAll('footer')) {
      if (footer.closest(postSelector) !== article || footer.closest(quoteSelector)) continue;
      // The detail footer has separate children for engagements and share.
      // Recognize the engagement row by native icon names on distinct flex items;
      // the outer layout also contains these icons, but clustered inside one item.
      const nativeAction = '.woo-font--retweet, .woo-font--comment, .woo-like-main';
      for (const row of footer.querySelectorAll('.woo-box-flex')) {
        const nativeItems = [...row.children].filter(item =>
          item.matches('.woo-box-item-flex') && item.querySelector(nativeAction));
        if (nativeItems.length >= 2) return row;
      }
      // Older / feed layouts use toolbar wrappers with build-specific suffixes.
      for (const button of footer.querySelectorAll('button[class*="toolbar_"], [role="button"][class*="toolbar_"]')) {
        const item = button.closest('[class*="toolbar_item"], .woo-box-item-flex');
        if (item?.parentElement && !item.closest('.x-mp4-weibo-slot') && footer.contains(item.parentElement)) return item.parentElement;
      }
      const explicit = footer.querySelector('[role="toolbar"], [class*="toolbar_wrap"], [class*="toolbar_"] .woo-box-flex');
      if (explicit) return explicit;
    }
    return null;
  }

  function hasWeiboMedia(article) {
    return [...article.querySelectorAll('video, [class*="video-wrap"], [class*="video_wrap"], img')]
      .some(element => {
        if (element.closest(postSelector) !== article || element.closest('header, footer')) return false;
        if (element.tagName !== 'IMG') return true;
        if (element.matches('.woo-picture-img, [class*="focusImg"], [class*="picture-viewer_pic"]')) return true;
        const url = element.currentSrc || element.getAttribute('src') || '';
        return /(?:^|\/)(?:large|orj\d+|mw\d+|bmiddle|thumbnail|small)\//i.test(url)
          && /(?:^|\.)sinaimg\.cn\//i.test(url);
      });
  }

  function weiboMediaUrl(value) {
    if (typeof value !== 'string' || !/^(?:https?:)?\/\//i.test(value.trim())) return null;
    try {
      const url = new URL(value.trim().replace(/^http:\/\//i, 'https://'), 'https://weibo.com');
      if (url.protocol !== 'https:' || url.port || url.username || url.password ||
          !/(^|\.)(sinaimg\.cn|weibocdn\.com)$/i.test(url.hostname)) return null;
      url.hash = '';
      return url;
    } catch {
      return null;
    }
  }

  function weiboFile(value, kind, mediaType = '') {
    const url = weiboMediaUrl(value);
    if (!url) return null;
    const path = url.pathname;
    const suffix = path.match(/\.([a-z0-9]{2,5})$/i)?.[1]?.toLowerCase();
    if (kind === 'video') {
      if (/\.(?:m3u8|mpd|ts|m4s)$/i.test(path)) return null;
      const type = String(mediaType).toLowerCase();
      const extension = /^(?:mp4|mov|webm|m4v)$/.test(suffix || '') ? suffix :
        (!suffix && /^(?:video\/)?(?:mp4|webm)$/.test(type) ? type.split('/').pop() : null);
      return extension ? { url: url.href, extension: '.' + extension } : null;
    }
    return /^(?:jpg|jpeg|png|gif|webp|avif)$/.test(suffix || '') ?
      { url: url.href, extension: '.' + suffix } : null;
  }

  function mediaWithVariants(candidates) {
    const files = [...new Map(candidates.filter(Boolean).map(item => [item.url, item])).values()];
    return files.length ? { ...files[0], variants: files.slice(1, 5) } : null;
  }

  function weiboVideo(media) {
    if (typeof media === 'string') return weiboFile(media, 'video');
    if (!media || typeof media !== 'object') return null;
    const choices = Array.isArray(media.playback_list) ? media.playback_list : [];
    const files = choices.map(item => {
      const info = item?.play_info || item;
      return weiboFile(info?.url, 'video', info?.mime || info?.mime_type || info?.format || info?.type);
    });
    for (const key of ['mp4_1080p_mp4', 'mp4_720p_mp4', 'mp4_hd_url', 'stream_url_hd', 'mp4_sd_url', 'stream_url', 'url']) {
      files.push(weiboFile(media[key], 'video', key.startsWith('mp4_') ? 'mp4' : media.mime_type));
    }
    return mediaWithVariants(files);
  }

  function weiboPhoto(pic) {
    if (!pic || typeof pic !== 'object') return null;
    return mediaWithVariants(['largest', 'original', 'large', 'bmiddle', 'thumbnail', 'url'].map(key => {
      const value = pic[key];
      return weiboFile(typeof value === 'string' ? value : value?.url, 'image');
    }));
  }

  function collectWeiboMedia(post) {
    const media = [], failures = [], seen = new Set();
    let total = 0;
    function add(file, message) {
      if (file && seen.has(file.url)) return;
      const index = total++;
      if (!file) {
        failures.push({ index, message });
        return;
      }
      seen.add(file.url);
      media.push({ ...file, index });
    }
    function addPhoto(pic) {
      add(weiboPhoto(pic), '没有可用图片直链');
      if (pic?.video) add(weiboVideo(pic.video), '没有可用实况视频直链');
    }
    const mixed = post.mix_media_info?.items;
    if (Array.isArray(mixed) && mixed.length) {
      for (const entry of mixed) {
        if (entry?.type === 'video') add(weiboVideo(entry.data?.media_info || entry.data), '没有可直接下载的视频');
        else if (entry?.type === 'pic' || entry?.type === 'image') addPhoto(entry.data?.pic_info || entry.data);
      }
      // Mixed items are ordered and may repeat the entries in pic_infos.
      if (total) return { media, failures, total };
    }
    const pictures = post.pic_infos && typeof post.pic_infos === 'object' ? post.pic_infos : {};
    const ordered = Array.isArray(post.pic_ids) ? post.pic_ids.map(String) : [];
    const ids = [...new Set([...ordered, ...Object.keys(pictures)])];
    const pics = Array.isArray(post.pics) ? post.pics : [];
    // A declared ID without details must keep its slot for a later retry.
    const byId = new Map(pics.map(pic => [String(pic?.pid ?? pic?.pic_id ?? pic?.id), pic]));
    ids.forEach((id, index) => {
      const pic = Object.hasOwn(pictures, id) ? pictures[id] : byId.get(id);
      const aligned = pics.length === ids.length && pics[index];
      addPhoto(pic || (aligned && !aligned.pid && !aligned.pic_id && !aligned.id ? aligned : null));
    });
    if (!ids.length) for (const picture of pics) addPhoto(picture);
    const video = post.page_info?.media_info;
    if (video && (post.page_info.type === 'video' ||
        video.playback_list || video.stream_url || video.stream_url_hd ||
        video.mp4_hd_url || video.mp4_sd_url || video.mp4_1080p_mp4 || video.mp4_720p_mp4)) {
      add(weiboVideo(video), '没有可直接下载的视频（不支持分片流）');
    }
    return { media, failures, total };
  }

  function weiboPostMatches(post, id) {
    return [post?.mblogid, post?.bid, post?.mid, post?.idstr, post?.id]
      .some(value => value !== undefined && value !== null && String(value) === id);
  }

  async function fetchWeiboMedia(ref) {
    const url = new URL('/ajax/statuses/show', location.origin);
    url.searchParams.set('id', ref.id);
    // Keep existing Weibo login cookies on Weibo itself. No account credentials
    // are read by this code or sent to a third-party resolver.
    const response = await fetch(url.href, {
      credentials: 'same-origin', redirect: 'error',
      headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) throw new Error('微博未能返回此帖（HTTP ' + response.status + '），请确认在网页上能打开这条微博');
    let outer;
    try { outer = await response.json(); } catch {
      throw new Error('微博未返回帖子数据，请确认已登录且能打开这条微博');
    }
    if (!weiboPostMatches(outer, ref.id)) throw new Error('微博未返回对应帖子，请确认帖子仍可访问');
    const post = outer.retweeted_status && typeof outer.retweeted_status === 'object' ? outer.retweeted_status : outer;
    const result = collectWeiboMedia(post);
    if (!result.media.length) throw new Error(result.failures[0]?.message || '没有找到可下载的原图或视频直链');
    const fallbackText = String(post.text || '').replace(/<[^>]*>/g, ' ');
    // A textarea decodes HTML entities without interpreting the string as page markup.
    const text = document.createElement('textarea');
    text.innerHTML = fallbackText;
    const author = post.user || {};
    return { ...result, ref,
      text: post.text_raw || text.value || '',
      authorName: author.screen_name || '',
      authorHandle: String(author.idstr || author.id || ref.handle || '')
    };
  }

  // The Instagram adapter reads data already available to the selected post,
  // then falls back to a single same-origin metadata request when needed.
  const instagramAlphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

  function instagramPermalink(value) {
    if (!value) return null;
    try {
      const url = new URL(value, location.origin);
      if (url.protocol !== 'https:' || !/^(?:www\.)?instagram\.com$/i.test(url.hostname)) return null;
      const match = url.pathname.match(/^\/(?:[\w.]+\/)?(p|reel|reels|tv)\/([A-Za-z0-9_-]{5,22})\/?$/);
      if (!match) return null;
      return { id: match[2], kind: match[1], pathname: url.pathname };
    } catch {
      return null;
    }
  }

  function getInstagramReference(article) {
    const links = new Map();
    const times = new Set();
    for (const link of article.querySelectorAll('a[href]')) {
      if (link.closest(postSelector) !== article) continue;
      const parsed = instagramPermalink(link.getAttribute('href'));
      if (!parsed) continue;
      links.set(parsed.id, parsed);
      if (link.querySelector('time')) times.add(parsed.id);
    }
    const page = instagramPermalink(location.href);
    const declaredPage = instagramPermalink(document.querySelector('link[rel="canonical"]')?.getAttribute('href'));
    const onlyArticle = page && declaredPage?.id === page.id && article.matches('article') &&
      document.querySelectorAll('main article').length === 1 && Boolean(article.closest('main'));
    const standalone = article.hasAttribute('data-x-mp4-ig-single') || onlyArticle ||
      (article.matches('[role="dialog"]') && !article.querySelector('article') && Boolean(article.querySelector('video, img')));
    const exact = times.size === 1 ? links.get(times.values().next().value) :
      links.size === 1 ? links.values().next().value :
        page && (links.has(page.id) || (!links.size && standalone)) ? page : null;
    if (!exact) return null;
    let handle = '';
    for (const link of article.querySelectorAll('header a[href]')) {
      const path = link.getAttribute('href') || '';
      const match = path.match(/^\/([A-Za-z0-9_.]{1,30})\/?(?:\?.*)?$/);
      if (match && !['explore', 'accounts', 'stories', 'reels', 'direct'].includes(match[1])) {
        handle = match[1]; break;
      }
    }
    return { ...exact, site: 'instagram', handle, article };
  }

  function getInstagramActionBar(article) {
    for (const label of article.querySelectorAll('svg[aria-label], [role="button"][aria-label], button[aria-label]')) {
      if (label.closest(postSelector) !== article) continue;
      if (!/^(?:like|unlike|赞|取消赞|comment|评论|save|收藏)$/i.test(label.getAttribute('aria-label') || '')) continue;
      const anchor = label.closest('button, [role="button"]');
      for (let row = anchor?.parentElement, level = 0; row && row !== article && level < 5;
        row = row.parentElement, level++) {
        if ([...row.querySelectorAll('button, [role="button"]')].filter(x =>
          x.closest(postSelector) === article && !x.closest('[data-x-mp4-action]')).length >= 2) return row;
      }
    }
    return null;
  }

  function markInstagramDetail() {
    const old = document.querySelector('main[data-x-mp4-ig-single]');
    const route = instagramPermalink(location.href);
    const main = route ? document.querySelector('main') : null;
    // A Reel can have no article wrapper. Only use a lone media scope; never
    // treat the entire scrolling Reels feed as the selected post.
    const target = main && !main.querySelector('article, [role="dialog"]') &&
      main.querySelectorAll('video').length === 1 ? main : null;
    if (old && old !== target) {
      addButtons(old, null, null);
      delete old.dataset.xMp4IgSingle;
      delete old.dataset.xMp4PostTree;
    }
    if (target) target.dataset.xMp4IgSingle = '1';
    return target;
  }

  function instagramId(code) {
    let number = 0n;
    for (const character of code) {
      const digit = instagramAlphabet.indexOf(character);
      if (digit < 0) return '';
      number = number * 64n + BigInt(digit);
    }
    return number > 0n && number < (1n << 64n) ? String(number) : '';
  }

  function instagramFile(value, kind) {
    if (typeof value !== 'string' || !value.startsWith('https://')) return null;
    try {
      const url = new URL(value);
      if (url.port || url.username || url.password ||
          !/(^|\.)(cdninstagram\.com|fbcdn\.net)$/i.test(url.hostname)) return null;
      const suffix = url.pathname.match(/\.([a-z0-9]{2,5})$/i)?.[1]?.toLowerCase();
      if (/\.(?:m3u8|mpd|ts|m4s)$/i.test(url.pathname)) return null;
      if (kind === 'video' && suffix !== 'mp4') return null;
      if (kind === 'image' && !/^(?:jpe?g|png|gif|webp|avif)$/.test(suffix || '')) return null;
      url.hash = '';
      return { url: url.href, extension: '.' + suffix };
    } catch {
      return null;
    }
  }

  function chooseInstagramFile(node) {
    const video = node?.is_video || node?.media_type === 2 || /Video$/.test(node?.__typename || '') ||
      Boolean(node?.video_versions?.length || node?.video_url) || node?.['@type'] === 'VideoObject';
    const variants = video ? node?.video_versions : node?.image_versions2?.candidates || node?.display_resources;
    const ranked = Array.isArray(variants) ? variants.slice().sort((a, b) =>
      ((Number(b?.width || b?.config_width) || 0) * (Number(b?.height || b?.config_height) || 0)) -
      ((Number(a?.width || a?.config_width) || 0) * (Number(a?.height || a?.config_height) || 0))) : [];
    const links = ranked.map(item => item?.url || item?.src);
    if (video) links.push(node?.video_url, node?.contentUrl);
    else links.push(node?.display_url, node?.display_src, typeof node?.image === 'string' ? node.image : node?.image?.url);
    return mediaWithVariants(links.map(link => instagramFile(link, video ? 'video' : 'image')));
  }

  function instagramMatches(node, ref, id) {
    const code = node?.code || node?.shortcode;
    if (typeof code === 'string') return code === ref.id;
    if (node?.['@type'] === 'VideoObject' || node?.['@type'] === 'ImageObject') {
      if ([node.url, node['@id'], node.embedUrl].some(url => instagramPermalink(url)?.id === ref.id)) return true;
    }
    const key = node?.pk ?? node?.id;
    return Boolean(id && (typeof key === 'string' || Number.isSafeInteger(key)) &&
      String(key).split('_')[0] === id);
  }

  function normalizeInstagramPost(node, ref) {
    const list = node.carousel_media || node.edge_sidecar_to_children?.edges;
    const carousel = Array.isArray(list) || node.media_type === 8 || /Sidecar$/.test(node.__typename || '');
    const items = carousel ? Array.isArray(list) ? list.map(item => item?.node || item) : [] : [node];
    const declared = Number(node.carousel_media_count);
    const total = Math.max(items.length, carousel ? 2 : 1,
      Number.isInteger(declared) && declared > 0 && declared <= 50 ? declared : 0);
    if (total > 50) return null;
    const user = node.owner || node.user || {};
    const result = { media: [], failures: [], total,
      ref: { id: ref.id, handle: ref.handle, site: 'instagram' },
      authorHandle: user.username || ref.handle || 'instagram',
      authorName: user.full_name || user.username || ref.handle || 'Instagram',
      text: node.caption?.text || (typeof node.caption === 'string' ? node.caption : '') ||
        node.edge_media_to_caption?.edges?.[0]?.node?.text || node.description || '' };
    for (let index = 0; index < total; index++) {
      const file = chooseInstagramFile(items[index]);
      if (file) result.media.push({ ...file, index });
      else result.failures.push({ index, message: '没有可直接下载的媒体（不支持分片流）' });
    }
    return result;
  }

  function instagramEmbeddedPost(ref, id) {
    let visited = 0, bytes = 0, partial;
    for (const script of document.querySelectorAll('script[type="application/json"], script[type="application/ld+json"]')) {
      const raw = script.textContent || '';
      if (!raw || raw.length > 3_000_000) continue;
      bytes += raw.length;
      if (bytes > 9_000_000) break;
      let data;
      try { data = JSON.parse(raw); } catch { continue; }
      const nodes = [data];
      while (nodes.length && visited++ < 55_000) {
        const node = nodes.pop();
        if (!node || typeof node !== 'object') continue;
        if (instagramMatches(node, ref, id)) {
          const candidate = normalizeInstagramPost(node, ref);
          if (candidate?.media.length && !candidate.failures.length &&
              (!partial || candidate.total >= partial.total)) {
            // Keep scanning so a duplicate first-slide preview cannot beat a
            // carousel with the same shortcode and all of its original media.
            if (!partial || candidate.total > partial.total || partial.failures.length) partial = candidate;
          } else if (candidate && candidate.total > (partial?.total || 0)) {
            partial = candidate;
          }
        }
        for (const child of Object.values(node)) if (child && typeof child === 'object') nodes.push(child);
      }
      if (visited >= 55_000) break;
    }
    return partial;
  }

  function instagramVisibleVideo(ref) {
    if (!['reel', 'reels', 'tv'].includes(ref.kind)) return null;
    const videos = ref.article?.querySelectorAll('video');
    if (!videos || videos.length !== 1) return null;
    const video = videos[0];
    const file = instagramFile(video.currentSrc || video.src, 'video');
    if (!file) return null;
    const handle = ref.handle || 'instagram';
    return { ref: { id: ref.id, handle, site: 'instagram' }, text: '', authorHandle: handle,
      authorName: handle, total: 1, failures: [], media: [{ ...file, index: 0 }] };
  }

  async function fetchInstagramMedia(ref, refresh = false) {
    const id = instagramId(ref.id);
    const pageResult = instagramEmbeddedPost(ref, id);
    if (!refresh && pageResult?.media.length && !pageResult.failures.length && pageResult.total > 1) return pageResult;
    let problem;
    if (id) {
      try {
        const url = new URL('/api/v1/media/' + id + '/info/', location.origin);
        const response = await fetch(url.href, {
          credentials: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(8000),
          // Public identifier for Instagram's web client, not an account credential.
          headers: { Accept: 'application/json', 'X-IG-App-ID': '936619743392459' }
        });
        if (!response.ok) throw new Error('Instagram 无法读取此帖（HTTP ' + response.status + '）');
        const data = await response.json();
        const node = Array.isArray(data.items) && data.items.find(item => instagramMatches(item, ref, id));
        if (!node) throw new Error('Instagram 没有返回对应帖子');
        const result = normalizeInstagramPost(node, ref);
        if (result?.media.length && result.total >= (pageResult?.total || 0) &&
            result.media.length >= (pageResult?.media.length || 0)) return result;
      } catch (error) { problem = error; }
    }
    if (pageResult?.media.length && (!pageResult.failures.length || pageResult.total > 1)) return pageResult;
    const visible = !pageResult?.failures.length ? instagramVisibleVideo(ref) : null;
    if (visible) return visible;
    throw problem || new Error('未找到可直下的 Instagram 媒体，请打开帖子或 Reel 后再试');
  }

  function createSvgIcon(pathData, size = 18) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');

    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', pathData);
    svg.appendChild(path);
    return svg;
  }

  const buttonPaths = {
    link: 'M15 8V6.5A2.5 2.5 0 0 0 12.5 4h-6A2.5 2.5 0 0 0 4 6.5v6A2.5 2.5 0 0 0 6.5 15H8 M10.5 8h7A2.5 2.5 0 0 1 20 10.5v7a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 8 17.5v-7A2.5 2.5 0 0 1 10.5 8z',
    download: 'M12 3v12 M7.5 10.5 12 15l4.5-4.5 M5 20h14',
    busy: 'M20 12a8 8 0 1 1-8-8',
    sent: 'M12 3v11 M8 10l4 4 4-4 M4 16v4h16v-4',
    success: 'M5 12l4 4L19 6',
    error: 'M12 8v5 M12 16h.01 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0',
    partial: 'M12 8v5 M12 16h.01 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0'
  };

  function paintAction(button, state, message, idleIcon) {
    button.dataset.xMp4State = state;
    button.querySelector('svg path').setAttribute('d', buttonPaths[state === 'idle' ? idleIcon : state]);
    button.title = message;
    button.setAttribute('aria-description', message);
    button.setAttribute('aria-busy', String(state === 'busy'));
    const marker = button.querySelector('[data-x-mp4-download-complete]');
    if (marker) {
      marker.textContent = state === 'success' ? '√' : '';
      button.disabled = state === 'sent' || (state === 'busy' && button.dataset.xMp4Site !== 'weibo');
    }
  }

  function createActionItem() {
    const wrapper = document.createElement('div');
    wrapper.className = 'x-mp4-action-item';
    wrapper.dataset.xMp4Action = '1';
    wrapper.dataset.xMp4ActionOwner = '1';
    wrapper.dataset.xMp4CurrentAction = '1';
    return wrapper;
  }

  function weiboResponseType(type, extension) {
    const mime = String(type || '').split(';')[0].trim().toLowerCase();
    const expected = {
      '.mp4': ['video/mp4'], '.m4v': ['video/mp4', 'video/x-m4v'],
      '.mov': ['video/quicktime', 'video/mp4'], '.webm': ['video/webm'],
      '.jpg': ['image/jpeg', 'image/jpg'], '.jpeg': ['image/jpeg', 'image/jpg'],
      '.png': ['image/png'], '.gif': ['image/gif'], '.webp': ['image/webp'], '.avif': ['image/avif']
    }[extension];
    return expected?.includes(mime) === true;
  }

  function matchesExternalSignature(bytes, extension) {
    if (bytes.length < 12) return false;
    const tag = (lo, hi) => String.fromCharCode(...bytes.subarray(lo, hi));
    switch (extension) {
      case '.mp4': return tag(4, 8) === 'ftyp';
      case '.jpg': case '.jpeg': return bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
      case '.png': return bytes[0] === 137 && tag(1, 4) === 'PNG';
      case '.gif': return /^GIF8[79]a$/.test(tag(0, 6));
      case '.webp': return tag(0, 4) === 'RIFF' && tag(8, 12) === 'WEBP';
      case '.avif': return tag(4, 8) === 'ftyp' && /^avi[fs]$/.test(tag(8, 12));
      default: return false;
    }
  }

  async function externalStreamMatches(body, extension) {
    if (!body?.getReader) return false;
    const reader = body.getReader();
    const bytes = new Uint8Array(24);
    let count = 0;
    try {
      while (count < 12) {
        const chunk = await reader.read();
        if (chunk.done) break;
        const part = chunk.value.subarray(0, bytes.length - count);
        bytes.set(part, count);
        count += part.length;
      }
      return matchesExternalSignature(bytes.subarray(0, count), extension);
    } finally {
      // Stop immediately even if a CDN ignored the Range request.
      try { await reader.cancel(); } catch { /* request already ended */ }
    }
  }

  async function verifyExternalLink(item, site) {
    const allowed = site === 'weibo' ? weiboMediaUrl(item.url) :
      instagramFile(item.url, item.extension === '.mp4' ? 'video' : 'image');
    if (!allowed || !/^\.(mp4|jpe?g|png|gif|webp|avif)$/.test(item.extension)) return false;
    try {
      const response = await fetch(item.url, {
        method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer',
        redirect: 'error', cache: 'no-store', headers: { Range: 'bytes=0-63' },
        signal: AbortSignal.timeout(4000)
      });
      if (![200, 206].includes(response.status) ||
          !weiboResponseType(response.headers.get('content-type'), item.extension)) {
        await response.body?.cancel();
        return false;
      }
      return await externalStreamMatches(response.body, item.extension);
    } catch (error) {
      // A CORS or transport error does not establish that the URL fails in an address bar.
      return error.name === 'TypeError' ? null : false;
    }
  }

  async function instagramChoice(item, probe, failedUrl) {
    const candidates = [item, ...(item.variants || [])].slice(0, 5);
    // On explicit retry, prefer a different URL over the last failed transfer.
    if (failedUrl) candidates.sort((a, b) => Number(a.url === failedUrl) - Number(b.url === failedUrl));
    const first = await probe(candidates[0], 'instagram');
    const checks = first === true ? [true] :
      [first, ...await Promise.all(candidates.slice(1).map(file => probe(file, 'instagram')))];
    // CORS can hide a valid signed URL. A definitive HTTP rejection cannot.
    const verified = checks.indexOf(true);
    const chosen = verified < 0 ? checks.indexOf(null) : verified;
    if (chosen < 0) return null;
    const { url, extension } = candidates[chosen];
    const variants = candidates.filter((_, i) => i !== chosen && checks[i] !== false)
      .map(({ url, extension }) => ({ url, extension }));
    return { file: { index: item.index, url, extension, variants }, unchecked: verified < 0 };
  }

  async function externalMediaLinks(result, probe = verifyExternalLink, retry = null) {
    if (!result.ref.site) return { urls: result.media.map(item => item.url), failures: result.failures, unchecked: 0 };
    const urls = new Array(result.media.length).fill(null);
    let next = 0, unchecked = 0;
    async function worker() {
      while (next < result.media.length) {
        const i = next++, item = result.media[i];
        if (retry && !retry.has(item.index)) continue;
        if (result.ref.site === 'instagram') {
          const choice = await instagramChoice(item, probe, retry?.get(item.index)?.url);
          if (!choice) continue;
          // Cache the actual file (including its extension), not just clipboard text.
          result.media[i] = choice.file;
          urls[i] = choice.file.url;
          if (choice.unchecked) unchecked++;
        } else {
          const candidates = [item, ...(item.variants || [])].slice(0, 5);
          for (const candidate of candidates) {
            if (await probe(candidate, result.ref.site) === true) { urls[i] = candidate.url; break; }
          }
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(3, result.media.length) }, worker));
    const failures = [...result.failures, ...result.media.flatMap((item, i) =>
      urls[i] || (retry && !retry.has(item.index)) ? [] :
        [{ index: item.index, message: '没有验证到可匿名读取的 MP4／图片地址' }])];
    const key = result.ref.site + ':' + result.ref.id;
    if (failures.length && mediaCache.get(key)?.result === result) mediaCache.delete(key);
    return { urls: urls.filter(Boolean), media: result.media.filter((_, i) => urls[i]), failures, unchecked };
  }

  const fileNameFor = (result, item) => buildFilename(result.ref, result.text, result.authorName,
    result.authorHandle, item.extension, item.index, result.total);

  async function getWeiboBlob(item, signal) {
    if (!weiboMediaUrl(item.url)) throw new Error('不是微博媒体地址');
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal?.throwIfAborted();
    signal?.addEventListener('abort', cancel, { once: true });
    // Time out inactivity, not the total duration of a large, healthy video.
    let timer;
    function resetDeadline() {
      clearTimeout(timer);
      timer = setTimeout(cancel, 45000);
    }
    resetDeadline();
    try {
      const response = await fetch(item.url, {
        credentials: 'omit', redirect: 'error', signal: controller.signal,
        referrerPolicy: 'strict-origin-when-cross-origin'
      });
      if (!response.ok || response.status === 206 || !weiboResponseType(response.headers.get('content-type'), item.extension)) {
        await response.body?.cancel();
        throw new Error('微博没有返回完整的原文件（HTTP ' + response.status + '）');
      }
      const stream = response.body?.pipeThrough?.(new TransformStream({
        transform(chunk, output) { resetDeadline(); output.enqueue(chunk); }
      }));
      const blob = await (stream ? new Response(stream, { headers: response.headers }) : response).blob();
      const bytes = new Uint8Array(await blob.slice(0, 24).arrayBuffer());
      if (bytes.length < 12 || /^\s*</.test(new TextDecoder().decode(bytes))) {
        throw new Error('微博返回的不是媒体文件');
      }
      if (/^\.(mp4|m4v)$/.test(item.extension) &&
          String.fromCharCode(...bytes.slice(4, 8)) !== 'ftyp') {
        throw new Error('微博返回的不是有效的 MP4 文件');
      }
      return blob;
    } catch (error) {
      if (signal?.aborted) throw new Error('已取消');
      if (controller.signal.aborted) throw new Error('微博媒体请求超时');
      throw error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
    }
  }

  function saveWeiboAnchor(result, item, blob) {
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = fileNameFor(result, item);
    anchor.hidden = true;
    document.body.appendChild(anchor);
    try { anchor.click(); } finally {
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 15000);
    }
  }

  async function downloadWeiboFile(result, item, signal) {
    let problem;
    for (const file of [item, ...(item.variants || [])]) {
      if (signal.aborted) throw new Error('已取消');
      let blob;
      try { blob = await getWeiboBlob(file, signal); }
      catch (error) { problem = error; continue; }
      if (signal.aborted) throw new Error('已取消');
      saveWeiboAnchor(result, { ...file, index: item.index }, blob);
      return;
    }
    throw problem;
  }

  function submitDownloads(result, retry, onUnavailable, onComplete = () => {}, onSubmit = () => {}) {
    if (typeof GM_download !== 'function' || GM_info.downloadMode !== 'browser') {
      throw new Error('请在油猴设置中将下载模式设为「浏览器 API」。');
    }
    const failures = result.failures.filter(item => !retry || retry.has(item.index));
    if (retry) {
      for (const index of retry.keys()) {
        if (!result.media.some(item => item.index === index) && !failures.some(item => item.index === index)) {
          failures.push({ index, message: '重新解析后未找到此项' });
        }
      }
    }
    for (const item of result.media) {
      if (retry && !retry.has(item.index)) continue;
      onSubmit(item.index);
      const name = fileNameFor(result, item);
      // Each handoff has its own terminal callback. Late events from another
      // file remain valid even if a failed sibling has already been retried.
      let settled = false;
      function reject(error) {
        if (settled) return;
        settled = true;
        const permission = ['not_enabled', 'not_whitelisted', 'not_permitted', 'not_supported'].includes(error);
        onUnavailable({ index: item.index, url: item.url, message: permission ?
          '请检查油猴下载权限及扩展名白名单（' + error + '）' : '浏览器报告下载未完成，可在下载列表查看' });
      }
      try {
        const downloadUrl = new URL(item.url);
        // URL fragments stay in Chrome and are not sent to the media server.
        // The optional Chrome filename helper can use this if another extension overrides name.
        if (!result.ref.site) downloadUrl.hash = 'xdl-filename=' + encodeURIComponent(name);
        GM_download({
          url: downloadUrl.href,
          name,
          mode: 'browser',
          saveAs: false,
          conflictAction: 'uniquify',
          onload() {
            if (settled) return;
            settled = true;
            onComplete(item.index);
          },
          onerror(details) { reject(details?.error); },
          ontimeout() { reject('timeout'); }
        });
      } catch (error) {
        if (!settled) failures.push({ index: item.index, message: error.message });
        settled = true;
      }
    }
    return failures;
  }

  function findActionBar(article) {
    const groups = article.querySelectorAll('[role="group"], [role="toolbar"]');
    for (const group of groups) {
      if (group.closest(postSelector) !== article || group.closest('[data-testid="quoteTweet"], blockquote')) continue;
      if (group.querySelector('video, [role="slider"], [data-testid="videoPlayer"]')) continue;
      const buttons = [...group.querySelectorAll('button, [role="button"], [data-engagement-action], [data-testid]')]
        .filter(button => button.closest(postSelector) === article &&
          button.closest('[role="group"], [role="toolbar"]') === group);
      if (buttons.some(button => button.matches('[data-engagement-action="share"], [data-testid="reply"]'))) return group;
      const actions = new Set();
      for (const button of buttons) {
        const label = [button.dataset.testid, button.dataset.engagementAction, button.getAttribute('aria-label')].join(' ');
        if (/回复|回覆|\brepl(y|ies)\b/i.test(label)) actions.add('reply');
        if (/转帖|轉發|\b(un)?(retweet|repost)s?\b/i.test(label)) actions.add('repost');
        if (/点赞|喜歡|\b(un)?likes?\b/i.test(label)) actions.add('like');
        if (/书签|書籤|\bbookmarks?\b/i.test(label)) actions.add('bookmark');
      }
      if (actions.size >= 2) return group;
    }
    return null;
  }

  function addButtons(article, ref = getPostReference(article), bar = findActionBar(article)) {
    const previous = controls.get(article);
    if (previous && previous.id !== ref?.id) {
      previous.copy.remove();
      previous.download.remove();
      previous.slot?.remove();
      previous.fallback.remove();
      delete previous.group.dataset.xMp4Group;
      controls.delete(article);
      delete article.dataset.xMp4Current;
    }
    if (!ref) return;
    const isWeibo = ref.site === 'weibo';
    const isInstagram = ref.site === 'instagram';
    const site = ref.site || 'x';
    const key = site + ':' + ref.id;
    const copyHint = isWeibo ? '复制微博帖子链接' : '复制全部视频和图片直链，每行一个';
    const downloadHint = '下载全部视频和图片';
    article.dataset.xMp4Current = '1';
    const current = controls.get(article);
    if (current) {
      const target = bar || current.fallback;
      if (current.group !== target) delete current.group.dataset.xMp4Group;
      if (bar) current.fallback.remove();
      else if (target.parentElement !== article) article.appendChild(target);
      if (bar && !ref.site) bar.dataset.xMp4Group = '1';
      if (current.slot) {
        if (current.slot.parentElement !== target) target.append(current.slot);
      } else if (current.copy.parentElement !== target || current.download.parentElement !== target) {
        target.append(current.copy, current.download);
      }
      current.group = target;
      return;
    }
    const fallback = document.createElement('div');
    fallback.dataset.xMp4Fallback = '1';
    fallback.dataset.xMp4ActionOwner = '1';
    const group = bar || fallback;
    if (bar) {
      if (!ref.site) bar.dataset.xMp4Group = '1';
    } else article.appendChild(fallback);

    function makeButton(wrapper, label, accessible, icon) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'x-mp4-button';
      button.dataset.xMp4Site = site;
      button.setAttribute('aria-label', accessible);
      button.appendChild(createSvgIcon(buttonPaths[icon]));
      if (label) {
        const labelElement = document.createElement('span');
        labelElement.textContent = label;
        button.appendChild(labelElement);
      }
      wrapper.appendChild(button);
      return button;
    }

    const copyWrapper = createActionItem();
    const copyButton = makeButton(copyWrapper, isInstagram ? '' : '链接',
      isWeibo ? copyHint : '复制全部媒体链接', 'link');
    paintAction(copyButton, 'idle', copyHint, 'link');
    let copyTimer;
    copyButton.addEventListener('click', async event => {
      event.preventDefault();
      event.stopPropagation();
      clearTimeout(copyTimer);
      copyButton.disabled = true;
      paintAction(copyButton, 'busy', '正在获取链接', 'link');
      try {
        if (isWeibo) {
          const link = getWeiboPermalink(ref);
          if (!link) throw new Error('未找到这条微博的原帖链接');
          GM_setClipboard(link, 'text');
          paintAction(copyButton, 'success', '已复制微博帖子链接', 'link');
        } else {
          const result = await resolveMedia(ref, isInstagram);
          if (isInstagram) paintAction(copyButton, 'busy', '正在检查媒体直链', 'link');
          const exterior = await externalMediaLinks(result);
          if (!exterior.urls.length) throw new Error('无可用直链，剪贴板未改动');
          GM_setClipboard(exterior.urls.join('\r\n'), 'text');
          const info = exterior.failures.length ?
            '已复制 ' + exterior.urls.length + '/' + result.total + ' 条媒体直链。' + describeFailures(exterior.failures) :
            '已复制 ' + exterior.urls.length + ' 条媒体直链，每行一个。';
          paintAction(copyButton, exterior.failures.length ? 'partial' : 'success',
            info + (exterior.unchecked ? ' ' + exterior.unchecked + ' 个原地址未能独立验证。' : ''), 'link');
        }
      } catch (error) {
        paintAction(copyButton, 'error', error.message, 'link');
      } finally {
        copyButton.disabled = false;
        copyTimer = setTimeout(() => paintAction(copyButton, 'idle', copyHint, 'link'), 4500);
      }
    });

    const downloadWrapper = createActionItem();
    const downloadButton = makeButton(downloadWrapper, isWeibo ? '下载' : '', '下载全部媒体', 'download');
    downloadButton.dataset.xMp4DownloadKey = key;
    const completion = document.createElement('span');
    completion.className = 'x-mp4-a11y';
    completion.dataset.xMp4DownloadComplete = ref.id;
    completion.setAttribute('aria-live', 'polite');
    downloadButton.appendChild(completion);
    const initialState = downloadStatus.get(key);
    paintAction(downloadButton, initialState?.state || 'idle', initialState?.message || downloadHint, 'download');

    downloadButton.addEventListener('click', async event => {
      event.preventDefault();
      event.stopPropagation();
      // All renderings of this post share the same batch, including after a redraw.
      const job = downloadStatus.get(key) || {};
      if (job.running) {
        job.controller?.abort();
        return;
      }
      if (job.batch && !job.batch.failures.size) return; // Chrome still owns the outstanding files.
      downloadStatus.set(key, job);
      job.running = true;
      function paint(state, message) {
        Object.assign(job, { state, message });
        paintAction(downloadButton, state, message, 'download');
        for (const button of document.querySelectorAll?.('[data-x-mp4-download-key]') || []) {
          if (button !== downloadButton && button.dataset.xMp4DownloadKey === key)
            paintAction(button, state, message, 'download');
        }
      }

      paint('busy', '正在解析视频和图片');
      const batch = job.batch || { done: new Set(), failures: new Map() };
      // Snapshot only the failed indices. Other transfers may settle during lookup.
      const selection = job.batch ? new Map(batch.failures) : null;
      function update() {
        if (job.running || job.batch !== batch) return;
        if (batch.failures.size) {
          paint('error', '点击重试失败项目。' + describeFailures([...batch.failures.values()]));
        } else if (batch.done.size === batch.count) {
          delete job.batch;
          paint('success', isWeibo ? '全部 ' + batch.count + ' 项已交给浏览器，请在下载列表查看' :
            '浏览器已确认全部 ' + batch.count + ' 项下载完成');
        } else {
          paint('sent', '已交给浏览器，请在下载列表查看');
        }
      }
      function fail(item) {
        batch.failures.set(item.index, item);
        update();
      }
      function complete(index) {
        batch.done.add(index);
        update();
      }
      try {
        const result = await resolveMedia(ref, isWeibo || (isInstagram && !!selection));
        if (selection && result.total !== batch.count) {
          throw new Error('媒体数量发生变化，请刷新帖子后重新下载');
        }
        let submission = result;
        if (isInstagram && selection) {
          const { media, failures } = await externalMediaLinks(result, verifyExternalLink, selection);
          submission = { ...result, media, failures };
        }
        batch.count = result.total;
        if (isWeibo) {
          job.controller = new AbortController();
          const candidates = result.media.filter(item => !selection || selection.has(item.index));
          for (const item of result.failures) if (!selection || selection.has(item.index)) fail(item);
          let attempted = 0;
          for (const item of candidates) {
            paint('busy', '正在获取第 ' + (++attempted) + '/' + candidates.length + ' 项，点击取消剩余下载');
            try {
              await downloadWeiboFile(result, item, job.controller.signal);
              batch.failures.delete(item.index);
              complete(item.index);
            } catch (error) { fail({ index: item.index, message: error.message }); }
          }
        } else {
          // Preserve the previous errors if the browser API itself is unavailable.
          submitDownloads(submission, selection, fail, complete,
            index => batch.failures.delete(index)).forEach(fail);
        }
        job.batch = batch;
      } catch (error) {
        paint('error', error.message);
        return;
      } finally {
        delete job.controller;
        job.running = false;
      }
      update();
    });

    const slot = isWeibo || isInstagram ? document.createElement('div') : null;
    if (slot) {
      slot.className = isWeibo ? 'woo-box-item-flex x-mp4-pair x-mp4-weibo-slot' : 'x-mp4-pair';
      slot.dataset.xMp4Action = '1';
      slot.append(copyWrapper, downloadWrapper);
      group.append(slot);
    } else group.append(copyWrapper, downloadWrapper);
    controls.set(article, { id: ref.id, group, fallback, copy: copyWrapper, download: downloadWrapper, slot });
  }

  function describeFailures(failures) {
    return failures.map(item => '第 ' + (item.index + 1) + ' 项：' + item.message).join('\n');
  }

  function parentPost(article) {
    return article.parentElement?.closest(postSelector);
  }

  function treeRoot(article) {
    let parent;
    while ((parent = parentPost(article))) article = parent;
    return article;
  }

  function reconcileTree(root) {
    const signals = { times: new Set(), analytics: new Set() };
    const facts = [root, ...root.querySelectorAll(postSelector)]
      .map(article => {
        const quoted = article.closest(quoteSelector);
        const viewer = weiboPage && article.querySelector(weiboViewerFooter) && getWeiboVideoViewer(article);
        const ref = quoted ? null : weiboPage ?
          (viewer || hasWeiboMedia(article) ? getWeiboReference(article) : null) :
          instagramPage ? getInstagramReference(article) : getPostReference(article, signals);
        return {
          article, ref, viewer,
          bar: quoted ? null : weiboPage ? getWeiboActionBar(article) :
            instagramPage ? getInstagramActionBar(article) : findActionBar(article)
        };
      });
    // During card recycling the old analytics ID may be in a different wrapper.
    if (signals.times.size === 1 && signals.analytics.size === 1 &&
        !signals.times.has(signals.analytics.values().next().value)) {
      for (const fact of facts) fact.ref = null;
    }
    // Keep a split card's controls on its stable root. Either sibling may
    // disappear while the other still contains the mounted native toolbar.
    if (!weiboPage && !instagramPage && !facts[0].ref) {
      const refs = facts.map(fact => fact.ref).filter(Boolean);
      if (refs.length && refs.every(ref => ref.id === refs[0].id)) facts[0].ref = refs[0];
    }
    const entries = new Map(facts.map(fact => [fact.article, fact]));
    const owners = new Set();
    // Scope deduplication to this rendered card, never to the entire feed.
    const xOwners = new Map();

    for (const fact of facts) {
      if (!fact.ref) continue;
      let owner = fact;
      for (let parent = parentPost(fact.article); parent; parent = parentPost(parent)) {
        const ancestor = entries.get(parent);
        if (!ancestor?.ref) continue;
        if (ancestor.ref.id !== fact.ref.id) break;
        owner = ancestor;
      }
      if (!fact.ref.site) {
        if (!xOwners.has(fact.ref.id)) xOwners.set(fact.ref.id, owner);
        owner = xOwners.get(fact.ref.id);
      }
      owners.add(owner);
      fact.owner = owner;
    }

    // X can put the permalink and engagement controls in different wrappers of one card.
    // Use an unidentified wrapper's bar only when it has a single unambiguous owner.
    function ownerOfBar(fact) {
      if (fact.owner) return fact.owner;
      const descendants = new Set(facts.filter(item => item.owner &&
        fact.article.contains(item.article)).map(item => item.owner));
      if (descendants.size) return descendants.size === 1 ? [...descendants][0] : null;
      for (let parent = parentPost(fact.article); parent; parent = parentPost(parent)) {
        const owner = entries.get(parent)?.owner;
        if (owner) return owner;
      }
      return null;
    }

    if (owners.size) root.dataset.xMp4PostTree = '1';
    else delete root.dataset.xMp4PostTree;
    // Remove stale owners before moving or creating controls, so a recycled card has
    // no leftover markers and the selected native bar's layout does not get reset.
    for (const fact of facts) {
      if (!owners.has(fact)) addButtons(fact.article, null, null);
    }
    const nativeBars = new Map();
    for (const fact of facts) {
      if (!fact.bar) continue;
      const owner = ownerOfBar(fact);
      if (!owner) continue;
      const current = nativeBars.get(owner);
      // Prefer a bar from the same explicit permalink scope over inferred wrappers.
      if (!current || (fact.owner && !current.owner)) nativeBars.set(owner, fact);
    }
    for (const owner of owners) {
      const bar = nativeBars.get(owner)?.bar || null;
      // In a Weibo overlay only augment its own native post footer. If the
      // site has no usable bar/content, leave the overlay untouched.
      const layer = weiboPage && owner.article.closest(weiboLayerSelector);
      if ((layer || owner.viewer) && (!bar ||
        (owner.viewer ? !owner.article.contains(bar) : bar.closest(weiboLayerSelector) !== layer))) {
        addButtons(owner.article, null, null);
      } else {
        addButtons(owner.article, owner.ref, bar);
      }
    }
  }

  function scansUnder(node, changed) {
    if (node.matches?.(postSelector)) changed.add(treeRoot(node));
    node.querySelectorAll?.(postSelector).forEach(post => changed.add(treeRoot(post)));
  }

  // The sibling player and close button can arrive or disappear in any order.
  // A detached node no longer has a parent, so start at the mutation target.
  function invalidateWeiboViewer(record, changed) {
    const target = record.target;
    const attrs = record.type === 'attributes';
    const nodes = attrs ? [target] : [...record.addedNodes, ...record.removedNodes].filter(n => n.nodeType === 1);
    const close = nodes.some(n => n.title === '关闭弹层') ||
      (record.attributeName === 'title' && record.oldValue === '关闭弹层');
    const parts = weiboViewerPlayer + ', ' + weiboViewerFooter;
    const changedPart = nodes.some(n => n.matches(parts) || (!attrs && n.querySelector(parts))) ||
      (record.attributeName === 'class' && /viewerVideoContainer|_isInViewer_/.test(record.oldValue || ''));
    if (!close && !changedPart) return;
    let shell = attrs ? target.parentElement : target;
    for (let depth = 0; shell && depth < 6; shell = shell.parentElement, depth++) {
      if (!(close && !depth) && !shell.querySelector(':scope > [title="关闭弹层"]')) continue;
      for (const footer of shell.querySelectorAll(weiboViewerFooter)) {
        const article = footer.closest('article');
        if (article) changed.add(treeRoot(article));
      }
      break;
    }
  }

  const initial = new Set();
  if (instagramPage) markInstagramDetail();
  scansUnder(document, initial);
  initial.forEach(reconcileTree);
  new MutationObserver(records => {
    const changed = new Set();
    if (instagramPage && (instagramPermalink(location.href) || document.querySelector('main[data-x-mp4-ig-single]'))) {
      const detail = markInstagramDetail();
      if (detail) changed.add(detail);
    }
    for (const record of records) {
      if (record.target.closest?.('[data-x-mp4-action]')) continue;
      if (weiboPage) invalidateWeiboViewer(record, changed);
      const article = record.target.closest?.(postSelector);
      if (article) changed.add(treeRoot(article));
      if (record.type === 'attributes') {
        if (record.attributeName === 'role' && controls.has(record.target) && !record.target.matches(postSelector)) {
          addButtons(record.target, null, null);
          delete record.target.dataset.xMp4PostTree;
        }
        scansUnder(record.target, changed);
      }
      for (const node of record.addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE || node.hasAttribute('data-x-mp4-action')) continue;
        scansUnder(node, changed);
      }
    }
    for (const root of changed) {
      if (root.isConnected) reconcileTree(root);
    }
  }).observe(document.body, {
    childList: true, subtree: true, attributes: true,
    attributeOldValue: weiboPage,
    attributeFilter: weiboPage ? ['href', 'src', 'class', 'title'] : instagramPage ? ['href', 'src', 'aria-label', 'role'] :
      ['href', 'data-engagement-action', 'data-testid', 'role', 'aria-label']
  });
})();
