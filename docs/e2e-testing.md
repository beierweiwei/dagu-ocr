# E2E 测试指南

## 快速开始

### 1. 安装依赖
```bash
# 安装npm依赖
npm install

# E2E 使用系统安装的 Google Chrome，不下载 Playwright 浏览器
google-chrome --version  # Linux CI
# Windows 可通过 DAGU_OCR_PLAYWRIGHT_EXECUTABLE_PATH 指定 chrome.exe
```

### 2. 运行测试
```bash
# 运行所有测试（无头模式）
npm run test:e2e

# 运行所有测试（有头模式，可看到浏览器操作）
npm run test:e2e:headed

# 运行系统 Chrome 测试
npm run test:e2e:chromium

# 调试模式
npm run test:e2e:debug

# 查看测试报告
npm run test:e2e:report
```

## 测试结构

```
tests/
├── e2e/                      # E2E测试用例目录
│   ├── ocr/                  # OCR主页面测试
│   │   └── main.spec.ts      # 主页面核心功能
│   ├── capture/              # 沉浸式截图覆盖层测试
│   │   ├── overlay.spec.ts   # 框选、标注、复制/保存/固定/OCR/翻译、预抓帧
│   │   ├── pin.spec.ts       # 固定到屏幕的图片窗口
│   │   └── share.spec.ts     # 「分享」按钮：写交接文件、跳转、等待确认、未安装快传时保留界面
│   ├── integration/          # 集成测试
│   │   ├── flow.spec.ts      # 完整流程测试、截图抓帧时序、窗口回退、HDR 显示器改用系统截图
│   │   └── share-flow.spec.ts # 截图 → 跳转 → 大古快传 → 上传 → 剪贴板的跨插件链路
│   ├── transfer/             # 大古快传
│   │   ├── share.spec.ts     # 分享列表：过滤、高亮、回车上传、失败重试、无目标、密码登录
│   │   ├── download.spec.ts  # 下载两步流程、按密码登录
│   │   └── setup.spec.ts     # 配置页：卡片面板、校验、密码与同步开关、点「保存设置」才生效
│   └── theme.spec.ts         # 两个插件在深浅两种主题下的配色断言与截图（artifacts/theme-review/）
├── pages/                    # Page Object Model
│   ├── OcrPage.ts            # OCR主页面封装（含主页面的宿主替身）
│   ├── CaptureOverlayPage.ts # 截图/图片编辑覆盖层封装
│   └── TransferPage.ts       # 大古快传封装（宿主与 Node 侧能力的替身，含本机密码与同步副本）
├── fixtures/                 # 测试数据
│   ├── test-data.ts          # 通用测试数据
│   ├── servers.ts            # 两个插件各自的开发服务器地址
│   ├── fake-scp.cjs          # 扮演 scp 的脚本，用来验证参数与失败处理
│   └── fake-scp-with-child.cjs # 会再启动子进程的假 scp，用来验证超时时的清理
└── playwright.config.ts      # Playwright配置
```

## Page Object 模式说明

我们使用Page Object模式来封装页面操作，提高测试代码的可维护性：

### 优点：
1. **复用性**：相同的页面操作可以在多个测试用例中复用
2. **可维护性**：页面元素变更时，只需要修改对应的POM类
3. **可读性**：测试用例更简洁，业务逻辑清晰
4. **隔离性**：测试逻辑与页面实现细节隔离

### 示例用法：
```typescript
test('测试上传图片', async ({ page }) => {
  const ocrPage = new OcrPage(page)
  await ocrPage.goto()
  await ocrPage.uploadImage('test.png')
  await expect(ocrPage.preview).toBeVisible()
})
```

## 最佳实践

### 1. 选择器最佳实践
- 优先使用`data-testid`属性作为选择器（稳定，不受UI变更影响）
- 其次使用ID、类名等
- 避免使用文本内容作为选择器（易变，多语言场景不适用）
- 避免使用复杂的CSS选择器链（脆弱，易受页面结构变更影响）

### 2. 等待最佳实践
- 优先使用Playwright的自动等待机制，不要手动`setTimeout`
- 等待特定的状态变化：`waitFor({ state: 'visible' })`、`waitFor({ state: 'hidden' })`
- 等待网络请求完成：`waitForResponse()`
- 等待导航完成：`waitForNavigation()`

