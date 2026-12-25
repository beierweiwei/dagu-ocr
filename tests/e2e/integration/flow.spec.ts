import { test, expect, Page } from '@playwright/test'
import { OcrPage } from '../../pages/OcrPage'
import { CaptureOverlayPage } from '../../pages/CaptureOverlayPage'
import { TEST_IMAGE_1x1 } from '../../fixtures/test-data'

async function installMockZTools(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('dagu-ocr.preferences', JSON.stringify({
      ocrProviderId: 'ztools:mock-ocr',
      translationProviderId: 'ztools:mock-translation',
      sourceLang: 'auto',
      targetLang: 'zh-CN',
      syncSecrets: false
    }))
    ;(window as any).ztools = {
      providers: {
        getProviders: async (type: string) => [{ id: `mock-${type}`, label: `测试 ${type}` }],
        invokeProvider: async (type: string, input: { text?: string }) => (
          type === 'ocr' ? 'Mock OCR Result' : `Mock Translation: ${input.text || ''}`
        )
      },
      copyText: () => true
    }
  })
}

test.describe('完整流程集成测试', () => {
  const testImageBuffer = Buffer.from(TEST_IMAGE_1x1, 'base64')

  test.beforeEach(async ({ page }) => {
    await installMockZTools(page)
  })

  test('OCR识别 -> 编辑图片 -> 交给 OCR 的完整流程', async ({ page }) => {
    const ocrPage = new OcrPage(page)
    await ocrPage.goto()
    await ocrPage.configureMockProviders()

    await ocrPage.uploadImage({
      name: 'test.png',
      mimeType: 'image/png',
      buffer: testImageBuffer
    })
    await expect(ocrPage.preview).toBeVisible()
    await ocrPage.closeConfig()

    // 编辑图片与截图共用同一覆盖层：没有子窗口能力时在同一窗口打开图片编辑模式
    await ocrPage.editImage()
    await page.waitForURL(/overlay\.html.*mode=image/)

    const editor = new CaptureOverlayPage(page)
    await editor.waitForReady()
    expect((await editor.state()).mode).toBe('image')

    // 在图片上画标注：矩形 + 文字
    await editor.tool('shape').click()
    await editor.drag({ x: 12, y: 12 }, { x: 44, y: 44 })
    await editor.tool('text').click()
    await page.mouse.click(60, 60)
    await page.keyboard.type('标注文字')
    await page.keyboard.press('Enter')

    await expect.poll(async () => editor.annotationCount()).toBe(2)

    // 交给 OCR 节点：没有宿主窗口时退回同窗口跳转
    await Promise.all([
      page.waitForURL(/index\.html.*editorAction=ocr/),
      page.locator('#capture-ocr').click()
    ])
    await expect(page.locator('#resultText')).toHaveValue('Mock OCR Result')
  })

  test('图片编辑器可以把当前图片交给翻译节点', async ({ page }) => {
    const ocrPage = new OcrPage(page)
    await ocrPage.goto()
    await ocrPage.configureMockProviders()

    const editor = new CaptureOverlayPage(page)
    await editor.gotoImageEditor(TEST_IMAGE_1x1)
    await expect(page.locator('#capture-ocr')).toBeVisible()
    await expect(page.locator('#capture-translate')).toBeVisible()

    await page.locator('#capture-translate').click()
    await page.waitForURL(/index\.html.*editorAction=translate/)
    await expect(page.locator('#resultText')).toHaveValue('Mock OCR Result')
    await expect(page.locator('#translateResult')).toHaveValue('Mock Translation: Mock OCR Result')
  })

  test('配置保存后进入图片编辑器，配置不丢失', async ({ page }) => {
    const ocrPage = new OcrPage(page)
    await ocrPage.goto()

    await ocrPage.openConfig()
    await ocrPage.ocrProviderSelect.selectOption('ztools:mock-ocr')
    await ocrPage.translationProviderSelect.selectOption('ztools:mock-translation')
    const testAk = 'test-integration-ak-123'
    const testSk = 'test-integration-sk-456'
    await ocrPage.saveConfig(testAk, testSk)

    await ocrPage.uploadImage({
      name: 'test.png',
      mimeType: 'image/png',
      buffer: testImageBuffer
    })

    await ocrPage.editImage()
    await page.waitForURL(/overlay\.html.*mode=image/)
    const editor = new CaptureOverlayPage(page)
    await editor.waitForReady()

    // 返回 OCR 页面，验证配置仍然存在
    await page.goBack()
    await ocrPage.openConfig()
    expect(await ocrPage.baiduAkInput.inputValue()).toBe(testAk)
    expect(await ocrPage.baiduSkInput.inputValue()).toBe(testSk)
  })
})

