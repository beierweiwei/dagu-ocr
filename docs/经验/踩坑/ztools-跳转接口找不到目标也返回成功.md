---
status: 待审核
updated: 2026-11-24
---

# ZTools 跳转接口找不到目标插件时也返回成功

## 约束

用 `ztools.redirect([插件标题, 指令名], payload)` 跳到另一个插件时，不能靠返回值判断跳转是否成功。发起方必须等到「对方确实接手」的确认后，才能关闭自己的窗口或丢弃数据；超时则按失败处理。

可用的确认信号有两个，任选其一或并用：

- 跳转成功时宿主会执行 `hidePluginView()`，向发起方插件视图派发 `PluginOut`，也就是页面里 `ztools.onPluginOut` 的回调会被触发；找不到目标时不会触发。
- 目标插件读到交接内容后留一个确认文件，发起方轮询它。

跳转规则（ZTools 3.2.0 源码 `PluginRedirectAPI`）：

- 标签是数组时按「插件 `title` + 指令 `label`」定位，不是插件 `name`，也不是 feature 的 `code`。
- payload 必须是字符串；非空 payload 只匹配 `regex` / `over` 类型的指令，不要求正则命中，`img` / `files` 类型无法通过跳转带入 payload。
- 跳转后发起方的子窗口（`createBrowserWindow` 创建的）不会被关闭，需要自己关；发起方主视图被隐藏但保留缓存。

## 原因与后果

宿主在找不到插件或指令时只调用 `showNotification('未找到插件或指令…')` 然后 `return`，异常也被捕获后弹通知，所以 `handleRedirect` 始终返回 `true`。宿主没有提供「查询某插件或指令是否已安装」的接口（preload 共 101 个 API，`getFeatures` 只管动态 feature）。

后果：若按返回值判断，「大古截图 → 分享到大古快传」在没安装快传时会直接关闭截图界面，截图丢失。

本项目实现：`plugin/src/share/handoff.js`（`acknowledgeHandoff`、`waitForHandoff`）、`shared/dagu-transfer-shared.cjs`（确认文件 `<交接文件名>.ack`）。

## 来源

- 宿主源码：`tmp_ref/main/appMain-9GEoA_QC.js` 的 `PluginRedirectAPI`（`isCmdMatchPayload`、`processRedirect`）与 `PluginManager.hidePluginView`。
- E2E 的宿主替身必须按这个行为来写（返回 `true` 但不写确认），否则断言会因为错误的原因通过。
