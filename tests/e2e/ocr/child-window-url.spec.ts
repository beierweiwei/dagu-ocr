import { test, expect, Page } from '@playwright/test'

// 背景:开发模式(5173)走查时,主页面由 vite(http://)服务,相对解析出的子窗口地址
// 被宿主 createBrowserWindow 拒绝(只收 file://),截图覆盖层/编辑器/贴图窗口全部创建
// 失败,页面退化进主窗口(图片被压进主窗口尺寸)。修复:开发模式改用 preload 暴露的
// 插件安装目录基址。这里在真实 dev 页面上验证创建子窗口时传出的地址。

const DIST_BASE = 'file:///D:/project/dagu-ocr/plugin/dist/'

async function installHost(page: Page, { pluginDirUrl }: { pluginDirUrl?: string } = {}) {
  await page.addInitScript(({ pluginDirUrl }) => {
    localStorage.setItem('dagu-ocr.preferences', JSON.stringify({
      ocrProviderId: 'ztools:mock-ocr',
      translationProviderId: 'ztools:mock-translation',
      sourceLang: 'auto',
      targetLang: 'zh-CN',
      syncSecrets: false
    }))
    if (pluginDirUrl) (window as any).__daguOcrPluginDirUrl = pluginDirUrl
    ;(window as any).__childWindowUrls = []
    ;(window as any).__outPluginCalls = 0
    ;(window as any).ztools = {
      getThemeInfo: () => ({ isDark: false, primaryColor: 'green', customColor: '#db2777' }),
      onThemeChange: () => {},
      outPlugin: () => { (window as any).__outPluginCalls += 1; return true },
      hideMainWindow: () => {},
      showMainWindow: () => {},
      createBrowserWindow: (url: string, _options: Record<string, unknown>) => {
        ;(window as any).__childWindowUrls.push(url)
        return {
          setBounds: () => {}, show: () => {}, focus: () => {}, close: () => {},
          moveTop: () => {}, isVisible: () => true, isMinimized: () => false, on: () => {}
        }
      }
    }
  }, { pluginDirUrl })
  await page.goto('/index.html')
  await expect(page.locator('#dropArea')).toBeVisible()
}

test.describe('开发模式下的子窗口地址', () => {
  test('编辑器窗口地址使用插件安装目录的 file:// 基址', async ({ page }) => {
    await installHost(page, { pluginDirUrl: DIST_BASE })

    await page.evaluate(() => (window as any).app.openEditor('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8uJxwAAAABJRU5ErkJggg=='))

    await expect.poll(() => page.evaluate(() => (window as any).__childWindowUrls)).toHaveLength(1)
    const url = new URL((await page.evaluate(() => (window as any).__childWindowUrls))[0])
    expect(url.protocol).toBe('file:')
    expect(url.pathname.endsWith('/overlay.html')).toBe(true)
    expect(url.searchParams.get('mode')).toBe('image')
  })

  test('贴图窗口地址同样使用 file:// 基址', async ({ page }) => {
    await installHost(page, { pluginDirUrl: DIST_BASE })

    const imageDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8uJxwAAAABJRU5ErkJggg=='
    await page.evaluate((imageUrl) => {
      window.postMessage({
        type: 'daguOcrEditorMessage',
        payload: { event: 'pinResult', imageUrl, pinId: 'pin-e2e', bounds: { x: 10, y: 10, width: 80, height: 40 } }
      }, '*')
    }, imageDataUrl)

    await expect.poll(() => page.evaluate(() => (window as any).__childWindowUrls)).toHaveLength(1)
    const url = new URL((await page.evaluate(() => (window as any).__childWindowUrls))[0])
    expect(url.protocol).toBe('file:')
    expect(url.pathname.endsWith('/pin.html')).toBe(true)
    // pinId 由主窗口重新生成,只断言存在
    expect(url.searchParams.get('pinId')).toMatch(/^pin-/)
    expect(url.searchParams.get('pinKey')).toMatch(/^dagu-ocr-pin-/)
  })

  test('preload 未暴露基址时保持旧行为(相对页面地址,便于诊断)', async ({ page }) => {
    await installHost(page)

    await page.evaluate(() => (window as any).app.openEditor('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8uJxwAAAABJRU5ErkJggg=='))

    await expect.poll(() => page.evaluate(() => (window as any).__childWindowUrls)).toHaveLength(1)
    const url = new URL((await page.evaluate(() => (window as any).__childWindowUrls))[0])
    expect(url.protocol).toBe('http:')
    expect(url.pathname.endsWith('/overlay.html')).toBe(true)
  })
})

test.describe('编辑器开着时主窗口失焦不触发任何退出(v1.3.0 行为锁定)', () => {
  test('编辑器窗口在场,失焦 5 秒后 outPlugin 不被调用、窗口不被关闭', async ({ page }) => {
    await installHost(page, { pluginDirUrl: DIST_BASE })

    await page.evaluate(() => (window as any).app.openEditor('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8uJxwAAAABJRU5ErkJggg=='))
    await expect.poll(() => page.evaluate(() => (window as any).__childWindowUrls)).toHaveLength(1)

    // 模拟用户切走:主窗口失焦;编辑器窗口仍在场上
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await page.waitForTimeout(5500)

    expect(await page.evaluate(() => (window as any).__outPluginCalls)).toBe(0)
    // 编辑器窗口地址只出现一次:没有被关闭重建
    expect(await page.evaluate(() => (window as any).__childWindowUrls)).toHaveLength(1)
  })
})
