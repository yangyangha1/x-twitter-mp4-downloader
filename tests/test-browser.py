"""Offline Chrome regressions. Requires Python Playwright and a local Chrome."""
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

TESTS = Path(__file__).resolve().parent
SCRIPT = TESTS.parent / "x-twitter-mp4-downloader.user.js"
DOWNLOAD = "[data-x-mp4-download-key]"


def fixture(page, url, html, mocks):
    # Keep the actual site origin for adapter selection. Never contact the site.
    page.unroute("**/*")
    page.route("**/*", lambda route: route.fulfill(
        content_type="text/html; charset=utf-8",
        body=f"<!doctype html><html><head></head><body>{html}</body></html>"))
    page.goto(url)
    page.evaluate("() => {" + mocks + "}")
    page.add_script_tag(path=str(SCRIPT))
    return page.locator(DOWNLOAD)


def test_instagram(page):
    button = fixture(page, "https://www.instagram.com/p/ABCDE/",
                     '<article><a href="/p/ABCDE/"><time>now</time></a></article>', """
      window.calls = [];
      window.lookups = 0;
      window.GM_info = {downloadMode: 'browser'};
      window.GM_setClipboard = value => window.copied = value;
      window.GM_download = request => calls.push(request);
      window.fetch = async url => {
        if (url.includes('/api/v1/')) {
          lookups++;
          const cdn = 'https://s.cdninstagram.com/';
          return Response.json({items: [{code: 'ABCDE', media_type: 2, user: {username: 'user'},
            video_versions: [
              {url: cdn + 'expired.mp4', width: 800, height: 800},
              {url: cdn + 'good.mp4?sig=' + lookups, width: 640, height: 640}
            ]}]});
        }
        if (url.includes('expired')) return new Response('', {status: 403});
        return new Response('....ftypisom', {headers: {'Content-Type': 'video/mp4'}});
      };
    """)
    page.locator('[aria-label="复制全部媒体链接"]').click()
    page.wait_for_function("window.copied")
    assert page.evaluate("copied") == "https://s.cdninstagram.com/good.mp4?sig=1"
    button.click()
    page.wait_for_function("calls.length === 1")
    assert page.evaluate("calls[0].url === copied")
    page.evaluate("calls[0].onerror({error:'not_succeeded'})")
    button.click()
    page.wait_for_function("calls.length === 2")
    assert page.evaluate("calls[1].url") == "https://s.cdninstagram.com/good.mp4?sig=2"
    page.evaluate("calls[1].onload()")
    expect(button).to_have_attribute("data-x-mp4-state", "success")


def test_viewer(page):
    button = fixture(page, "https://weibo.com/", """
      <div id="shell">
        <div class="viewerVideoContainer" id="player"></div>
        <aside><article><header><a href="/12345/Abcdef">time</a></header>
          <footer class="abc_isInViewer_x"><div role="toolbar"></div></footer>
        </article></aside>
      </div>""", "")
    expect(button).to_have_count(0)
    page.evaluate("""shell.insertAdjacentHTML('beforeend', '<div id="closeBtn" title="关闭弹层"></div>')""")
    expect(page.locator('footer [role="toolbar"] ' + DOWNLOAD)).to_have_count(1)
    page.evaluate("player.className = 'inactive'")
    expect(button).to_have_count(0)
    page.evaluate("player.className = 'viewerVideoContainer'")
    expect(button).to_have_count(1)
    page.evaluate("closeBtn.title = ''")
    expect(button).to_have_count(0)
    page.evaluate("closeBtn.title = '关闭弹层'")
    expect(button).to_have_count(1)
    page.evaluate("player.remove()")
    expect(button).to_have_count(0)
    page.evaluate("""shell.insertAdjacentHTML('afterbegin','<div class="viewerVideoContainer"></div>')""")
    expect(button).to_have_count(1)
    page.evaluate("closeBtn.remove()")
    expect(button).to_have_count(0)


