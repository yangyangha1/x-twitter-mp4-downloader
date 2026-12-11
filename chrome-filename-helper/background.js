'use strict';

const marker = '#xdl-filename=';
const tampermonkey = 'dhdgffkkebhmkfjojejmpbldmpobfkfo';
const allowedExtensions = {
  'video.twimg.com': /\.mp4$/i,
  'pbs.twimg.com': /\.(?:avif|gif|jpe?g|png|webp)$/i
};

function mediaUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.port || url.username || url.password ||
      !Object.hasOwn(allowedExtensions, url.hostname)) return null;
  if (url.hostname === 'video.twimg.com' ? !/\.mp4$/i.test(url.pathname) : !url.pathname.startsWith('/media/')) return null;
  return url;
}

function requestedFilename(item) {
  if (item.byExtensionId !== tampermonkey) return null;
  try {
    const url = mediaUrl(item.url);
    const finalUrl = mediaUrl(item.finalUrl || item.url);
    if (!url || !finalUrl || finalUrl.hostname !== url.hostname ||
        !url.hash.startsWith(marker) || url.hash.length > marker.length + 660) return null;
    const name = decodeURIComponent(url.hash.slice(marker.length));
    if (!name || name.length > 220 || new TextEncoder().encode(name).length > 220 ||
        name.trim() !== name || name.startsWith('.') ||
        /[\\/:*?"<>|\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(name) ||
        !/^.+@[A-Za-z0-9_]{1,50}-.+\.[a-z0-9]{2,5}$/iu.test(name) ||
        !allowedExtensions[url.hostname].test(name)) return null;
    return name;
  } catch {
    return null;
  }
}

if (typeof chrome !== 'undefined' && chrome.downloads?.onDeterminingFilename) {
  chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
    const filename = requestedFilename(item);
    if (filename) suggest({ filename, conflictAction: 'uniquify' });
    else suggest();
  });
}

if (typeof module !== 'undefined') module.exports = { requestedFilename };
