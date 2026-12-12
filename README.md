# X/Twitter MP4 Downloader

Tampermonkey userscript for X/Twitter, Weibo and Instagram posts with videos or images. It adds a copy-link button and a download button to each post's action bar. Current version: **1.11.0**.

## Features

- Queries the FxTwitter v2 status and conversation endpoints in parallel. If both fail, it tries the legacy ID, X embed and legacy author endpoints. Only media from the requested post ID is accepted. Restricted, deleted or unavailable posts can still fail.
- On X, chooses MP4 quality by height (including dimensions in the URL), then bitrate. Duplicate media count once for filenames and completion. The script shares pending lookups and caches complete results for five minutes. Instagram copy and retry actions and Weibo downloads request fresh metadata.
- Copies video and image links on X and Instagram, one link per line (CRLF). Weibo copies the post URL. The copy button briefly shows the result and remains available for another click.
- Downloads the supported direct videos and images in a post. X uses the highest available MP4; Weibo prefers the site-provided playback ordering and original images.
- On X and Instagram, submits media URLs and filenames to Chrome through Tampermonkey in Browser API download mode. Chrome alone transfers the files and reports progress or completion. The script reports lookup and download configuration errors; it does not buffer, cancel, or retry a Chrome-managed transfer. After Chrome reports all media in a batch complete, the download icon changes to a check mark until the page is refreshed.
- Supports `x.com`, `twitter.com`, `weibo.com`, `www.weibo.com`, `instagram.com`, and `www.instagram.com` on desktop. The buttons follow dynamically loaded posts.
- Keeps one button pair per rendered post, including nested or sibling wrappers within an X card. Conflicting timestamp and analytics IDs suppress the controls until the card is consistent. If the bar is missing, buttons can appear below the post until the bar returns, except inside Weibo overlays.

## Install

1. Install the [Tampermonkey browser extension](https://www.tampermonkey.net/).
2. Open [`x-twitter-mp4-downloader.user.js`](x-twitter-mp4-downloader.user.js) on GitHub and choose **Raw**; Tampermonkey will offer to install it.
3. Confirm the updated script permissions. X metadata uses FxTwitter and the X embed fallback; Weibo and Instagram use their own sites and media hosts.
4. Reload the relevant site in desktop Chrome. Use the link button to copy media URLs (or the canonical post URL on Weibo), or the download button to save all media files. If the browser asks, allow multiple downloads for that site.

The script includes explicit `@updateURL` and `@downloadURL` links to the GitHub Raw file. Update checks follow your userscript manager's settings.

## Copy and download controls

- When a batch reports errors, click the download button to retry only the failed items. The page remembers outstanding, completed and failed items through card redraws. A late failure from another file remains eligible for the next retry. Reloading the page clears this state.
- X and Instagram copy media URLs in their original order, one per line. Instagram preserves signed query parameters and uses a verified alternative for subsequent downloads when the original URL fails. An explicit retry refreshes the metadata and checks the failed items again. Signed links may expire.
- Weibo copies the canonical URL of the selected post (not an expiring CDN URL). No network request is needed for this copy action. Weibo video overlays can display the player and post in separate panes. A Weibo overlay only gets buttons when the post and its own action bar can be identified. The script does not redirect or replace Weibo's native overlay or expand behavior. A broken native overlay is left as-is.
- The control keeps the same size in every state: progress, handoff, completion, or retry. Hover or focus to see more detail. The green check resets on refresh. For X and Instagram, it means Chrome confirmed completion of every item. For Weibo, it means every file was handed to Chrome; use the browser's Downloads list to check the actual result.

## Weibo

- The player and post toolbar can appear in either order. Controls update when the viewer opens, changes or closes.
- Missing picture details keep their original position and are reported for retry. After 45 seconds without data, the script aborts the stalled media request and tries another available source. Click the busy download button during a transfer to cancel the remaining Weibo requests. Files already handed to Chrome are unaffected.

- Go to a media post on desktop Weibo. On click, the script reads the clicked post from Weibo’s own same-origin post endpoint, as the browser’s existing Weibo session permits. It never sends Weibo login credentials to a third-party resolver or fetches the timeline in the background.
- Downloads original images when available, direct videos, mixed posts and live-photo motion files. For a repost, it uses the quoted post's media and author. No segmented stream assembly, search/mobile page integration, or video cover downloading. Weibo shows native-style text actions (链接 / 下载) in one action-bar slot. Its media servers can reject a request that omits the Weibo page referrer. Weibo now fetches each media response from the page, validates that it is media, then passes a named browser object URL to Chrome. The file is collected before Chrome starts saving it; this matches the reference extension’s transfer approach and applies only to Weibo. Chrome’s download list is the source of truth for completion. The numeric account ID follows `@`.
- This implementation was independently written with reference to the observed behavior of **weibo一键下载 1.0.9** (vacabun): identify the visible post, then read the image and playback data returned by Weibo. The implementation is independent but follows the original extension's page-context fetch and browser-save behavior.

## Instagram

- Desktop post and Reel pages are supported; ordinary photos, direct MP4s and mixed-media carousels can use the same copy/download buttons. Carousel files preserve their original order; missing direct URLs are reported rather than treated as completed downloads. Stories, highlights, profile archives and stream assembly are outside this version's scope.
- On click, the adapter checks JSON already in the current page for the exact post. When needed, it makes one same-origin request to Instagram's post metadata endpoint. The browser may use its existing Instagram session on Instagram only. The script doesn't read account cookies, upload them to a resolver, scan the timeline over the network, or fetch media into its own memory. Only Instagram/Facebook HTTPS media CDN links are accepted.
- The implementation is independent and follows two MIT-licensed references: [Instagram Media Capture](https://github.com/adojos/tampermonkey-insta-media-capture/tree/a490c58fd61bcb7a08bd98fb0f74a6aceaeb603b) for structured page data and [Instagram Download Button](https://github.com/y252328/Instagram_Download_Button) for the post-media metadata structure. No external downloader or runtime dependency is loaded.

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
- Instagram’s same-origin media endpoint, plus media hosts under `cdninstagram.com` and `fbcdn.net`.
- No external JavaScript libraries or build step.

## Check

The [tests](tests/) directory is only needed for development. Run the offline JavaScript tests from the repository root with Node.js.

```sh
node tests/test-media.cjs
node tests/test-weibo.cjs
node tests/test-instagram.cjs
node tests/test-external-links.cjs
node tests/test-filename-helper.cjs
```

Open `tests/test-buttons.html` in Chrome for the X layout tests. To run all browser fixtures, use `python tests/test-browser.py` in an environment with Python Playwright and Chrome. It uses isolated local fixtures, intercepts requests and simulates Tampermonkey callbacks. It checks Instagram link selection and retries, Weibo viewer changes, missing photos, timeouts, fallback, cancellation and Chrome's suggested filename for a synthetic Weibo file. Actual X filenames still depend on the installed extensions and Chrome settings.