def test_missing_picture(page):
    button = fixture(page, "https://weibo.com/", """
      <article><header><a href="/12345/Abcdef">time</a></header><img class="woo-picture-img">
        <footer><div role="toolbar"></div></footer></article>""", """
      window.saved = [];
      window.recovered = false;
      HTMLAnchorElement.prototype.click = function () { saved.push(this.download); };
      window.fetch = async url => {
        if (url.includes('/ajax/')) {
          const pic_infos = {a: {url: 'https://wx1.sinaimg.cn/large/a.jpg'}};
          if (recovered) pic_infos.b = {url: 'https://wx1.sinaimg.cn/large/b.jpg'};
          return Response.json({mblogid: 'Abcdef', user: {screen_name:'作者', idstr:'12345'},
            text_raw:'正文', pic_ids:['a', 'b'], pic_infos});
        }
        return new Response('fixture body', {headers: {'Content-Type': 'image/jpeg'}});
      };
    """)
    button.click()
    expect(button).to_have_attribute("data-x-mp4-state", "error")
    assert "第 2 项" in button.get_attribute("title")
    assert page.evaluate("saved") == ["作者@12345-正文-1.jpg"]
    page.evaluate("recovered = true")
    button.click()
    expect(button).to_have_attribute("data-x-mp4-state", "success")
    assert page.evaluate("saved") == ["作者@12345-正文-1.jpg", "作者@12345-正文-2.jpg"]


def test_weibo_transfer(page):
    button = fixture(page, "https://weibo.com/", """
      <article><header><a href="/12345/Abcdef">time</a></header><video></video>
        <footer><div role="toolbar"></div></footer></article>""", """
      window.files = [];
      window.aborts = 0;
      window.mode = 'timeout';
      const timer = window.setTimeout;
      window.setTimeout = (fn, ms, ...args) =>
        timer(fn, ms === 45000 && mode === 'timeout' ? 10 : ms, ...args);
      window.fetch = async (url, options) => {
        if (url.includes('/ajax/')) return Response.json({
          mblogid: 'Abcdef', user: {screen_name:'作者', idstr:'12345'}, text_raw:'正文',
          page_info: {type:'video', media_info:{
            mp4_1080p_mp4: 'https://f.video.weibocdn.com/stall.mp4',
            mp4_hd_url: 'https://f.video.weibocdn.com/backup.mp4'
          }}
        });
        files.push(url.split('/').pop());
        if (url.includes('stall')) return new Promise((resolve, reject) => {
          options.signal.addEventListener('abort', () => { aborts++; reject(options.signal.reason); });
        });
        return new Response('....ftypisom', {headers: {'Content-Type': 'video/mp4'}});
      };
    """)
    with page.expect_download() as saved:
        button.click()
    assert saved.value.suggested_filename == "作者@12345-正文.mp4"
    assert saved.value.failure() is None
    assert page.evaluate("files") == ["stall.mp4", "backup.mp4"]
    assert page.evaluate("aborts") == 1
    expect(button).to_have_attribute("data-x-mp4-state", "success")
    page.evaluate("mode = 'cancel'")
    button.click()
    page.wait_for_function("files.length === 3")
    button.click()
    expect(button).to_have_attribute("data-x-mp4-state", "error")
    assert "已取消" in button.get_attribute("title")
    assert page.evaluate("aborts") == 2
    assert page.evaluate("files.length") == 3


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True)
        tab = browser.new_page()
        tab.set_default_timeout(5000)
        errors = []
        tab.on("pageerror", lambda error: errors.append(str(error)))
        tab.goto((TESTS / "test-buttons.html").as_uri())
        tab.wait_for_function("document.body.dataset.testResult")
        result = tab.evaluate("document.body.dataset.testResult")
        assert result == "PASS", result
        test_instagram(tab)
        test_viewer(tab)
        test_missing_picture(tab)
        test_weibo_transfer(tab)
        assert not errors, errors
        browser.close()
        print("PASS: X DOM, Instagram links and retries, Weibo viewer, timeout, fallback and cancellation")
