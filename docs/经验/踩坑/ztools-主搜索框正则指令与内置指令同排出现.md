---
status: 待审核
updated: 2026-11-25
---

# ZTools 主搜索框里，正则指令和内置指令一起出现，默认选中看使用次数

## 约束

用 `regex` 指令做「输入或粘贴一段内容就出现某指令」时：

- 输入的文字和粘贴的内容都会拿去匹配所有 `regex`、`over` 指令。匹配到的 `regex` 指令显示在启动器「最佳匹配」那一排图标里，`over` 指令显示在「匹配推荐」里。
- 内置的「前往文件夹」对本地路径（`C:\…`）和以 `/`、`~/` 开头的路径都匹配，「打开网址」对网址匹配。给路径、网址类的文本加指令，会和这些内置指令出现在同一排。
- 这一排默认选中使用次数多的指令。所以输入或粘贴路径后直接回车，触发的往往是内置指令，不是新加的那条；按 `→` 或 `Tab` 移到新指令再回车，或者点图标。插件改变不了这个顺序。
- 需求和走查清单里要把这一点写明，否则会被当成「回车没触发」。
- 图标按功能（`feature.icon`）取，同一个功能下的指令共用一个图标。要让两条指令的图标不同，给功能分别配图标文件。

## 原因与后果

2026-11-25 走查「分享本地文件」「下载远端文件」：按宿主源码，「前往文件夹」已经用过一次，排在两条新指令前面，直接回车会打开文件夹。事先告诉用户要按 `→` 再回车，可以省掉一轮「回车打开的是文件夹」的反馈。下载功能原先和上传共用向上箭头的图标，在那一排里分不清，改成单独的下载图标。

## 来源

- 宿主启动器渲染进程（ZTools 3.2.0）：`useSearchResults`（`bestMatches`、`recommendations`）、`sortByUsage`、`searchTextCommands`、`useNavigation`（默认选中第 0 行第 0 列）、`buildPluginCommandItems`（`featureIcon`）。
- 内置系统插件清单：`<ZTools 安装目录>\resources\app.asar.unpacked\internal-plugins\system\plugin.json`。
- 本项目清单与测试：`transfer/plugin.json`、`tests/transfer/manifest.test.js`。
