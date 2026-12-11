// ==UserScript==
// @name         X/Twitter MP4 direct links + download
// @namespace    local.codex
// @version      1.8.0
// @updateURL    https://raw.githubusercontent.com/yangyangha1/x-twitter-mp4-downloader/main/x-twitter-mp4-downloader.user.js
// @downloadURL  https://raw.githubusercontent.com/yangyangha1/x-twitter-mp4-downloader/main/x-twitter-mp4-downloader.user.js
// @description  Copy all media links or download all videos and images from X/Twitter posts.
// @match        https://x.com/*
// @match        https://twitter.com/*
// @grant        GM_xmlhttpRequest
// @grant        GM_setClipboard
// @grant        GM_download
// @connect      api.fxtwitter.com
// @connect      cdn.syndication.twimg.com
// @connect      video.twimg.com
// @connect      pbs.twimg.com
// @run-at       document-idle
// ==/UserScript==

(() => {
  'use strict';

  const postSelector = 'article, [role="article"]';
  const mediaCache = new Map();
  const pending = new Map();
  const controls = new WeakMap();

  const style = document.createElement('style');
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
      gap: 12px;
      width: 100%;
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
      appearance: none !important;
      background: transparent;
      border: 0;
      border-radius: 9999px;
      color: rgb(83, 100, 113);
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      height: 34px;
      margin: 0;
      padding: 0 4px;
      font: inherit;
      font-size: 12px;
      font-weight: 400;
      line-height: 1;
      transition: background-color 0.15s ease, color 0.15s ease, opacity 0.15s ease;
    }

    .x-mp4-button:hover {
      color: rgb(29, 155, 240);
      background: rgba(29, 155, 240, 0.1);
    }

    .x-mp4-button:disabled {
      cursor: default;
    }

    .x-mp4-button.x-mp4-copied,
    .x-mp4-button.x-mp4-copied:hover {
      color: rgb(0, 186, 124);
    }

    .x-mp4-button.x-mp4-copied:hover {
      background: rgba(0, 186, 124, 0.1);
    }
  `;
  document.head.appendChild(style);

  function getPostReference(article) {
    const posts = new Map();
    let author;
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
      if (profile && !author) author = profile[1].toLowerCase();
      const match = url.pathname.match(/^\/(\w+)\/(?:web\/)?status\/(\d+)(?:\/(analytics))?\/?$/);
      if (!match) continue;
      const [, handle, id, analytics] = match;
      const post = posts.get(id) || { handle, id };
      if (analytics) post.analytics = true;
      if (link.querySelector('time')) post.timestamp = true;
      posts.set(id, post);
    }
    const all = [...posts.values()];
    const own = all.filter(post => post.analytics);
    const candidates = all.filter(post =>
      !author || post.handle.toLowerCase() === author || post.handle === 'i');
    const timed = candidates.filter(post => post.timestamp);
    const matches = own.length ? own : candidates.length === 1 ? candidates : timed;
    if (matches.length !== 1) return null;
    const { handle, id } = matches[0];
    return { handle, id };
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
    for (const [name, url] of sources) {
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
        if (!partial || (total >= partial.total && media.length > partial.media.length)) partial = result;
      } catch (error) {
        errors.push(name + ' ' + error.message);
      }
    }
    if (partial) return partial;
    throw new Error('未获取到可下载媒体，可能是帖子受限、没有媒体或服务暂时不可用。' + errors.join('，'));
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
    items.forEach((item, index) => {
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
    return { media, failures, total: items.length };
  }

  function sanitizeFilename(value) {
    return String(value || '')
      .replace(/[\\/:*?"<>|]/g, '_')
      .replace(/[\u0000-\u001f]/g, '')
      .replace(/\s+/g, ' ')
      .replace(/[. ]+$/g, '')
      .trim();
  }

  function buildFilename(ref, text, authorName, authorHandle, extension = '.mp4', index = 0, total = 1) {
    const name = sanitizeFilename(authorName || ref.handle);
    const handle = sanitizeFilename(authorHandle || ref.handle).replace(/^@+/, '');
    const prefix = name + '@' + handle + '-';
    const suffix = (total > 1 ? '-' + (index + 1) : '') + extension;
    let content = sanitizeFilename(cleanTweetText(text)) || ref.id;

    // Windows has a 255-character component limit; leave room for path/tool differences.
    const availableLength = Math.max(1, 220 - prefix.length - suffix.length);
    if (content.length > availableLength) {
      content = content.slice(0, availableLength).replace(/[\uD800-\uDBFF]$/, '');
    }
    return prefix + content + suffix;
  }

  async function resolveMedia(ref, refresh = false) {
    const cached = mediaCache.get(ref.id);
    if (!refresh && cached && cached.expires > Date.now()) return cached.result;
    if (pending.has(ref.id)) return pending.get(ref.id);
    mediaCache.delete(ref.id);
    const request = fetchMedia(ref);
    pending.set(ref.id, request);
    try {
      const result = await request;
      if (!result.failures.length) {
        if (mediaCache.size >= 100) mediaCache.delete(mediaCache.keys().next().value);
        mediaCache.set(ref.id, { result, expires: Date.now() + 300000 });
      }
      return result;
    } finally {
      pending.delete(ref.id);
    }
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

  function createActionItem() {
    const wrapper = document.createElement('div');
    wrapper.className = 'x-mp4-action-item';
    wrapper.dataset.xMp4Action = '1';
    return wrapper;
  }

  function downloadMedia(url, filename, report) {
    if (typeof GM_download !== 'function') return downloadMediaAsBlob(url, filename, report);

    return new Promise((resolve, reject) => {
      GM_download({
        url,
        name: filename,
        saveAs: false,
        conflictAction: 'uniquify',
        onload: resolve,
        onprogress: event => report('直链下载', event),
        onerror({ error, details } = {}) {
          if (['not_enabled', 'not_whitelisted', 'not_permitted', 'not_supported'].includes(error)) {
            downloadMediaAsBlob(url, filename, report).then(resolve, reject);
            return;
          }
          const reason = typeof details === 'string' ? details : details?.current || details?.message;
          reject(new Error(reason || error || '媒体下载失败'));
        },
        ontimeout: () => reject(new Error('媒体下载超时'))
      });
    });
  }

  function downloadMediaAsBlob(url, filename, report) {
    report('兼容下载，接收完成后保存');
    return new Promise((resolve, reject) => {
      let timer;
      let request;
      let stopped = false;
      function fail(message) {
        stopped = true;
        clearTimeout(timer);
        reject(new Error(message));
      }
      function resetTimer() {
        clearTimeout(timer);
        timer = setTimeout(() => {
          fail('兼容下载连续 90 秒无响应');
          request?.abort();
        }, 90000);
      }
      resetTimer();
      request = GM_xmlhttpRequest({
        method: 'GET',
        url,
        responseType: 'blob',
        onprogress(event) {
          if (stopped) return;
          resetTimer();
          report('兼容下载', event);
        },
        onload(response) {
          if (stopped) return;
          clearTimeout(timer);
          if (response.status !== 200) return fail('媒体 HTTP ' + response.status);
          const blob = response.response;
          if (!blob?.size) return fail('媒体数据为空');
          const expected = filename.endsWith('.mp4') ? /^video\/mp4$/i : /^image\/(jpeg|jpg|png|gif|webp)$/i;
          const type = blob.type || response.responseHeaders?.match(/^content-type:\s*([^;\r\n]+)/im)?.[1];
          if (!expected.test(type?.split(';')[0].trim())) return fail('返回内容与媒体类型不符');
          try {
            const blobUrl = URL.createObjectURL(blob);
            const anchor = document.createElement('a');
            anchor.href = blobUrl;
            anchor.download = filename;
            anchor.style.display = 'none';
            document.body.appendChild(anchor);
            try {
              anchor.click();
            } finally {
              anchor.remove();
              setTimeout(() => URL.revokeObjectURL(blobUrl), 30000);
            }
            resolve();
          } catch (error) {
            reject(error);
          }
        },
        onerror: () => fail('媒体网络错误'),
        onabort: () => fail('下载中断'),
        ontimeout: () => fail('媒体下载超时')
      });
    });
  }

  async function downloadAllMedia(result, retry, onProgress, download = downloadMedia) {
    const items = retry ? result.media.filter(item => retry.has(item.index)) : result.media;
    const failures = result.failures.filter(item => !retry || retry.has(item.index));
    if (retry) {
      for (const index of retry) {
        if (!items.some(item => item.index === index) && !failures.some(item => item.index === index)) {
          failures.push({ index, message: '重新解析后未找到此项' });
        }
      }
    }
    const total = items.length + failures.length;
    let finished = failures.length;
    let next = 0;
    async function worker() {
      while (next < items.length) {
        const item = items[next++];
        const filename = buildFilename(result.ref, result.text, result.authorName,
          result.authorHandle, item.extension, item.index, result.total);
        function report(mode, event) {
          const percent = event?.total > 0 ? ' ' + Math.floor(100 * event.loaded / event.total) + '%' : '';
          onProgress(finished, total, mode + percent + ' · ' + filename, percent.trim());
        }
        report('正在下载');
        try {
          await download(item.url, filename, report);
        } catch (error) {
          failures.push({ index: item.index, message: error.message });
        }
        finished++;
        onProgress(finished, total, '已处理 ' + finished + '/' + total);
      }
    }
    await Promise.all(Array.from({ length: Math.min(3, items.length) }, worker));
    return failures.sort((a, b) => a.index - b.index);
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

  function addButtons(article) {
    const ref = getPostReference(article);
    const previous = controls.get(article);
    if (previous && previous.id !== ref?.id) {
      previous.copy.remove();
      previous.download.remove();
      previous.fallback.remove();
      delete previous.group.dataset.xMp4Group;
      controls.delete(article);
    }
    if (!ref) return;
    const bar = findActionBar(article);
    const current = controls.get(article);
    if (current) {
      const target = bar || current.fallback;
      if (current.group !== target) delete current.group.dataset.xMp4Group;
      if (bar) current.fallback.remove();
      else if (target.parentElement !== article) article.appendChild(target);
      if (bar) bar.dataset.xMp4Group = '1';
      if (current.copy.parentElement !== target || current.download.parentElement !== target) {
        target.append(current.copy, current.download);
      }
      current.group = target;
      return;
    }
    const fallback = document.createElement('div');
    fallback.dataset.xMp4Fallback = '1';
    const group = bar || fallback;
    if (bar) bar.dataset.xMp4Group = '1';
    else article.appendChild(fallback);

    const copyWrapper = createActionItem();
    const copyButton = document.createElement('button');
    copyButton.type = 'button';
    copyButton.className = 'x-mp4-button';
    copyButton.setAttribute('aria-label', '复制全部媒体链接');
    copyButton.title = '复制全部视频和图片链接，每行一个';
    const copyIcon = createSvgIcon(
      'M15 8V6.5A2.5 2.5 0 0 0 12.5 4h-6A2.5 2.5 0 0 0 4 6.5v6A2.5 2.5 0 0 0 6.5 15H8 M10.5 8h7A2.5 2.5 0 0 1 20 10.5v7a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 8 17.5v-7A2.5 2.5 0 0 1 10.5 8z',
      17
    );
    const copyLabel = document.createElement('span');
    copyLabel.textContent = '链接';
    copyButton.append(copyIcon, copyLabel);
    copyWrapper.appendChild(copyButton);

    let hasCopied = false;
    let copyStatusTimer;
    copyButton.addEventListener('click', async event => {
      event.preventDefault();
      event.stopPropagation();
      clearTimeout(copyStatusTimer);
      copyButton.disabled = true;
      copyButton.style.opacity = '0.55';
      copyLabel.textContent = '解析…';

      try {
        const result = await resolveMedia(ref);
        const links = result.media.map(item => item.url).join('\r\n');
        GM_setClipboard(links, 'text');
        hasCopied = true;
        copyButton.classList.add('x-mp4-copied');
        copyLabel.textContent = result.failures.length ? '已复制 ' + result.media.length + '/' + result.total : '已复制';
        copyButton.title = result.failures.length
          ? '部分媒体无法解析：' + describeFailures(result.failures) : links;
      } catch (error) {
        copyLabel.textContent = '重试';
        copyButton.title = error.message;
        copyStatusTimer = setTimeout(() => {
          if (!copyButton.isConnected) return;
          copyLabel.textContent = hasCopied ? '已复制' : '链接';
          copyButton.title = hasCopied ? '已复制全部媒体链接' : '复制全部媒体链接';
        }, 2500);
      } finally {
        copyButton.disabled = false;
        copyButton.style.opacity = '1';
      }
    });

    const downloadWrapper = createActionItem();
    const downloadButton = document.createElement('button');
    downloadButton.type = 'button';
    downloadButton.className = 'x-mp4-button';
    downloadButton.setAttribute('aria-label', '下载全部媒体');
    downloadButton.title = '下载全部视频和图片';
    downloadButton.appendChild(createSvgIcon('M12 3v12 M7.5 10.5 12 15l4.5-4.5 M5 20h14'));
    downloadWrapper.appendChild(downloadButton);

    const status = document.createElement('span');
    downloadButton.appendChild(status);
    let resetDownload;
    let retry = null;
    let previousResult;
    downloadButton.addEventListener('click', async event => {
      event.preventDefault();
      event.stopPropagation();
      clearTimeout(resetDownload);
      downloadButton.disabled = true;
      downloadButton.style.color = '';
      downloadButton.style.opacity = '0.65';
      status.textContent = '解析…';
      downloadButton.title = '正在获取媒体链接…';

      try {
        const needsResolution = retry && previousResult.failures.some(item => retry.has(item.index));
        const result = retry && !needsResolution ? previousResult : await resolveMedia(ref, !!retry);
        if (retry && result.total !== previousResult.total) {
          throw new Error('媒体数量发生变化，请刷新帖子后重新下载');
        }
        previousResult = result;
        const failures = await downloadAllMedia(result, retry, (finished, total, message, percent) => {
          status.textContent = total === 1 && percent ? percent : finished + '/' + total;
          downloadButton.title = message;
        });
        if (failures.length) {
          retry = new Set(failures.map(item => item.index));
          throw new Error(describeFailures(failures));
        }
        retry = null;
        previousResult = null;
        downloadButton.style.color = '#00ba7c';
        status.textContent = '已提交';
        downloadButton.title = '已交给浏览器保存';
        resetDownload = setTimeout(() => {
          if (!downloadButton.isConnected) return;
          downloadButton.style.color = '';
          status.textContent = '';
          downloadButton.title = '下载全部视频和图片';
        }, 1800);
      } catch (error) {
        downloadButton.style.color = '#f4212e';
        status.textContent = retry ? '重试 ' + retry.size : '重试';
        downloadButton.title = (retry ? '点击只重试失败项：' : '下载失败：') + error.message;
      } finally {
        downloadButton.disabled = false;
        downloadButton.style.opacity = '1';
      }
    });

    group.append(copyWrapper, downloadWrapper);
    controls.set(article, { id: ref.id, group, fallback, copy: copyWrapper, download: downloadWrapper });
  }

  function describeFailures(failures) {
    return failures.map(item => '第 ' + (item.index + 1) + ' 项：' + item.message).join('\n');
  }

  function scan(root) {
    if (root.matches?.(postSelector)) addButtons(root);
    root.querySelectorAll?.(postSelector).forEach(addButtons);
  }

  scan(document);
  new MutationObserver(records => {
    const changed = new Set();
    for (const record of records) {
      if (record.target.closest?.('[data-x-mp4-action]')) continue;
      const article = record.target.closest?.(postSelector);
      if (article) changed.add(article);
      for (const node of record.addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE || node.hasAttribute('data-x-mp4-action')) continue;
        if (node.matches(postSelector)) changed.add(node);
        node.querySelectorAll(postSelector).forEach(post => changed.add(post));
      }
    }
    for (const article of changed) {
      if (article.isConnected) addButtons(article);
    }
  }).observe(document.body, {
    childList: true, subtree: true, attributes: true,
    attributeFilter: ['href', 'data-engagement-action', 'data-testid', 'role']
  });
})();
