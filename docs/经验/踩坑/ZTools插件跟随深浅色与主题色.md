---
status: 待审核
updated: 2026-11-25
---

# ZTools 插件跟随深浅色与主题色

## 约束

ZTools 插件的页面要跟随宿主的深浅色和主题色，做法是：

- 深浅色取 `ztools.getThemeInfo().isDark`（布尔值），变化时 `ztools.onThemeChange(callback)` 会回调同样的对象；插件自己用 `createBrowserWindow` 开的子窗口也会收到。给 `<html>` 加上 `dark` 类，由样式表里 `html.dark` 那一组变量接管配色。
- `ztools.isDarkColors` 是一个函数（同步 IPC，返回布尔值），不是属性；用的时候要调用它。
- 宿主的深浅色由它自己的主题设置决定，默认「跟随系统」（`nativeTheme.themeSource = 'system'`）。用户手动把 ZTools 固定成浅色或深色时，插件跟随 ZTools，这和贴在启动器里显示的观感一致。
- 主色优先取宿主注入的 `--plugin-primary-color`（主窗口、分离窗口、插件子窗口在 `dom-ready` 时都会被注入），取不到再按命名主题自己算：只有 `primaryColor === 'custom'` 时用 `customColor`，深色下取宿主的深色一组色阶（见 [ZTools 主色解析只认 custom 主题](ztools-主色解析规则.md)）。
- 深色下宿主的主色都偏亮（如 green 是 `#34d399`），主色按钮上的文字要改用深色，否则浅色底上出现白字发虚。按亮度选黑白文字时，深浅色两种模式用不同的门槛。
- 宿主没有主题接口时（普通浏览器、E2E 的部分替身），用 `matchMedia('(prefers-color-scheme: dark)')` 取系统深浅色。
- 界面颜色一律用变量（`--surface`、`--text-color`、`--hover-bg`、`--border-color`、`--primary-contrast` 等），不要写死白色或浅灰。压在图片上的元素（尺寸标签、就地文字框）和画布上的标注颜色不随主题变。
- 两个插件共用 `plugin/src/theme.js`、`theme.css`、`controls.css`（快传目录里是同步副本），改一处即可。

## 原因与后果

`createZtoolsThemeSync` 原先只同步主色，页面始终是浅色画布，对应的 E2E 还断言「深色主题下保持浅色」。2026-11-25 用户要求两个插件都跟随系统深浅色，于是给它加上了 `dark` 类的切换，并把断言反过来；截图工具条里下拉框、色块边框等几处写死的浅色改成变量后才在深色下正常。

核对配色不要只看断言：`tests/e2e/theme.spec.ts` 会把各个界面在深浅两种主题下各截一张图到 `artifacts/theme-review/`，逐张看一遍才发现问题（例如哪些元素还写死着浅色）。

## 来源

- 宿主 preload（`tmp_ref/preload/preload.js`）：`isDarkColors`、`getThemeInfo`、`onThemeChange`（推流 `update-theme-info`）。
- 宿主主进程（ZTools 3.2.0）：`buildThemeInfo`、`resolvePluginPrimaryColor`、`buildPluginThemeCSS`、`broadcastThemeInfoToAllPlugins`、`setupThemeChangeListeners`。
- 本项目实现：`plugin/src/theme.js`、`plugin/src/theme.css`、`plugin/src/controls.css`、`plugin/src/capture/overlay.css`；用例见 `tests/theme.test.js`、`tests/e2e/ocr/main.spec.ts`、`tests/e2e/theme.spec.ts`。
