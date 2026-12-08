---
status: 待审核
updated: 2026-11-25
---

# Windows 自带 OpenSSH 的 scp 用 SSH_ASKPASS 传密码

## 约束

要让系统自带的 `scp` / `ssh`（Win32-OpenSSH）在程序里按密码登录，没有「命令行传密码」的参数，只能用它的 askpass 机制。按下面的写法可以稳定工作（OpenSSH_for_Windows_9.5p1 实测）：

- 生成一个辅助脚本（`.cmd`），只负责把环境变量原样打印出来，脚本里不写密码：

  ```bat
  @echo off
  powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Console]::Out.Write($env:DAGU_SSH_ASKPASS)"
  ```

- 给 scp 的子进程环境加三项：`SSH_ASKPASS=<脚本路径>`、`SSH_ASKPASS_REQUIRE=force`、密码本身放在一个专用环境变量里。密码不落盘、不进命令行、不写进脚本；脚本用完即删。
- ssh 的选项要去掉 `BatchMode=yes`（带着它 ssh 根本不询问密码，直接 `Permission denied`），并加上 `PubkeyAuthentication=no`、`PreferredAuthentications=password,keyboard-interactive`、`NumberOfPasswordPrompts=1`（否则错密码会连试三次，容易被服务器封禁；不关公钥则 askpass 可能把密码当成私钥口令送去）。
- 用 PowerShell 打印而不是 `echo %VAR%`：`echo` 会改写密码里的 `& | % ! ^ < >`，PowerShell 加 UTF-8 输出后，特殊字符和中文密码都原样送达。
- 目录名带空格的脚本路径可以直接用；用 `windowsHide: true` 启动 scp 时，辅助脚本不会闪出控制台窗口。
- `SSH_ASKPASS_REQUIRE=force` 不能省。不带它时（无论是否设置 `DISPLAY`）Windows 11 上的 ssh 会一直等一个不会出现的输入，表现为卡死、没有任何报错输出。
- 只在 Windows 上启用。另外，较新的 Node（18.20 / 20.12 起）拒绝直接 `spawn` `.cmd` 文件（报 `EINVAL`）；这不影响 ssh 去调用辅助脚本，但自己写测试时要经 `cmd.exe /c`，或者直接检验脚本内容。

本机验证密码登录时注意：

- Windows 的 sshd 只有以 SYSTEM 身份运行（也就是作为服务运行）才能给别的用户建立会话。用管理员身份临时起的 sshd，别的账户登录会卡在会话阶段（认证成功后没有下文）。要验证密码登录，直接连本机已经装好的 OpenSSH 服务器（22 端口），再用 `scripts/temp-sshd-password.mjs` 建一个临时本地账户，验证完 `teardown`。
- `net user` 创建账户时密码超过 14 个字符会在控制台里追问，无法自动应答，所以临时密码要不超过 14 个字符。
- 认证成功后偶尔遇到 SFTP 会话迟迟不动的情况（原因没有查明），所以调用方必须有可靠的超时，见 [子进程超时要结束整棵进程树](子进程超时要结束整棵进程树.md)。

## 原因与后果

ssh 在需要密码且拿不到终端时，会启动 `SSH_ASKPASS` 指定的程序，把它打印的第一行当作密码。Windows 11 上的 ssh 默认忽略这个设置，必须用 `SSH_ASKPASS_REQUIRE=force` 强制（Win32-OpenSSH 的 issue #2115）。网上的资料对 `.cmd` 能否被当作 askpass 说法不一，早期版本报 `CreateProcess failed: 193`；9.5p1 上实测可用。

2026-11-25 做大古快传的密码登录时，第一次实测卡了近五分钟：先是临时 sshd 以管理员身份运行导致别的账户建不了会话，误以为是 askpass 不通；改为连系统已有的 sshd 后一次通过。

## 来源

- 本项目实现：`transfer/node/transfer-services.cjs`（`createAskpassHelper`、`runScp`）、`transfer/src/core/scp-args.js`（密码登录的选项与失败文案）。
- 验证脚本：`scripts/verify-ssh-transfer.mjs`（密码登录 8 项）、`scripts/temp-sshd-password.mjs`。
- 宿主外部的参考：Win32-OpenSSH issue [#2115](https://github.com/PowerShell/Win32-OpenSSH/issues/2115)（Windows 11 上要带 `SSH_ASKPASS_REQUIRE`）、Stack Overflow [How to make ssh receive the password from stdin on Windows](https://stackoverflow.com/questions/42962849/how-to-make-ssh-receive-the-password-from-stdin-on-windows)（自引用的批处理做法）。
- 实测环境：OpenSSH_for_Windows_9.5p1（`C:\Program Files\OpenSSH`），Windows 11 22000。
