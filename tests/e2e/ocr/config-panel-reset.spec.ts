import { test, expect, Page } from '@playwright/test'

// 走查现场(2026-12-08 15:48 / 16:05):配置面板开着时按 F1 进截图流程,
// 流程结束/主窗口再唤出时看到的是残留的配置面板。根因:setInputMode 不重置
// showConfig;dev 副本分区配置为空时首次使用自动弹面板加重了残留。
// 修复:指令进入(setInputMode)统一关闭配置面板。这里按主人真实序列复现。

async function installHost(page: Page, { firstUse }: { firstUse?: boolean } = {}) {
  await page.addInitScript(({ firstUse }) => {
    if (!firstUse) {
      localStorage.setItem('dagu-ocr.preferences', JSON.stringify({
        ocrProviderId: 'ztools:mock-ocr',
        translationProviderId: 'ztools:mock-translation',
        sourceLang: 'auto',
        targetLang: 'zh-CN',
        syncSecrets: false
      }))
    }
    ;(window as any).__pluginOutCallbacks = []
    ;(window as any).ztools = {
      getThemeInfo: () => ({ isDark: false, primaryColor: 'green', customColor: '#db2777' }),
      onThemeChange: () => {},
      onPluginOut: (callback: () => void) => { (window as any).__pluginOutCallbacks.push(callback) },
      providers: {
        getProviders: async () => [{ id: 'mock-ocr', label: '测试 OCR 节点' }],
        invokeProvider: async (type: string) => (type === 'ocr' ? 'Mock OCR Result' : 'Mock Translation')
      },
      copyText: () => true
    }
  }, { firstUse: Boolean(firstUse) })
  await page.goto('/index.html')
  await expect(page.locator('#dropArea')).toBeVisible()
}

test.describe('配置面板不跨流程残留', () => {
  test('配置面板开着时按 F1 进入截图,面板被关闭', async ({ page }) => {
    await installHost(page)

    // 主人手动打开过配置面板(或 dev 副本首次使用自动弹出)
    await page.evaluate(() => (window as any).app.showConfigPanel())
    await expect(page.locator('#configPanel')).toBeVisible()

    // F1:截图指令进入
    await page.evaluate(() => (window as any).app.onPluginEnter({ code: 'screenshot' }))

    await expect(page.locator('#configPanel')).toHaveCount(0)
    expect(await page.evaluate(() => (window as any).app.state.showConfig)).toBe(false)
  })

  test('首次使用(无配置)页面加载自动弹面板,进入截图后同样被关闭', async ({ page }) => {
    await installHost(page, { firstUse: true })

    // 首次使用:initialize 自动弹配置面板(既有产品行为,保持)
    await expect(page.locator('#configPanel')).toBeVisible()

    await page.evaluate(() => (window as any).app.onPluginEnter({ code: 'screenshot' }))

    await expect(page.locator('#configPanel')).toHaveCount(0)
  })

  test('配置(setup)指令仍会打开面板,不受修复影响', async ({ page }) => {
    await installHost(page)

    await page.evaluate(() => (window as any).app.onPluginEnter({ code: 'setup' }))

    await expect(page.locator('#configPanel')).toBeVisible()
  })

  test('面板开着 → 插件退出(PluginOut,宿主收起视图)→ 面板被重置,再唤出是主页面', async ({ page }) => {
    await installHost(page)

    // 主人路径:面板开着(首次使用自动弹/手动开),没有新的 enter,直接离开(Esc 回搜索页/切走)
    await page.evaluate(() => (window as any).app.showConfigPanel())
    await expect(page.locator('#configPanel')).toBeVisible()

    // 宿主收起插件视图 → onPluginOut 触发(与 Esc 回搜索页/切换插件同一事件)
    await page.evaluate(() => ((window as any).__pluginOutCallbacks).forEach((callback: () => void) => callback()))
    await expect(page.locator('#configPanel')).toHaveCount(0)
    expect(await page.evaluate(() => (window as any).app.state.showConfig)).toBe(false)

    // 再次唤出主窗口(模拟 Alt+空格 的 showWindow):页面状态就是干净的主页面
    expect(await page.evaluate(() => (window as any).app.state.mode)).toBe('ocr')
  })

  test('页面状态记录仪落盘:面板开合与关键事件可查', async ({ page }) => {
    await installHost(page)
    await page.addInitScript(() => {})
    // stub 环境没有 preload 的 writer,直接断言记录仪实例在页面里工作
    const recorded = await page.evaluate(() => {
      const app = (window as any).app
      app.showConfigPanel('firstUse')
      app.setInputMode('edit')
      return { panelOpen: app.state.showConfig, recorder: Boolean(app.recorder) }
    })
    expect(recorded.recorder).toBe(true)
    expect(recorded.panelOpen).toBe(false)
    const events = await page.evaluate(() => (window as any).app.recorder.state().events.map((entry: { event: string }) => entry.event))
    expect(events).toContain('panelOpen')
    expect(events).toContain('mode')
    expect(events).toContain('panelClose')
  })
})