### 3. 断言最佳实践
- 每个测试用例应该有明确的断言
- 断言应该验证用户可见的行为，而不是内部实现
- 使用合适的断言方法，避免模糊的断言

### 4. 测试用例最佳实践
- 每个测试用例应该独立，不依赖其他测试用例的执行结果
- 测试用例应该短小精悍，每个用例只验证一个功能点
- 测试用例描述清晰，能够明确表达测试的目的
- 避免重复的测试逻辑，通过POM和fixture复用

### 5. 错误处理最佳实践
- 为失败的测试自动保存截图、视频和追踪信息
- 提供清晰的错误信息，便于定位问题
- 对不稳定的测试用例标记为flaky，单独处理

## 常见问题

### 1. 测试运行失败，提示找不到浏览器
确保系统已安装 Google Chrome；必要时通过
`DAGU_OCR_PLAYWRIGHT_EXECUTABLE_PATH` 指定 Chrome 可执行文件路径。

### 2. 剪贴板权限错误
Playwright配置中已经默认授予了剪贴板权限，如果还有问题，可以检查浏览器的权限设置。

### 3. 图片加载超时
确保本地服务器已经正确启动，并且测试图片路径正确。

### 4. 测试不稳定（Flaky）
- 增加等待条件，确保元素完全加载后再操作
- 避免依赖时间的断言
- 使用`test.fixme()`或者`test.skip()`标记不稳定的测试
- 运行测试时增加重试次数：`playwright test --retries=2`

### 5. CI环境运行失败
- 确保CI环境安装了所有必要的依赖
- 在 CI 中使用系统已安装的 Google Chrome
- 增加超时时间，CI环境通常比本地慢
- 确保服务器在测试运行前已经完全启动

## 测试覆盖范围

### 已覆盖功能：
✅ OCR主页面加载和基础操作
✅ 图片上传和预览
✅ 配置保存和读取
✅ 历史记录功能
✅ 页面跳转和参数传递
✅ 沉浸式截图：框选、手柄调整、缩放平移
✅ 截图预抓帧：并行抓帧、覆盖层取用即删、抓帧失败自行采集
✅ 形状、线条、画笔、荧光笔、马赛克、文字、橡皮擦标注
✅ 编辑图片复用同一覆盖层（图片模式）
✅ 撤销/重做功能
✅ 清空功能
✅ 复制、保存、固定到屏幕
✅ 「分享」按钮：交接文件、跳转参数、等待确认、未安装大古快传时保留编辑界面
✅ 大古快传：分享列表、粘贴本地路径上传、下载（带路径直接选服务器、两步流程、搜索框里输入与粘贴）、配置页（点「保存设置」才生效、登录密码、同步密钥开关）
✅ 大古快传：SSH 密码登录的上传与下载、密码错误的提示（scp 本身由替身代替，真实链路见 verify-ssh-transfer.mjs）
✅ 深浅色：两个插件的主页面、配置面板、截图工具条、目标列表在深色和浅色下的配色
✅ HDR 显示器（宿主替身）：不抓桌面帧、改用系统截图框选后回到标注界面并可 OCR、取消时收起编辑窗口、普通显示器与 macOS 不受影响
✅ 跨插件链路：截图 → 跳转 → 上传 → 剪贴板
✅ 图片复制按钮、原文/译文复制入口（1:1 分栏、预览框缩放拖动）
✅ 识别/翻译结果页复制结果后继续操作（预览折叠、编辑入口并入图片标题行，历史/配置并入操作行）
✅ 操作栏横跨图片与结果两栏并贴在容器底部、图片容器与 OCR 输入框高度一致、翻译进行中状态栏不显示“正在翻译”
✅ 所有快捷键操作
✅ 错误处理和提示
✅ 完整流程集成测试
✅ 系统 Chrome 兼容性测试

### 待扩展功能：
🔲 大古快传在真实 ZTools 客户端里的走查（宿主行为无法在浏览器里模拟，清单见 docs/requirements-transfer.md）
🔲 实际OCR识别功能测试（需要配置真实密钥）
🔲 插件环境API测试（ZTools/uTools）
🔲 移动端触摸操作测试
🔲 国际化多语言测试
🔲 性能和压测
🔲 无障碍功能测试
