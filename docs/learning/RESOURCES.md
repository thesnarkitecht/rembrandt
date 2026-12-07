# Fast, good photo editing: resources

## Knowledge

- [Article: "Rendering performance" (web.dev, Google Chrome team)](https://web.dev/articles/rendering-performance)
  60 Hz gives 16.66 ms per frame, of which about 10 ms is yours. Use for: frame budget, why drags must stay inside it. DOM/CSS only: says nothing about WebGL.
- [Article: "Measure performance with the RAIL model" (web.dev)](https://web.dev/articles/rail)
  Response within 100 ms, a frame of animation in 10 ms or less. Use for: deciding which waits feel instant. web.dev now prefers Core Web Vitals (INP "good" ≤ 200 ms) for page-level goals.
- [Reference: "WebGL best practices" (MDN)](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices)
  Which calls stall (getError, getParameter, readPixels without a PIXEL_PACK buffer), and async readback with fenceSync. Use for: anything that reads pixels back to the CPU (histogram, export).
- [Reference: "Webview versions" (Tauri v2 docs)](https://v2.tauri.app/reference/webview-versions/)
  Windows: WebView2 (Chromium). macOS: WKWebView (WebKit). Linux: webkit2gtk, version set by the distro. Use for: cross-platform differences and what to test where.
- [Manual: "The pixelpipe and module order" (darktable)](https://docs.darktable.org/usermanual/development/en/darkroom/pixelpipe/the-pixelpipe-and-module-order/)
  darktable renders only the visible region (ROI) while editing and the full image at export. Use for: comparing strategies with Rembrandt's smaller working size.
- Rembrandt's own code: `src/main.js` (working size, draft frames, two-step RAW develop), `src/perf.js` (performance report), `src/jobs.js` (GPU fences, background budget).

## Wisdom (Communities)

- [discuss.pixls.us](https://discuss.pixls.us)
  Forum shared by darktable, RawTherapee and other open-source photo tool developers and users. Use for: pipeline and colour questions, feedback from people who use these tools daily.

## Gaps

- RAW development and scene-referred colour: a primary source still to choose (LibRaw docs, darktable's scene-referred articles).
- GPU timing in WebGL (timer queries) and WebGPU performance.