test.describe('截图窗口回退流程', () => {
  test('截图触发瞬间并行抓帧，并把预抓帧键交给覆盖层', async ({ page }) => {
    const captureImage = `data:image/png;base64,${TEST_IMAGE_1x1}`

    await page.addInitScript((imageUrl) => {
      const calls: string[] = []
      ;(window as any).__flowCalls = calls
      ;(window as any).__overlayWindowUrl = null
      localStorage.setItem('dagu-ocr.preferences', JSON.stringify({
        ocrProviderId: 'ztools:mock-ocr',
        translationProviderId: 'ztools:mock-translation',
        sourceLang: 'auto',
        targetLang: 'zh-CN',
        syncSecrets: false
      }))

      window.ztools = {
        providers: {
          getProviders: async (type) => [{ id: `mock-${type}`, label: `测试 ${type}` }],
          invokeProvider: async (type, input) => (
            type === 'ocr' ? 'Mock OCR Result' : `Mock Translation: ${input.text || ''}`
          )
        },
        copyText: () => true,
        hideMainWindow: () => {},
        showMainWindow: () => {},
        getCursorScreenPoint: () => ({ x: 640, y: 360 }),
        screenToDipPoint: (point) => point,
        getDisplayNearestPoint: () => ({
          id: 1,
          bounds: { x: 0, y: 0, width: 1280, height: 720 },
          scaleFactor: 1
        }),
        desktopCaptureSources: async () => {
          calls.push('desktopCaptureSources')
          return [{
            id: 'screen:0:0',
            display_id: 1,
            thumbnail: {
              getSize: () => ({ width: 1280, height: 720 }),
              toDataURL: () => imageUrl
            }
          }]
        },
        createBrowserWindow: (url: string) => {
          calls.push('createBrowserWindow')
          ;(window as any).__overlayWindowUrl = url
          return {
            close: () => {},
            show: () => {},
            focus: () => {},
            isVisible: () => true,
            setBounds: () => {},
            moveTop: () => {}
          }
        }
      }
    }, captureImage)

    await page.goto('/index.html')
    await page.waitForLoadState('networkidle')
    await page.evaluate(() => window.app.onPluginEnter({ code: 'screenshot' }))

    // 抓帧与窗口创建并行：覆盖层窗口不等抓帧结果就创建
    await expect.poll(() => page.evaluate(() => (window as any).__flowCalls)).toEqual([
      'createBrowserWindow',
      'desktopCaptureSources'
    ])

    const overlayUrl = await page.evaluate(() => (window as any).__overlayWindowUrl)
    expect(overlayUrl).toContain('overlay.html')
    expect(overlayUrl).toContain('mode=screen')
    const primeKey = decodeURIComponent(String(overlayUrl).match(/primeKey=([^&]+)/)?.[1] || '')
    expect(primeKey).toMatch(/^dagu-ocr-capture-/)

    // 抓帧在覆盖层加载期间完成，画面已写入预抓帧键
    await expect.poll(() => page.evaluate(
      (key) => localStorage.getItem(key),
      primeKey
    )).toContain('data:image/png')
  })

  test('多显示器截图铺满整个虚拟桌面并拼合所有屏幕', async ({ page }) => {
    const captureImage = `data:image/png;base64,${TEST_IMAGE_1x1}`
    const displays = [
      { id: 1, bounds: { x: 0, y: 0, width: 1280, height: 720 }, scaleFactor: 1 },
      { id: 2, bounds: { x: 1280, y: 0, width: 1280, height: 720 }, scaleFactor: 1 }
    ]

    await page.addInitScript(({ imageUrl, displays }) => {
      const testWindow = window as unknown as {
        __multiScreen: { captures: number; options: Record<string, unknown> | null; url: string | null }
      }
      testWindow.__multiScreen = { captures: 0, options: null, url: null }
      localStorage.setItem('dagu-ocr.preferences', JSON.stringify({
        ocrProviderId: 'ztools:mock-ocr',
        translationProviderId: 'ztools:mock-translation',
        sourceLang: 'auto',
        targetLang: 'zh-CN',
        syncSecrets: false
      }))
      window.ztools = {
        providers: {
          getProviders: async (type) => [{ id: `mock-${type}`, label: `测试 ${type}` }],
          invokeProvider: async () => 'Mock OCR Result'
        },
        copyText: () => true,
        hideMainWindow: () => {},
        showMainWindow: () => {},
        getCursorScreenPoint: () => ({ x: 640, y: 360 }),
        screenToDipPoint: (point) => point,
        getAllDisplays: () => displays,
        getDisplayNearestPoint: () => displays[0],
        desktopCaptureSources: async () => {
          testWindow.__multiScreen.captures += 1
          return displays.map((display) => ({
            id: `screen:${display.id}:0`,
            display_id: String(display.id),
            thumbnail: {
              getSize: () => ({ width: display.bounds.width, height: display.bounds.height }),
              toDataURL: () => imageUrl
            }
          }))
        },
        createBrowserWindow: (url: string, options: Record<string, unknown>) => {
          testWindow.__multiScreen.url = url
          testWindow.__multiScreen.options = options
          return {
            close: () => {},
            show: () => {},
            focus: () => {},
            isVisible: () => true,
            setBounds: () => {},
            moveTop: () => {}
          }
        }
      }
    }, { imageUrl: captureImage, displays })

    await page.goto('/index.html')
    await page.waitForLoadState('networkidle')
    await page.evaluate(() => window.app.onPluginEnter({ code: 'screenshot' }))

    const state = await page.evaluate(() => {
      const testWindow = window as unknown as {
        __multiScreen: { captures: number; options: Record<string, unknown> | null; url: string | null }
      }
      return testWindow.__multiScreen
    })
    expect(state.options).toMatchObject({ x: 0, y: 0, width: 2560, height: 720 })
    expect(state.url).toContain('displayWidth=2560')
    expect(state.url).toContain('displayHeight=720')

    const primeKey = decodeURIComponent(String(state.url).match(/primeKey=([^&]+)/)?.[1] || '')
    await expect.poll(async () => {
      const raw = await page.evaluate((key) => localStorage.getItem(key), primeKey)
      return raw ? JSON.parse(raw).pixelSize : null
    }).toEqual({ width: 2560, height: 720 })
    const captures = await page.evaluate(() => {
      const testWindow = window as unknown as { __multiScreen: { captures: number } }
      return testWindow.__multiScreen.captures
    })
    expect(captures).toBe(1)
  })

  test('覆盖层采集失败后回退 ZTools 系统截图', async ({ page }) => {
    const captureImage = `data:image/png;base64,${TEST_IMAGE_1x1}`

    await page.addInitScript((imageUrl) => {
      const calls: string[] = []
      const urls: string[] = []
      ;(window as any).__captureFallbackCalls = calls
      ;(window as any).__captureWindowUrls = urls
      localStorage.setItem('dagu-ocr.preferences', JSON.stringify({
        ocrProviderId: 'ztools:mock-ocr',
        translationProviderId: 'ztools:mock-translation',
        sourceLang: 'auto',
        targetLang: 'zh-CN',
        syncSecrets: false
      }))
      window.ztools = {
        providers: {
          getProviders: async (type) => [{ id: `mock-${type}`, label: `测试 ${type}` }],
          invokeProvider: async (type, input) => (
            type === 'ocr' ? 'Mock OCR Result' : `Mock Translation: ${input.text || ''}`
          )
        },
        copyText: () => true,
        hideMainWindow: () => {},
        showMainWindow: () => {},
        getCursorScreenPoint: () => ({ x: 640, y: 360 }),
        screenToDipPoint: (point) => point,
        getDisplayNearestPoint: () => ({
          id: 1,
          bounds: { x: 0, y: 0, width: 1280, height: 720 },
          scaleFactor: 1
        }),
        desktopCaptureSources: async () => {
          calls.push('desktopCaptureSources')
          return [{
            id: 'screen:0:0',
            display_id: 1,
            thumbnail: {
              getSize: () => ({ width: 1, height: 1 }),
              toDataURL: () => imageUrl
            }
          }]
        },
        screenCapture: (callback) => {
          calls.push('screenCapture')
          callback(imageUrl)
        },
        createBrowserWindow: (url) => {
          calls.push('createBrowserWindow')
          urls.push(url)
          return {
            close: () => {},
            show: () => {},
            focus: () => {},
            isVisible: () => true,
            setBounds: () => {},
            moveTop: () => {}
          }
        }
      }
    }, captureImage)

    await page.goto('/index.html')
    await page.waitForLoadState('networkidle')
    await page.evaluate(() => window.app.onPluginEnter({ code: 'screenshot' }))
    await expect.poll(() => page.evaluate(() => (window as any).__captureFallbackCalls)).toContain('desktopCaptureSources')

    await page.evaluate(() => window.postMessage({
      type: 'daguOcrEditorMessage',
      payload: { event: 'captureFailed', message: 'HDR 环境截图输出全白，已回退系统截图' }
    }, '*'))

    await expect.poll(() => page.evaluate(() => (window as any).__captureFallbackCalls)).toContain('screenCapture')
    const urls = await page.evaluate(() => (window as any).__captureWindowUrls as string[])
    expect(urls[0]).toContain('mode=screen')
    expect(urls.at(-1)).toContain('mode=image')
    const imageKey = decodeURIComponent(urls.at(-1)?.match(/imageKey=([^&]+)/)?.[1] || '')
    await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), imageKey)).toBe(captureImage)
  })

  test('子窗口创建失败时回退到同一窗口且操作可点击', async ({ page }) => {
    const captureImage = `data:image/png;base64,${TEST_IMAGE_1x1}`
    const createWindowKey = '__daguOcrCreateBrowserWindowCalls'
    const showMainWindowKey = '__daguOcrShowMainWindowCalls'

    await page.context().addInitScript(({ captureImage, showMainWindowKey, createWindowKey }) => {
      if (localStorage.getItem(showMainWindowKey) === null) localStorage.setItem(showMainWindowKey, '0')
      if (localStorage.getItem(createWindowKey) === null) localStorage.setItem(createWindowKey, '0')
      localStorage.setItem('dagu-ocr.preferences', JSON.stringify({
        ocrProviderId: 'ztools:mock-ocr',
        translationProviderId: 'ztools:mock-translation',
        sourceLang: 'auto',
        targetLang: 'zh-CN',
        syncSecrets: false
      }))

      window.ztools = {
        providers: {
          getProviders: async (type) => [{ id: `mock-${type}`, label: `测试 ${type}` }],
          invokeProvider: async (type, input) => (
            type === 'ocr' ? 'Mock OCR Result' : `Mock Translation: ${input.text || ''}`
          )
        },
        copyText: () => true,
        hideMainWindow: () => {},
        showMainWindow: () => {
          const count = Number(localStorage.getItem(showMainWindowKey) || '0') + 1
          localStorage.setItem(showMainWindowKey, String(count))
        },
        screenCapture: (callback) => callback(captureImage),
        createBrowserWindow: () => {
          const count = Number(localStorage.getItem(createWindowKey) || '0') + 1
          localStorage.setItem(createWindowKey, String(count))
          throw new Error('不应创建截图编辑子窗口')
        }
      }
    }, { captureImage, showMainWindowKey, createWindowKey })

    await page.goto('/index.html')
    await page.waitForLoadState('networkidle')

    // 覆盖层窗口创建失败 → 回退系统截图 → 编辑窗口创建失败 → 同一窗口打开图片编辑模式
    await Promise.all([
      page.waitForURL(/overlay\.html.*mode=image/),
      page.evaluate(() => window.app.onPluginEnter({ code: 'screenshot' }))
    ])
    const editor = new CaptureOverlayPage(page)
    await editor.waitForReady()
    await expect(page.locator('#capture-ocr')).toBeVisible()
    expect(await page.evaluate(() => window.opener === null)).toBe(true)
    // 覆盖层窗口与编辑窗口各尝试创建一次，都被拒绝后回退到同窗口编辑
    expect(await page.evaluate((key) => localStorage.getItem(key), createWindowKey)).toBe('2')

    await Promise.all([
      page.waitForURL(/index\.html.*editorAction=ocr/),
      page.locator('#capture-ocr').click()
    ])
    await expect(page.locator('#resultText')).toHaveValue('Mock OCR Result')
    await page.locator('#confirmBtn').click()
    await expect(page.locator('#status')).toHaveText('已复制到剪贴板')

    expect(await page.evaluate((key) => localStorage.getItem(key), showMainWindowKey)).toBe('1')
  })
})

