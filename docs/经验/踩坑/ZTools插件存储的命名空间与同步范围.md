---
status: 待审核
updated: 2026-11-25
---

# ZTools 插件存储的命名空间与同步范围

## 约束

在 ZTools（3.2.0）插件里存数据前，先分清哪些内容会随账号同步：

- `ztools.dbStorage` 的每个键都会被宿主自动加上 `PLUGIN/<插件名>/` 前缀，插件之间互不可见；键名随便取，没有校验，单个文档上限 1MB。**`dbStorage` 里的所有内容都属于账号范围，会随 ZTools 账号备份同步到别的机器**，没有办法按键选择不同步。
- 插件自己的 `localStorage` 属于 `persist:<插件名>` 这个会话分区，只在本机，永不同步；卸载、重装、升级插件都不会清掉它。
- 官方的「备份 / 同步」就是 ZTools 账号同步；`export-all-plugins` 只导出插件代码，不含数据。
- 所以：偏好设置直接放 `dbStorage`；不想默认同步的内容（密钥、密码）放 `localStorage`，要同步时由用户打开开关，再往 `dbStorage` 另写一份同步副本，关闭开关时删除副本。两个插件共用 `plugin/src/core/synced-secrets.js` 实现这套规则。
- 读配置时「同步副本」和「本机副本」的优先级要定好：开关打开时以同步副本为准（另一台机器改过的密码要能生效），开关关闭时忽略同步副本。
- 流程代码里顺手调用「保存配置」（例如记住上次使用的目标）时，要保证只写偏好、不碰密钥文档，否则密码可能被整份写进 `dbStorage`。

## 原因与后果

宿主主进程里 `db-storage:set-item` 一类的处理函数统一用 `getPluginPrefix(event)` 加前缀；`SyncApi.shouldSync(docId)` 只看文档 id 是不是以 `PLUGIN/` 等前缀开头。`clearPluginData` 只删 LMDB 里的 `PLUGIN/<name>/` 文档和 `plugins-data` 目录，主进程里没有任何 `clearStorageData` 调用。

大古截图的密钥存储（本机 + 「同步密钥」开关）就是按这个规则设计的；2026-11-25 大古快传的 SSH 登录密码沿用了同一套。如果直接把密码和目标列表存在同一个 `dbStorage` 文档里，密码就会在用户不知情的情况下同步到云端。

## 来源

- 宿主主进程（ZTools 3.2.0）：`getPluginPrefix` / `getPluginDataPrefix`、`db-storage:*` 的 IPC 处理函数、`SyncApi.shouldSync` 与 `isAccountSyncDoc`、`clearPluginData`、`getPluginSessionPartition`。
- 本项目实现：`plugin/src/core/synced-secrets.js`、`plugin/src/core/storage.js`、`plugin/src/core/kv.js`、`transfer/src/core/config-store.js`；跨机器同步的用例见 `tests/sync-repro.test.js`。
