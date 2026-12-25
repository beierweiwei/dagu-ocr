---
status: 待审核
updated: 2026-12-25
---

# HDR 显示器上桌面捕获源的画面不可用

## 约束

在 ZTools 插件里要拿「整屏画面」，只有 `desktopCaptureSources()`（ZTools 原样转发 Electron `desktopCapturer.getSources()`，取 `thumbnail.toDataURL()`）。它在 Windows 上不能用来看着 HDR 的显示器：

- 底层是 WebRTC 的 DXGI 桌面复制（Chromium 特性 `DirectXCapturer` 默认开启，GDI 只在 DXGI 失败时兜底）。显示器开着 HDR 时，DXGI 交出来的是没做 HDR→SDR 色调映射的数据，WebRTC 把它原样当成 8 位 BGRA 往下传。用户看到的是整帧全白或发白过曝。
- 宿主自带的截图（`ztools.screenCapture()`，原生模块 `ztools_native.node`）走 GDI `BitBlt`，系统已经映射成 SDR，HDR 下颜色正常。

插件侧（不带二进制文件）能做的只有一件事：**是 HDR 就不抓桌面帧，直接用 `ztools.screenCapture()` 让用户框选，选完再进自己的标注界面。**

- 判断 HDR 用宿主返回的显示器对象（`getDisplayNearestPoint()` 等）：Windows 开着 HDR 时 Chromium 报 `depthPerComponent: 10`、`colorSpace` 里是 `scRGB linear (80 nit white)`；平时是 8 和 `sRGB`。
- 只在 Windows 判断。macOS 的广色域屏也报 10 位色深，但采集链路没有这个问题。
- 不要靠分析画面去猜。画面级的检测只拦得住「整帧纯白」，拦不住「发白过曝但还有内容」。
- 多显示器时只要有一台开着 HDR 就整体走系统截图；每次截图都重新取，用户开关 HDR 立刻生效。

用 `ztools.screenCapture()` 要知道的两个副作用：

- 它把截图写进剪贴板，宿主再从剪贴板读回来（`electron.clipboard.readImage()`），所以每次调用都会冲掉用户剪贴板里原来的内容。
- 轻影截图的代码注释里写明它在系统缩放不是 100% 时返回的是逻辑像素的图（会糊），所以它才自己再抓一张物理像素的。现在的 ZTools 是否还这样没有验证；HDR 屏多是高分屏，这一点要在真机上确认。

插件中心里没有例外：轻影截图、screenshot-annotate、shortcut-capture 和馒头 OCR、ocr-new 都用 `ztools.screenCapture()` 框选，自己的界面只负责选完之后的标注或识别；没有自己抓冻结画面来框选的，也没有任何一个处理了 HDR。轻影和 screenshot-annotate 选完后还会用 `desktopCaptureSources` 重新抓一张「更清晰的图」来替换，从代码推断它们在 HDR 下同样会发白（没有实测）。

评估过、没有采用的办法：

- 随插件带一个 GDI 取帧程序（.NET，用系统自带的 `csc.exe` 编译，7 KB，声明在 `plugin.json` 的 `unpack` 字段里，先例是插件中心的 local-search-neo）。技术上做通过：1080p 取一帧约 100 毫秒，全屏测试图逐点比对一致。被产品负责人否决：插件里不能多一个外挂程序。以后不要再提这条路，除非对方先放开这个限制。
- `getUserMedia` 桌面流：Chromium 146 里只有 Windows 11 24H2 及以上才默认用 Windows Graphics Capture，更早的系统仍然是 DXGI。在 ZTools 插件窗口里这个接口是能用的（插件中心的 anywhere 用它录系统声音），但 HDR 下的画面没有验证过。
- 在插件 preload 里另起 PowerShell 做截图：`powershell.exe` 的清单里没有 DPI 感知声明，高分屏上会被系统缩放；冷启动 0.5～1 秒；「PowerShell 现场编译一个截屏程序」也容易被杀毒软件拦截。

## 原因与后果

2026-11-11 用户反馈「HDR 截图直接全白」，当时只在采集边界加了「整帧纯白」检测并回退系统截图，认为根因是 DXGI 把 HDR 帧截断成 8 位、要等换用 Windows Graphics Capture 才能修。2026-11-25 客户反馈「太白了过曝，看不了」：画面不是整帧纯白，检测拦不住。

