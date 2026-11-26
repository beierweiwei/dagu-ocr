---
status: 待审核
updated: 2026-11-25
---

# 运行中的 ZTools 被原地替换插件包后会读错位

## 约束

用 `scripts/install-to-ztools.mjs`（`npm run install:ztools`）更新本机已安装的插件包，是在 ZTools 运行期间原地覆盖 `~/.ztools/plugins/<名字>-<版本>-<哈希>.asar`。**装完必须重启 ZTools，重启之前这个插件在运行中的 ZTools 里是坏的**，包括和这次改动无关的功能。

- 主进程用 Node 的 asar 模块读插件包。目录索引按包的路径缓存在进程里（`@electron/asar` 的 `readFilesystemSync`），文件被替换后缓存不会失效，之后读 `plugin.json` 等文件是拿旧索引里的偏移量去读新文件，读到的是别的文件的内容。
- 日志里的样子：每次启动插件都报 `[Commands] 读取插件配置失败: SyntaxError: Unexpected token 'r', "r; min-hei"... is not valid JSON` 和 `读取 plugin.json 失败`（读到的是一段 CSS），堆栈在 `AppsAPI.addToHistory`、`AppsAPI.launch`。子窗口建得出来（有 `[pluginWindow:create]` 和 `dom-ready`），但截图窗口一直不出现，用户按 Esc 才退得出去。
- 怎么确认是这个问题：ZTools 进程的启动时间早于插件包的修改时间。PowerShell 里 `(Get-Process ZTools | Sort StartTime | Select -First 1).StartTime` 对插件包文件的修改时间。磁盘上的包本身是好的：另开一个 Node 进程用 asar 读 `plugin.json` 能正常解析。
- 恢复：结束所有 `ZTools.exe` 进程再启动 `D:\soft\zTools\ZTools.exe`。脚本现在发现 ZTools 在运行会打醒目提示，但这只是提示，装完的人要负责把重启这一步做完。

## 原因与后果

2026-11-25 装完 HDR 修复后只说了「重启 ZTools 后生效」，用户没有重启就去试，结果普通截图也不动了（「正常截图都不可用了」）。当时 ZTools 是 13:20 启动的，插件包在 15:56 和 16:01 各被替换过一次。重启 ZTools 之后日志里不再有报错。用户遇到问题时看到的是功能全坏，很容易以为是代码改坏了。

## 来源

- 宿主日志 `~/.ztools/logs/main.log`：17:37、17:39 两次启动插件的报错堆栈；重启后（17:56）没有报错。
- asar 模块的缓存：`node_modules/@electron/asar/lib/disk.js` 的 `readFilesystemSync`、`uncacheFilesystem`。
- 本项目实现：`scripts/install-to-ztools.mjs`（替换插件包后检测 ZTools 是否在运行并提示重启）。
