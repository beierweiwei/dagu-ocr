---
status: 待审核
updated: 2026-11-24
---

# 插件根目录 `package.json` 是 `"type": "module"` 时，`preload.js` 加载失败

## 约束

插件的 preload 文件用 `.cjs` 扩展名（`preload.cjs`），不要放在 `"type": "module"` 的目录下叫 `preload.js`。如果一定要用 `.js`，就把它放进单独的子目录，并在该目录放一个 `{"type": "commonjs"}` 的 `package.json`（官方模板就是这么做的）。

改 preload 的文件名或位置时，要同步改三处：`plugin.json` 的 `preload` 字段、`createBrowserWindow` 里子窗口的 `webPreferences.preload`、构建脚本里复制 preload 的那一行。`tests/preload-loading.test.js` 会检查这三处，以及 preload 在开发模式下是否会被当作 CommonJS。

## 原因与后果

Electron 按离 preload 最近的 `package.json` 的 `type` 字段决定 `.js` 文件是 CommonJS 还是 ES 模块。本仓库两个插件的根目录为了 `vite.config.js` 都声明了 `"type": "module"`。

- 开发模式下插件目录就是项目目录，`preload.js` 被当成 ES 模块，Electron 报：`require is not defined in ES module scope, you can use import instead. This file is being treated as an ES module because it has a '.js' file extension and … package.json contains "type": "module"`。如果 preload 里用了 `try/catch` 兜底，连报错都看不到，表现只是页面上一个 preload 接口都没有。
- 正式安装包（asar）里没有 `package.json`，所以同样的问题线上不出现，只在开发模式出现。
- 浏览器里的 E2E 不经过 preload，发现不了这类问题。2026-11-24 大古快传第一次在真实客户端里以开发模式运行时，列表位置显示「需要在 ZTools 中运行」，根因就是这个；大古截图的开发模式此前也一直受影响。

实测（Electron 45.4.1，与 ZTools 插件视图相同的 webPreferences）：

| 放置方式 | 结果 |
|---|---|
| `preload.js`，同目录有 `"type": "module"` | 加载失败 |
| `preload.cjs`，同目录有 `"type": "module"` | 正常，相对路径的 `require` 也能解析 |
| `preload/index.js` 加 `preload/package.json` 为 `"type": "commonjs"` | 正常 |

## 来源

- 验证脚本：`scripts/probe-preload.cjs`，需要本机有 Electron，用法见文件头注释。
- 官方模板：ZTools 开发者工具插件里的 `vue-vite/src-ztools/preload/`（`services.js` 加一个 `"type": "commonjs"` 的 `package.json`）。
- 本项目：`plugin/preload.cjs`、`transfer/preload.cjs`。