test.describe('HDR 显示器的截图流程', () => {
  // 与宿主返回的显示器对象字段一致：Windows 开启 HDR 时 Chromium 报 10 位色深、scRGB 色彩空间。
  const DISPLAY_BASE = {
    id: 1,
    bounds: { x: 0, y: 0, width: 1280, height: 720 },
    scaleFactor: 1
  }
  const HDR_DISPLAY = {
    ...DISPLAY_BASE,
    colorDepth: 30,
    depthPerComponent: 10,
    colorSpace: '{primaries:BT2020, transfer:scRGB linear (80 nit white), matrix:RGB, range:FULL}'
  }
  const SDR_DISPLAY = {
    ...DISPLAY_BASE,
    colorDepth: 24,
    depthPerComponent: 8,
    colorSpace: '{primaries:BT709, transfer:SRGB, matrix:RGB, range:FULL}'
  }

  async function installCaptureHost(
    page: Page,
    { platform, display, cancelNativeCapture = false }: {
      platform: string
      display: Record<string, unknown>
      cancelNativeCapture?: boolean
    }
  ) {
    // 平台标识决定 HDR 判定是否生效：显式固定，不依赖运行测试的操作系统。
    await page.addInitScript(({ platform, display, cancelNativeCapture }) => {
      // ZTools 自带截图返回的图片：640×480，白底黑字。
      const image = document.createElement('canvas')
      image.width = 640
      image.height = 480
      const imageContext = image.getContext('2d') as CanvasRenderingContext2D
      imageContext.fillStyle = '#ffffff'
      imageContext.fillRect(0, 0, image.width, image.height)
      imageContext.fillStyle = '#000000'
      imageContext.font = '48px sans-serif'
      imageContext.fillText('TEST', 40, 90)
      const imageUrl = image.toDataURL('image/png')
      const calls: string[] = []
      const windowUrls: string[] = []
      const messages: any[] = []
      ;(window as any).__hdrFlow = { calls, windowUrls, messages, imageUrl }
      // 宿主收起插件时派发 PluginOut（真实环境里 Esc 常被宿主主进程截获「返回搜索页面」）。
      ;(window as any).__hdrFlow.pluginOut = () => { pluginOutCallbacks.forEach((cb) => cb()) }
      const pluginOutCallbacks: Array<() => void> = []
      Object.defineProperty(navigator, 'userAgentData', { value: { platform }, configurable: true })
      localStorage.setItem('dagu-ocr.preferences', JSON.stringify({
        ocrProviderId: 'ztools:mock-ocr',
        translationProviderId: 'ztools:mock-translation',
        sourceLang: 'auto',
        targetLang: 'zh-CN',
        syncSecrets: false
      }))
      window.ztools = {
        providers: {
          getProviders: async (type: string) => [{ id: `mock-${type}`, label: `测试 ${type}` }],
          invokeProvider: async (type: string, input: { text?: string }) => (
            type === 'ocr' ? 'Mock OCR Result' : `Mock Translation: ${input.text || ''}`
          )
        },
        copyText: () => true,
        hideMainWindow: () => {},
        showMainWindow: () => { calls.push('showMainWindow') },
        onPluginOut: (callback: () => void) => { pluginOutCallbacks.push(callback) },
        getCursorScreenPoint: () => ({ x: 640, y: 360 }),
        screenToDipPoint: (point: any) => point,
        getDisplayNearestPoint: () => display,
        desktopCaptureSources: async () => {
          calls.push('desktopCaptureSources')
          return [{
            id: 'screen:0:0',
            display_id: display.id,
            thumbnail: {
              getSize: () => ({ width: 1280, height: 720 }),
              toDataURL: () => imageUrl
            }
          }]
        },
        // ZTools 自带截图：底层是 GDI，HDR 下由系统映射成 SDR。取消时回调空字符串。
        screenCapture: (callback: (imageUrl: string) => void) => {
          calls.push('screenCapture')
          callback(cancelNativeCapture ? '' : imageUrl)
        },
        createBrowserWindow: (url: string) => {
          calls.push('createBrowserWindow')
          windowUrls.push(url)
          return {
            close: () => { calls.push('close') },
            show: () => {},
            focus: () => {},
            isVisible: () => true,
            setBounds: () => {},
            moveTop: () => {}
          }
        },
        sendToParent: (_channel: string, payload: any) => { messages.push(payload) }
      }
    }, { platform, display, cancelNativeCapture })
  }

  async function enterScreenshot(page: Page) {
    await page.goto('/index.html')
    await page.waitForLoadState('networkidle')
    await page.evaluate(() => window.app.onPluginEnter({ code: 'screenshot' }))
  }

  const flow = (page: Page) => page.evaluate(() => (window as any).__hdrFlow)

  test('HDR 显示器不抓桌面帧，用系统截图框选后回到标注界面并可以 OCR', async ({ page }) => {
    await installCaptureHost(page, { platform: 'Windows', display: HDR_DISPLAY })

    await enterScreenshot(page)

    // 不经过桌面捕获源（HDR 下会发白）：只建了等待图片的编辑窗口，并唤起 ZTools 自带截图
    await expect.poll(async () => (await flow(page)).calls).toEqual(['createBrowserWindow', 'screenCapture'])
    const windowUrls: string[] = (await flow(page)).windowUrls
    expect(windowUrls).toHaveLength(1)
    expect(windowUrls[0]).toContain('mode=image')
    expect(windowUrls[0]).toContain('waitForImage=1')
    expect(windowUrls[0]).not.toContain('mode=screen')
    const imageKey = decodeURIComponent(windowUrls[0].match(/imageKey=([^&]+)/)?.[1] || '')
    expect(imageKey).toMatch(/^dagu-ocr-editor-/)

    // 自带截图返回的图片写进编辑窗口的交接键
    const imageUrl: string = (await flow(page)).imageUrl
    await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), imageKey)).toBe(imageUrl)

    // 编辑窗口按图片原始像素（640×480）显示这张图，可标注、可交给 OCR
    await page.goto(windowUrls[0])
    const editor = new CaptureOverlayPage(page)
    await editor.waitForReady()
    expect(await editor.state()).toMatchObject({ mode: 'image', ready: true, finished: false })
    await expect.poll(async () => (await flow(page)).messages.find((message: any) => message.event === 'ready')?.pixelSize)
      .toEqual({ width: 640, height: 480 })

    await editor.tool('shape').click()
    await editor.drag({ x: 300, y: 200 }, { x: 500, y: 400 })
    await expect.poll(() => editor.annotationCount()).toBe(1)

    // 标注后点「OCR」：编辑窗口把图片交给主窗口。真实环境里宿主把它转成主窗口消息，这里原样投递。
    await page.locator('#capture-ocr').click()
    const resultMessage = async () => (await flow(page)).messages.find((message: any) => message.event === 'result')
    await expect.poll(async () => Boolean(await resultMessage())).toBe(true)
    const result = await resultMessage()
    expect(result.action).toBe('ocr')
    expect(result.imageUrl).toMatch(/^data:image\/png;base64,/)

    await page.goto('/index.html')
    await page.waitForLoadState('networkidle')
    await page.evaluate((payload) => window.postMessage({ type: 'daguOcrEditorMessage', payload }, '*'), result)
    await expect(page.locator('#resultText')).toHaveValue('Mock OCR Result')
    expect((await flow(page)).calls).toContain('showMainWindow')
  })

  test('系统截图被取消时收起编辑窗口并回到主界面，不残留桌面采集', async ({ page }) => {
    await installCaptureHost(page, { platform: 'Windows', display: HDR_DISPLAY, cancelNativeCapture: true })

    await enterScreenshot(page)

    await expect.poll(async () => (await flow(page)).calls)
      .toEqual(['createBrowserWindow', 'screenCapture', 'close', 'showMainWindow'])
    await expect(page.locator('#status')).toHaveText('已取消截图')
    // 取消之后也没有去抓桌面帧
    await page.waitForTimeout(300)
    expect((await flow(page)).calls).toEqual(['createBrowserWindow', 'screenCapture', 'close', 'showMainWindow'])
  })

  test('Windows 上的普通显示器照常用覆盖层抓桌面帧', async ({ page }) => {
    await installCaptureHost(page, { platform: 'Windows', display: SDR_DISPLAY })

    await enterScreenshot(page)

    await expect.poll(async () => (await flow(page)).calls).toEqual(['createBrowserWindow', 'desktopCaptureSources'])
    const windowUrls: string[] = (await flow(page)).windowUrls
    expect(windowUrls[0]).toContain('mode=screen')
    expect(windowUrls[0]).not.toContain('mode=image')
  })

  test('非 Windows 平台即使报 10 位色深也照常用覆盖层', async ({ page }) => {
    await installCaptureHost(page, { platform: 'macOS', display: HDR_DISPLAY })

    await enterScreenshot(page)

    await expect.poll(async () => (await flow(page)).calls).toEqual(['createBrowserWindow', 'desktopCaptureSources'])
    const windowUrls: string[] = (await flow(page)).windowUrls
    expect(windowUrls[0]).toContain('mode=screen')
  })

  // 真实宿主里截图期间按 Esc，宿主主进程会截获它「返回搜索页面」并派发 PluginOut，
  // 键盘事件到不了覆盖层——覆盖层必须跟着插件一起退，否则全屏冻结画面悬在屏幕上。
  test('宿主收起插件时覆盖层跟随关闭，分享待确认时不强关', async ({ page }) => {
    await installCaptureHost(page, { platform: 'Windows', display: SDR_DISPLAY })

    await enterScreenshot(page)

    // 冻结画面覆盖层已创建，触发宿主的 PluginOut（模拟 Esc 被宿主截获）
    await expect.poll(async () => (await flow(page)).calls).toContain('createBrowserWindow')
    await page.evaluate(() => (window as any).__hdrFlow.pluginOut())
    await expect.poll(async () => (await flow(page)).calls).toContain('close')

    // 分享场景：有待确认的交接时，onPluginOut 只写确认标记，不强制关覆盖层（它自己会收尾）
    const closeCountBefore = ((await flow(page)).calls as string[]).filter((call) => call === 'close').length
    await page.evaluate(() => localStorage.setItem('dagu-ocr-share-pending', 'nonce-e2e'))
    await page.evaluate(() => (window as any).__hdrFlow.pluginOut())
    await expect.poll(() => page.evaluate(() => localStorage.getItem('dagu-ocr-share-ack'))).toBe('nonce-e2e')
    const calls: string[] = (await flow(page)).calls
    expect(calls.filter((call) => call === 'close')).toHaveLength(closeCountBefore)
  })
})
