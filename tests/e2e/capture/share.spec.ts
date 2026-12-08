import { expect, test } from '@playwright/test'
import { CaptureOverlayPage, installZtoolsStub } from '../../pages/CaptureOverlayPage'

const PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8uJxwAAAABJRU5ErkJggg=='
const LABEL = ['大古快传', '接收分享']
const SHARE_NAME = '截图-20261124-090507-abc123.png'
const SHARE_TOKEN = `dagu-transfer-share:${encodeURIComponent(SHARE_NAME)}`
// 覆盖层等待确认的超时时间是 3 秒，断言要等得更久
const AFTER_TIMEOUT = { timeout: 9000 }

test.describe('截图覆盖层的分享', () => {
  let overlay: CaptureOverlayPage

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(installZtoolsStub())
    overlay = new CaptureOverlayPage(page)
  })

  const select = async () => {
    await overlay.goto()
    await overlay.selectRegion({ x: 140, y: 140 }, { x: 560, y: 420 })
  }

  test('工具条上有「分享」按钮，点击后写入交接文件并跳转到大古快传', async ({ page }) => {
    await select()
    await expect(overlay.shareButton).toBeVisible()
    await expect(overlay.shareButton).toHaveAttribute('title', '分享到大古快传')
    // 分享紧挨着翻译按钮
    const translateBox = await overlay.translateButton.boundingBox()
    const shareBox = await overlay.shareButton.boundingBox()
    expect(shareBox?.x).toBeGreaterThan(translateBox?.x ?? 0)

    await overlay.shareButton.click()
    await expect.poll(async () => (await overlay.state()).finished).toBe(true)

    const calls = await overlay.calls()
    expect(calls.find((call) => call.name === 'prepareShare')?.payload?.length).toBeGreaterThan(100)
    expect(calls.find((call) => call.name === 'redirect')?.payload).toEqual({ label: LABEL, payload: SHARE_TOKEN })
    // 交接成功后通知父窗口做本地清理，并关闭覆盖层；不走 closed，避免主窗口退出插件
    expect(await overlay.sentEvents('shared')).toHaveLength(1)
    expect(await overlay.sentEvents('closed')).toHaveLength(0)
    expect(calls.find((call) => call.name === 'discardShare')).toBeUndefined()
    // 交接用的临时键在确认后被清理
    expect(await page.evaluate(() => [localStorage.getItem('dagu-ocr-share-pending'), localStorage.getItem('dagu-ocr-share-ack')])).toEqual([null, null])
  })

  test('交接确认之前按钮不重复触发', async ({ page }) => {
    await page.addInitScript(() => {
      // 模拟宿主处理跳转较慢：过了 200 毫秒主窗口才送来确认
      ;(window as any).__stubTransferInstalled = false
      const original = (window as any).ztools.redirect
      ;(window as any).ztools.redirect = (label: unknown, payload: unknown) => {
        original(label, payload)
        setTimeout(() => {
          const pending = localStorage.getItem('dagu-ocr-share-pending')
          if (pending) localStorage.setItem('dagu-ocr-share-ack', pending)
        }, 200)
        return true
      }
    })
    await select()

    await overlay.action('share')
    await overlay.action('share')
    await expect(overlay.hint).toContainText('正在打开「大古快传」')
    await expect.poll(async () => (await overlay.state()).finished, AFTER_TIMEOUT).toBe(true)
    expect((await overlay.calls()).filter((call) => call.name === 'redirect')).toHaveLength(1)
    expect((await overlay.calls()).filter((call) => call.name === 'prepareShare')).toHaveLength(1)
  })

  test('主窗口没有送来确认、但大古快传留下了确认文件：同样算交接成功', async ({ page }) => {
    await page.addInitScript(() => {
      ;(window as any).__stubTransferInstalled = false
      ;(window as any).__stubShareAcked = true
    })
    await select()

    await overlay.shareButton.click()

    await expect.poll(async () => (await overlay.state()).finished, AFTER_TIMEOUT).toBe(true)
    expect(await overlay.sentEvents('shared')).toHaveLength(1)
    expect((await overlay.calls()).find((call) => call.name === 'discardShare')).toBeUndefined()
  })

  test('没有安装大古快传：跳转接口照样返回成功，但没有确认，截图界面保留并提示', async ({ page }) => {
    await page.addInitScript(() => { (window as any).__stubTransferInstalled = false })
    await select()

    await overlay.shareButton.click()
    await expect(overlay.hint).toContainText('正在打开「大古快传」')

    await expect(overlay.hint).toContainText('没有找到「大古快传」', AFTER_TIMEOUT)
    expect((await overlay.state()).finished).toBe(false)
    expect(await overlay.sentEvents('shared')).toHaveLength(0)
    expect((await overlay.calls()).find((call) => call.name === 'discardShare')?.payload).toEqual({ fileName: SHARE_NAME })
    await expect(overlay.toolbar).toBeVisible()
    // 留在截图界面后，复制、保存照常可用
    await overlay.copyButton.click()
    expect((await overlay.calls()).some((call) => call.name === 'copyImage')).toBe(true)
  })

  test('跳转时宿主出错：同样留在截图界面', async ({ page }) => {
    await page.addInitScript(() => { (window as any).__stubRedirectThrows = true })
    await select()

    await overlay.shareButton.click()

    await expect(overlay.hint).toContainText('没有找到「大古快传」')
    expect((await overlay.state()).finished).toBe(false)
    expect((await overlay.calls()).find((call) => call.name === 'discardShare')?.payload).toEqual({ fileName: SHARE_NAME })
  })

  test('没有选区时分享整屏', async ({ page }) => {
    await overlay.goto()
    await expect(overlay.toolbar).toBeHidden()
    // 没有选区时工具条隐藏，通过动作入口触发，与点击按钮走同一个处理函数
    await overlay.action('share')
    await expect.poll(async () => (await overlay.state()).finished).toBe(true)
    expect((await overlay.calls()).find((call) => call.name === 'redirect')?.payload).toEqual({ label: LABEL, payload: SHARE_TOKEN })
  })

  test('图片编辑模式同样有「分享」', async () => {
    await overlay.gotoImageEditor(PNG_DATA_URL)
    await expect(overlay.shareButton).toBeVisible()
    await overlay.shareButton.click()
    await expect.poll(async () => (await overlay.state()).finished).toBe(true)
    expect((await overlay.calls()).find((call) => call.name === 'redirect')?.payload).toEqual({ label: LABEL, payload: SHARE_TOKEN })
  })

  test('普通浏览器里没有 preload：提示需要大古快传，不跳转', async ({ page }) => {
    await page.addInitScript(() => { delete (window as any).__daguOcrPrepareShare })
    await select()

    await overlay.shareButton.click()

    await expect(overlay.hint).toContainText('分享需要在 ZTools 中安装「大古快传」后使用')
    expect((await overlay.calls()).find((call) => call.name === 'redirect')).toBeUndefined()
    expect((await overlay.state()).finished).toBe(false)
  })

  test('写交接文件失败：提示并留在截图界面', async ({ page }) => {
    await page.addInitScript(() => { (window as any).__daguOcrPrepareShare = () => { throw new Error('disk full') } })
    await select()

    await overlay.shareButton.click()

    await expect(overlay.hint).toContainText('准备分享文件失败')
    expect((await overlay.calls()).find((call) => call.name === 'redirect')).toBeUndefined()
    expect((await overlay.state()).finished).toBe(false)
  })

  test('分享不影响原有的复制、保存动作', async ({ page }) => {
    await select()
    await overlay.copyButton.click()
    expect((await overlay.calls()).some((call) => call.name === 'copyImage')).toBe(true)
    expect((await overlay.calls()).some((call) => call.name === 'redirect')).toBe(false)
  })
})