这次对照宿主源码和 Electron 41.4 / Chromium 146 / WebRTC m146 的源码才确认：宿主自带截图和插件拿画面走的根本不是一条路（GDI 对 DXGI），差别不在「会不会全白」，而在「DXGI 这条路在 HDR 下就没有做过色调映射」。早一点去读宿主原生模块的导入表，就能早一点定位。

这一天的排查还绕了一段弯路，值得记下来：

1. 定位到根因后，直接做了「HDR 下改用自带截图框选」。用户否决：「为什么原生的支持，我们的不能支持？这不是我想要的」。
2. 于是做了一个随插件发布的 GDI 取帧程序，技术上跑通了。用户否决：「多一个外挂程序是不可接受的」。
3. 用户让去看同类插件怎么做。看完发现同类插件全都用自带截图框选，最后回到第 1 步的做法。

「要不要保住自己的框选界面」「插件里能不能带二进制」这两条是产品决定，不是技术决定。动手之前应该先把它们问清楚，并把同类插件的做法一起摆出来。

## 来源

- 宿主原生模块：`D:\soft\zTools\resources\app.asar.unpacked\resources\lib\win\ztools_native.node` 的导入表里只有 `BitBlt`（GDI32）和 GDI+，没有 D3D11/DXGI。
- ZTools 3.2.0 主进程（Electron 41.4.0 / Chromium 146.0.7680.216）：`desktop-capture-sources` 处理器直接调用 `electron.desktopCapturer.getSources(options)`；`screen-capture` 处理器走原生模块的区域截图，成功后用 `electron.clipboard.readImage()` 取图。
- Electron 41：`shell/browser/api/electron_api_desktop_capturer.cc`（屏幕缩略图用 `content::desktop_capture::CreateScreenCapturer`）、`shell/common/gin_converters/gfx_converter.cc`（显示器对象的 `colorDepth` / `depthPerComponent` / `colorSpace` 字段）。
- Chromium 146：`content/public/browser/desktop_capture.cc`（特性 `DirectXCapturer` 默认开启）、`chrome/browser/media/webrtc/native_desktop_media_list.cc`（`ScaleDesktopFrame` 只缩放并把 alpha 置 255）、`content/browser/media/capture/desktop_capture_device.cc` 与 `media/webrtc/webrtc_features.cc`（`AllowWgcScreenCapturer` 默认关闭，Windows 11 24H2 起自动打开）、`ui/display/win/screen_win.cc`（HDR 时 `depth_per_component = 10`）。
- WebRTC m146：`modules/desktop_capture/screen_capturer_win.cc`（DXGI 为主、GDI 兜底）、`win/dxgi_output_duplicator.cc`（注释写明 HDR 显示器返回 `R16G16B16A16_FLOAT` 并放行）、`win/dxgi_texture_staging.cc` 与 `win/dxgi_frame.cc`（按原格式拷贝，再按 `FOURCC_ARGB` 包装，没有转换）。
- 微软文档 [Using DirectX with Advanced Color (HDR/WCG)](https://learn.microsoft.com/en-us/windows/win32/direct3darticles/high-dynamic-range) 的 “Capturing HDR and WCG screen content”：桌面复制这类接口拿到的是 HDR 原始像素，HDR→SDR 色调映射要调用方自己做。
- 同类插件：插件中心源码在本机有一份克隆 `~/.config/ztools/ZTools-plugins`（是缺 blob 的部分克隆，`git grep` / `git show` 会按需联网取文件）。看过 `plugins/` 下的 mt-ocr、ocr-new、snap-capture（轻影截图 1.11.2）、screenshot-annotate、shortcut-capture、ssh-screenshot、screen-to-gif、screen-recorder。
- 本项目实现：`plugin/src/capture/desktop-capture.js`（`isHdrDisplay`、`captureDisplay` 在 HDR 显示器上直接报错）、`plugin/src/main.js`（`startScreenshotFlow` 在 HDR 时走 `startNativeScreenshotFlow`）。
- 回归测试：`tests/desktop-capture.test.js`、`tests/prime-frame.test.js`、`tests/e2e/integration/flow.spec.ts`（「HDR 显示器的截图流程」4 条）；`tests/e2e/capture/overlay.spec.ts` 保留整帧纯白的兜底用例。
- 没有实测的部分：本机显示器不支持 HDR（系统缩放也是 100%），HDR 下两种采集方式的实际画面、自带截图在缩放非 100% 时的清晰度、以及这次修改在 HDR 机器上的效果，都没有在真机上看过，要等用户在开着 HDR 的 Windows 机器上验证。
