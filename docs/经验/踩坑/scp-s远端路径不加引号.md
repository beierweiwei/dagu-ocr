---
status: 待审核
updated: 2026-11-24
---

# `scp -s`（SFTP 协议）下远端路径不加引号

## 约束

用系统 `scp -s` 传文件时，远端路径原样作为一个参数传给 scp，不做任何引号或转义；只拒绝换行、NUL 等控制字符。远端路径必须是绝对路径（`/` 开头）。

本地文件只传文件名，把工作目录（`cwd`）设为文件所在目录，避免 Windows 盘符里的冒号（`C:\...`）被 scp 当成「主机名:路径」。

## 原因与后果

实测（OpenSSH_for_Windows_9.5p1，2026-11-24）：`-s` 走 SFTP 协议，路径直接通过协议发给服务端，不经过任何一端的 shell。

- 带空格的路径不加引号：上传、下载都成功。
- 加了单引号：失败，报 `No such file or directory`，引号成了文件名的一部分。

同时因为不经过 shell，这种传法天然不存在命令注入，不需要为 `;`、`$`、反引号做转义。SFTP 协议不展开 `~`，也不按登录目录补全相对路径。

失败特征（用于翻译错误提示）：退出码 255 是连接或认证阶段（`Permission denied`、`Connection refused`、`Could not resolve hostname`、`Host key verification failed`），退出码 1 是传输阶段（`No such file or directory`、`Permission denied`）。

## 来源

- 本项目实现：`transfer/src/core/scp-args.js`；验证脚本 `scripts/verify-ssh-transfer.mjs`（7 项全过）。
