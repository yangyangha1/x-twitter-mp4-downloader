# X/Twitter MP4 Downloader

Tampermonkey userscript for X/Twitter and Weibo posts with videos or images. It adds a copy-link button and a download button to each post's action bar. Current version: **1.9.0**.

## Features

- Queries the FxTwitter v2 status and conversation endpoints in parallel. If both fail, it tries the legacy ID, X embed and legacy author endpoints. Only media from the requested post ID is accepted. Restricted, deleted or unavailable posts can still fail.
- On X, chooses MP4 quality by height (including dimensions in the URL), then bitrate. On both sites, copying and downloading share pending requests and a five-minute cache of complete results.
- Copies **all video and image links**, one link per line (CRLF). The button keeps showing `已复制` after success and remains available for another click.
- Downloads the supported direct videos and images in a post. X uses the highest available MP4; Weibo prefers the site-provided playback ordering and original images.
- Submits media URLs and filenames to Chrome through Tampermonkey in Browser API download mode. Chrome alone transfers the files and reports progress or completion. The script reports lookup and download configuration errors; it does not buffer, cancel, or retry a Chrome-managed transfer. After Chrome reports all media in a batch complete, the download icon changes to a check mark until the page is refreshed.
- Supports `x.com`, `twitter.com`, `weibo.com`, and `www.weibo.com` on desktop. The buttons follow dynamically loaded posts.
- Keeps one button pair per rendered post, including when X nests two post wrappers, and restores the pair after an action-bar redraw. If a post is identifiable but the bar is missing, the buttons appear below the post until the bar returns.

## Install

1. Install the [Tampermonkey browser extension](https://www.tampermonkey.net/).
2. Open [`x-twitter-mp4-downloader.user.js`](x-twitter-mp4-downloader.user.js) on GitHub and choose **Raw**; Tampermonkey will offer to install it.
3. Confirm the updated script permissions. X metadata uses FxTwitter and the X embed fallback; Weibo uses its own site and media hosts.
4. Reload X/Twitter or Weibo. Use the link button to copy all media URLs, or the download arrow to save all media files. If the browser asks, allow multiple downloads for that site.

The script includes explicit `@updateURL` and `@downloadURL` links to the GitHub Raw file. Update checks follow your userscript manager's settings.

## Weibo

- Go to a media post on desktop Weibo. On click, the script reads the clicked post from Weibo’s own same-origin post endpoint, as the browser’s existing Weibo session permits. It never sends Weibo login credentials to a third-party resolver or fetches the timeline in the background.
- Downloads original images when available, direct videos, mixed posts and live-photo motion files. For a repost, it uses the quoted post's media and author. No segmented stream assembly, search/mobile page integration, or video cover downloading. Weibo downloads use the same browser-managed flow and filename format, with the numeric account ID after `@`.
- This implementation was independently written with reference to the observed behavior of **weibo一键下载 1.0.9** (vacabun): identify the visible post, then read the image and playback data returned by Weibo. It does not reuse the original extension's file-buffering download implementation.

## Filename

Downloads use this format:

```text
显示用户名@用户ID-推文正文.mp4
```

For example: `马斯克@elonmusk-Starship flight test.mp4`. A post with multiple media files uses names such as `马斯克@elonmusk-Starship flight test-1.mp4` and `马斯克@elonmusk-Starship flight test-2.jpg`. Images retain their image format. Characters that Windows does not allow in filenames are replaced with `_`. The post text is shortened only when needed to keep the filename within 220 UTF-8 bytes; an empty post text falls back to the post ID.

### If Chrome saves the CDN name instead

1. In Tampermonkey, set **Settings → Downloads → Browser API**. Do not use Native mode.
2. If names still look like the CDN URL, temporarily disable other download-manager extensions in `chrome://extensions`, then reload X and test again. No extra extension is needed when Chrome uses the requested filename. [Chrome lets extensions override a download's suggested filename](https://developer.chrome.com/docs/extensions/reference/api/downloads#event-onDeterminingFilename). This behavior was reproduced with Chrono Download Manager. Browser automation can also change names: DevTools `allow` used the uncustomized name in this test, and `allowAndName` can save under a GUID. Use normal, unmanaged downloads to verify names.
3. For X only, if you want to keep a conflicting download manager, the optional [Chrome filename helper](chrome-filename-helper) restores the filename without transferring or buffering any data. Download and unzip this repository, then open `chrome://extensions` → **Developer mode** → **Load unpacked** and select the `chrome-filename-helper` folder. Load it **after** the conflicting extension; Chrome uses the last-installed extension that proposes a filename. If your browser or organization does not permit unpacked extensions, use step 2 instead.

The helper only proposes a filename for tagged Tampermonkey downloads from the two X media hosts. The tag is in the URL fragment; it is not sent to the CDN and does not alter copied media links. The helper has no site access or network code. Chrome still owns the download, including the file location, transfer state and duplicate-name handling.

## Dependencies and permissions

- Tampermonkey (or a compatible userscript manager supporting `GM_xmlhttpRequest` and `GM_setClipboard`).
- FxTwitter's public post API at `api.fxtwitter.com` to read post and video metadata.
- X's public embed endpoint at `cdn.syndication.twimg.com` for backup metadata. These lookups are anonymous.
- `video.twimg.com` for MP4 URLs and video downloads.
- `pbs.twimg.com` for original-size images.
- Weibo’s same-origin post endpoint, plus Weibo media hosts under `sinaimg.cn` and `weibocdn.com`.
- No external JavaScript libraries or build step.

## Check

Run `node test-media.cjs`, `node test-weibo.cjs` and `node test-filename-helper.cjs` for offline regressions. The former tests lookup, filename generation and handoff parameters, not Chrome disk output. Serve this directory locally and open `test-buttons.html` in Chrome for the DOM regression (Home, Discover More, post detail, and redraw fixtures).
