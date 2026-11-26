---
status: 待审核
updated: 2026-11-24
---

# ZTools 启动器里的下拉列表：插件自绘列表 + `setSubInput`

## 约束

要做「启动器下方下拉列表、顶部搜索框过滤、上下键选择、回车触发」的界面时，做法是：

- 列表由插件页面自己画（`<li>` 加自己的 CSS），用 `ztools.setExpendHeight()` 按内容高度撑开插件视图，宿主上限 541px，超出后列表自己滚动。
- 顶部搜索框用 `ztools.setSubInput(onChange, placeholder)`，回调收到的参数是 `{ text }`（文档写的是字符串，两种都要兼容）。
- 键盘：在页面 `document` 上监听 `keydown`。插件处于激活状态时，启动器会把上下键、回车、Tab、左右键转发给插件视图（渲染进程 `handleArrowKeydown` → `sendInputEvent`）。
- 高度要等布局完成再量：连续两次 `requestAnimationFrame` 后调 `setExpendHeight`。
- 离开列表（例如切到配置页）时调用 `removeSubInput()`，否则搜索框会留在启动器上。
- 流程一旦进入任何阶段，上下键与回车就都要处理，包括搜索框被收起之后（处理中、失败、完成），否则失败后无法回车重试。

搜索框的内容可以这样控制（主窗口与分离窗口都有效）：

- `ztools.setSubInputValue(text)` 立刻设置输入框的文字，宿主随即把这段文字用 `sub-input-change` 回传给插件，并聚焦输入框。
- `ztools.subInputSelect()` 让输入框获得焦点并全选，之后用户输入或粘贴的内容会直接替换掉原有文字。
- 切换步骤时用这两个接口把搜索框设成新步骤应有的内容。请求要放在「进入步骤」的地方，不能放在渲染函数里：输入过程中每敲一个字都会重新渲染，放在渲染函数里会导致每输入一个字符搜索框就被重设或全选一次。

搜索框为空时粘贴文本的行为是个坑：宿主不把文字放进输入框，而是在旁边显示成一个「已粘贴」标签，也不通知插件（`sub-input-change` 只在输入框的文字变化时发出）。按退格键才会把标签里的文字填进输入框。如果需求要求「在主输入框里粘贴」，有两种情况：

- 框里已经有内容时，粘贴会插入或替换选中内容，流程能正常收到；
- 框为空时粘贴，回车后用 `ztools.clipboard.getHistory(1, 1)` 取剪贴板历史里最新的一条文本记录（`items[0].type === 'text'`，内容在 `content`），标签显示的就是它。读不到时给出提示。只在框里确实没有内容时才这样做，用户输入了不合法内容时不要拿剪贴板内容覆盖。

宿主还有一个没写进文档的列表模式：preload 里声明 `window.exports[code] = { mode: 'list', args: { enter, search, select, placeholder } }`，由宿主自己渲染列表。它有限制：默认选中固定是第一项、不能指定；选中变化没有回调；列表模式下 `onPluginEnter` 不触发。市场里的「VSCode 最近项目」插件（`ztool-vsc-recent`）用的是自绘列表，不是这个模式。

## 原因与后果

自绘列表用的是文档里有的接口，能在浏览器里做 UI 层 E2E，默认选中项也能自由控制；宿主列表模式是隐藏能力，行为可能随版本变化，且无法在浏览器里测试。

量高度太早会拿到旧布局的高度，列表底部被截掉。

在 ZTools 主搜索框里粘贴文本不受上面那条限制：宿主会单独拿粘贴的文本去匹配 `over` / `regex` 指令（`searchTextCommands(pastedText)`）。所以「输入或粘贴一段内容就直接出现某指令」可以用 `regex` 指令实现；这种情况下带进插件的类型标记未必是 `regex`，流程应当只看 payload 的内容。

读宿主源码时注意同名方法：`setSubInputValue` 在主进程里有两个，`PluginManager` 的那个只更新缓存（供分离窗口初始化时用），插件接口 `ipcMain.handle("set-sub-input-value")` 调的是 `PluginUIAPI` 的那个，才会真的改输入框。要顺着 IPC handler 找到实际被调用的那个。主窗口渲染代码里也搜不到 `select-sub-input` 这类 IPC 名，它们在主窗口的 preload 里被包装成了 `ztools.onSelectSubInput` 之类的方法名。2026-11-24 我因为读错了那个只做缓存的方法，一度得出「插件无法清空搜索框」的错误结论，多绕了两轮。

## 来源

- 本机已安装插件的参考实现：`ztool-vsc-recent`（`index.js`、`index.css`）。
- 本项目实现：`transfer/src/list/host-glue.js`、`transfer/src/list/TransferList.vue`、`transfer/src/flows/download-flow.js`。
- 宿主源码：`tmp_ref/preload/preload.js` 的 `activate-list-mode`；启动器渲染进程的搜索框组件（`handlePaste`、`handleArrowKeydown`、`convertToElectronKeyboardEvent`、`onSetSubInputValue`、`onSelectSubInput`）与 `searchTextCommands`；主进程 `PluginUIAPI` 的 `setSubInputValue`、`subInputSelect`；`ClipboardManager.getHistory`。
- E2E 的宿主替身要照这些行为来写，见 `tests/pages/TransferPage.ts`。2026-11-24 两个真实缺陷（进入步骤时没有重新全选搜索框、每敲一个字就重新全选一次）都是替身照实模拟之后才被测出来的。
