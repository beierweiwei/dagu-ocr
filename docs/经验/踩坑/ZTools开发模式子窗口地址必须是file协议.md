---
status: 待审核
updated: 2026-12-08
---

# ZTools 开发模式下子窗口地址必须是 file:// 协议

## 约束

宿主 `createBrowserWindow` 对传入 URL 有硬校验:**非 file:// 协议直接拒绝**(解包宿主代码:`if (scheme && scheme !== "file") event.returnValue = new Error("The URL must be a local address starting with file://")`)。

正式版页面加载自 `file:///.../index.html`,子窗口地址相对解析自然得到 file://,一切正常。**开发模式**(页面由 vite `http://127.0.0.1:5173` 服务)下,`new URL('overlay.html', window.location.href)` 得到的是 `http://.../overlay.html`——被宿主拒绝,`createBrowserWindow` 返回 Error,子窗口创建失败。

后果链:截图覆盖层创建失败 → 走 native 截图回退 → 编辑窗口也创建失败 → 插件代码的 fallback(主窗口自己导航到 overlay.html)生效 → **截图/编辑页面渲染进主窗口的插件视图(高度 600),图片被压进主窗口尺寸**,用户看到「截图变到主窗口下面、大小限制在主窗口里」。

修复(本项目):`preload.cjs` 暴露插件安装目录(dist)的 file:// 目录地址(`__daguOcrPluginDirUrl = pathToFileURL(__dirname).href + '/'`,`__dirname` 即 dist);`src/child-window-url.js` 的 `resolveChildWindowBase` 在页面协议非 file: 且基址可用时改用该基址拼子窗口地址,正式版行为完全不变。

注意:开发模式下子窗口加载的是 **dist 里的构建产物**(overlay.html/pin.html),改动 overlay/pin 源码后要 `npm run build` 同步 dist 再走查;替换 dist 后宿主视图缓存着旧 preload,需要重启 ZTools 或重装开发副本才生效。

## 原因与后果

- 现象(走查现场,宿主 main.log 2026-12-08 11:07):F1 正常派发 enter,但整个流程**没有任何 `pluginWindow:create` 日志**(子窗口全部创建失败),1.5 秒后出现 `showWindow 时恢复 mainHide 插件高度: 600`(fallback 里 showMainWindow 的痕迹)。
- `createBrowserWindow` 失败在渲染进程 console(`console.warn('创建覆盖层窗口失败')`),宿主日志看不到,只能从「没有 create 日志」反推。

## 来源

- 宿主代码:ZTools app.asar `createBrowserWindow` plugin.api handler 的 scheme 校验。
- 本项目实现:`plugin/preload.cjs`(`__daguOcrPluginDirUrl`)、`plugin/src/child-window-url.js`、`plugin/src/main.js`(`childWindowUrl()`)。
- 回归测试:`tests/child-window-url.test.js`(5 条单测)、`tests/e2e/ocr/child-window-url.spec.ts`(4 条 E2E,含 v1.3.0 行为锁定)。
