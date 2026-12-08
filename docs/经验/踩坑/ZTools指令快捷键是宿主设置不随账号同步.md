---
status: 待审核
updated: 2026-12-06
---

# ZTools 指令快捷键是宿主设置，不随账号同步

## 约束

插件指令（feature/cmd）的全局快捷键不是插件的数据，换机器不会自动恢复：

- 快捷键在 ZTools 设置页（`ui.router?router=Shortcuts`）里绑定，属于宿主管理的设置；插件源码里没有、也不应该有它的存储。
- 数据存在宿主自己的 LMDB 文档 `ZTOOLS/global-shortcuts`（device 库），结构为 `{ shortcut, target: "<插件名>/<指令名>", enabled, autoCopy, preScreenshotOptimization }`；指令别名（`ZTOOLS/command-aliases`）同理。
- 宿主账号同步白名单（`SyncApi.shouldSync` → `isAccountSyncDoc`）只认 `ZTOOLS/user-settings`、`ZTOOLS/ai-models`、`ZTOOLS/web-search-engines`、`ZTOOLS/avatar`、`PLUGIN/` 前缀。`ZTOOLS/global-shortcuts` 不在其中，写入时 `syncEnabled=false`，不产生 revision/changelog，永不上传。
- 插件的所有存储通道都到不了这个文档：`dbStorage` 写键会被宿主强制加 `PLUGIN/<插件名>/` 前缀，`localStorage` 只在本机分区。所以「快捷键不同步」插件侧无解，不是插件可修的问题。
- 替代通道：宿主的本地全量备份/导入（`FULL_IMPORT_KEY_MAP`）包含 `global-shortcuts`，换机时可用本地备份文件导入；或在新机器的设置页手动重绑一次。

## 原因与后果

宿主主进程（ZTools 3.2.0）的同步过滤按文档 id 白名单放行，只有账号范围的文档才进 changelog 并上传云端；指令快捷键被设计成设备级设置。用户在新机器上看到「配置都同步过来了，快捷键却要重设」，会误以为是插件丢了数据——先分清归属再动手，别试图通过迁移插件存储来修。

2026-12-06 调查「大古截图快捷键不同步」时确认：本机 `~/.ztools/lmdb/device/data.mdb` 里有 `{"_id":"ZTOOLS/global-shortcuts","data":[{"shortcut":"F1","target":"dagu-ocr/截图",...}]}`，而 accounts 两个库中该键 0 命中；插件 `localStorage`（leveldb）中只有 `ocr_history` / `dagu-ocr-editor` / `dagu-ocr.secrets`，无任何快捷键键。

## 来源

- 宿主主进程（ZTools 3.2.0，`out/main/chunks/appMain-*.js`）：`HOST_STORAGE_KEYS`、`ACCOUNT_SYNC_PREFIXES` / `ACCOUNT_EXACT_KEYS` / `DEVICE_EXACT_KEYS`、`getStorageScopeForKey`、`SyncApi.shouldSync`、`SyncApi.putInTransaction`（`syncEnabled` 分支）、`loadAndRegisterGlobalShortcuts`、`FULL_IMPORT_KEY_MAP`。
- 宿主渲染进程：设置入口 `featureCode: "ui.router?router=Shortcuts"`（`out/renderer/assets/index-*.js`）。
- 相关条目：[[ZTools插件存储的命名空间与同步范围]]（插件侧 `dbStorage`/`localStorage` 通道与同步开关的设计）。
