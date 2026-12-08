---
status: 待审核
updated: 2026-12-07
---

# ZTools「同文本指令重入」守卫会吞掉插件快捷键

## 约束

宿主对**非多开插件**有一个单例重入守卫:当主窗口「当前插件」仍是本插件、且上一次与这一次都是**文本型指令**、且 featureCode 相同时,宿主**直接跳过 onPluginEnter**,插件页面收不到任何事件(无兜底通知)。全局快捷键、启动器回车都走这条链路。

主窗口「当前插件」状态只在这些时点被清:插件调 `outPlugin`、用户按 Esc 回搜索页、切入其他插件、宿主终止插件。**截图/OCR 这类动作型流程结束后,若插件不主动退出,状态就驻留**——用户几小时后再按快捷键,静默无效。宿主还会在 `showWindow` 时把 mainHide 插件高度恢复(日志「showWindow 时恢复 mainHide 插件高度」),用户看到的是插件主页,更容易误判成「快捷键坏了」。

插件侧的防御(截至 2026-12-08 的定论):

1. **收尾即退**:每个流程收尾路径(取消 Esc、复制、保存、分享、贴图窗口全关)都要 `outPlugin`;漏掉任何一条都会造成驻留。这条是 v1.3.0 既有行为,保持。
2. **失焦定时退出:已否决回退**。曾实现「主窗口 blur 5 秒后自动 outPlugin」,机制上可行,但对「OCR 结果页驻留后用户切走」场景,再唤主窗口显示的是搜索页而非上次结果页——产品判定任何可见行为变化不可接受,已回退。结果页驻留场景插件侧无副作用解,靠宿主反馈解决。

注意 `getPluginInfoByWebContents` 只认主窗口插件视图与分离窗口,**不认 `createBrowserWindow` 创建的子窗口**——覆盖层不能自己调 `outPlugin`,收尾动作必须由主窗口页面完成。

## 原因与后果

宿主判定(解包 ZTools app.asar 佐证):

```js
shouldSkipReEnter(pluginPath, featureCode) {
  const lastState = this.pluginLastEnterState.get(pluginPath);
  return lastState?.cmdType === "text" && currentCmdType === "text"
    && lastState.featureCode === featureCode;
}
// 仅在 currentPluginPath === pluginPath 的缓存复用分支被调用
```

实测宿主日志特征(每次快捷键被吞时都有):

- `[Plugin] 同文本指令重入，跳过 onPluginEnter` + 装配追踪 `stage: 'singleton-skip-reenter'`
- 该次「启动插件」有日志但**没有** `PluginEnter` 派发(正常链路:启动插件 → 装配 → `PluginReady`/`PluginEnter` 派发)

三个驻留入口(宿主 main.log 实锤):截图→OCR 结果页驻留(`result` 路径不退插件)、贴图驻留(`closed` 到达时贴图窗口活着,插件为保子窗口进程不退)、覆盖层收尾消息偶发丢失(主窗口页面被宿主后台节流时,收尾消息延迟数十秒才处理或丢失)。

## 来源

- 宿主日志:`~/.ztools/logs/main.log` 2026-12-07 12:31→14:31(贴图驻留 2 小时后 8 连按被吞)、14:32:09→14:32:46(OCR 结果驻留)、2026-12-05 21:18(消息丢失驻留)。
- 宿主代码:ZTools app.asar `appMain` chunk `shouldSkipReEnter` / `hidePluginView` / `out-plugin` IPC handler。
- 失焦兜底方案(已回退)的实现与测试在 git 历史 2026-12-07 前后的工作区改动里,仓库不含。
- 调查详情:`docs/调查报告-F1快捷键间歇性不触发截图.md`(含第 7 节返工记录)。
