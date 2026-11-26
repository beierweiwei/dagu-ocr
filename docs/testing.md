# 测试说明

## 环境准备

```bash
npm install
# E2E 使用系统安装的 Google Chrome，不下载 Playwright 浏览器
```

## 单元测试

```bash
npm test
```

## 安装到本机 ZTools

```bash
npm run install:ztools
```

构建两个插件并装进本机 ZTools：复制到 `~/.ztools/plugins/<名字>/`，同时原地覆盖 ZTools 实际加载的插件包。**装完必须马上重启 ZTools**：运行中的 ZTools 会按旧目录索引读新文件，重启之前这个插件整个不可用，包括和这次改动无关的功能。脚本发现 ZTools 在运行时会提示。

## E2E 测试

运行 Chromium 测试：

```bash
npm run test:e2e:chromium
```

测试配置会记录实际使用的系统 Chrome 路径或 `chrome` channel。

仓库里有两个插件，E2E 会同时启动两个开发服务器：大古截图在 `4173`，大古快传在 `4174`（可用 `DAGU_OCR_E2E_PORT` 与 `DAGU_TRANSFER_E2E_PORT` 更换）。

大古快传的 Node 侧能力在单元测试里用假的 `scp` 脚本验证（参数透传、超时、密码登录时交给 scp 的环境变量与辅助脚本）；真实 `scp` 的传输链路用 `scripts/verify-ssh-transfer.mjs` 对一个 SSH 服务端验证，免密登录和密码登录的做法见 [requirements-transfer.md](./requirements-transfer.md)。密码登录的验证需要一个临时本地账户，用 `scripts/temp-sshd-password.mjs setup` 创建、验证完用 `teardown` 删除。

`tests/e2e/theme.spec.ts` 把两个插件的各个界面在深浅两种主题下各截一张图到 `artifacts/theme-review/`，改了配色后可以打开这些图人工复核。

截图的 HDR 处理只能在浏览器里模拟：E2E 的宿主替身把显示器报成 10 位色深，验证插件会改走 ZTools 系统截图。HDR 下的真实画面（桌面捕获发白、系统截图正常）要在开着 HDR 的 Windows 机器上人工确认，见 [requirements.md](./requirements.md) 4.1。

报告和失败产物位于 `artifacts/`，该目录不会进入插件发布目录。
