import { expect, test } from '@playwright/test'
import { CaptureOverlayPage, installZtoolsStub } from '../../pages/CaptureOverlayPage'
import { AUTH_FAILED, LOCAL_TARGET, SSH_TARGET, TransferPage, installTransferStub } from '../../pages/TransferPage'

const SSH_OPTIONS = ['-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new']
const CONFIG = { targets: [LOCAL_TARGET, SSH_TARGET], downloadDir: '', lastUsedId: '' }

// 一条完整的跨插件链路：
// 真实的截图覆盖层 → 真实的交接与跳转调用 → 宿主把 token 交给大古快传 → 真实的分享列表 → 上传 → 地址进剪贴板。
// 宿主（跳转、通知、剪贴板）与 Node 侧（写文件、scp）在边界处用替身代替，真实环境里的对应环节在 ZTools 客户端里走查。
test.describe('跨插件链路：截图 → 分享 → 上传', () => {
  test('截图后点分享，直接进入上传列表，回车上传后地址进剪贴板', async ({ page, context }) => {
    await page.addInitScript(installZtoolsStub())
    const overlay = new CaptureOverlayPage(page)
    await overlay.goto()
    await overlay.selectRegion({ x: 120, y: 120 }, { x: 480, y: 360 })

    await overlay.shareButton.click()

    const redirect = (await overlay.calls()).find((call) => call.name === 'redirect')?.payload
    expect(redirect.label).toEqual(['大古快传', '接收分享'])
    expect(redirect.payload).toMatch(/^dagu-transfer-share:[A-Za-z0-9._~%+-]+$/)

    // 宿主按「插件标题 + 指令名」找到大古快传，把 payload 作为 regex 指令的输入带进去
    const transferPage = await context.newPage()
    await transferPage.addInitScript(installTransferStub(), { config: CONFIG })
    const transfer = new TransferPage(transferPage)
    await transfer.goto()
    await transfer.enter({ code: 'share', type: 'regex', payload: redirect.payload })

    await expect(transfer.rows).toHaveCount(2)
    expect(await transfer.titles()).toEqual(['本地图片', '公司服务器'])
    expect((await transfer.calls('prepareShareSource'))[0].args[0]).toEqual({ code: 'share', type: 'regex', payload: redirect.payload })

    await transferPage.keyboard.press('ArrowDown')
    await transferPage.keyboard.press('Enter')
    await transfer.expectCallCount('outPlugin', 1)

    expect((await transfer.calls('runScp'))[0].args[0]).toEqual({
      cwd: 'C:\\Temp\\dagu-transfer',
      args: ['-s', ...SSH_OPTIONS, '-P', '2222', '截图-20261124-090507-abc123.png', 'wjj@office.example.com:/srv/share/截图-20261124-090507-abc123.png']
    })
    expect((await transfer.calls('copyText'))[0].args[0]).toBe('/srv/share/截图-20261124-090507-abc123.png')
    expect((await transfer.calls('showNotification'))[0].args[0]).toBe('已上传到「公司服务器」，路径已复制')
    // 用完的交接文件被删除
    expect((await transfer.calls('discardShareSource'))[0].args[0].path).toContain('\\dagu-transfer\\截图-20261124-090507-abc123.png')
  })

  test('上传失败时截图已经不在了，但重试仍然可以成功', async ({ page, context }) => {
    await page.addInitScript(installZtoolsStub())
    const overlay = new CaptureOverlayPage(page)
    await overlay.goto()
    await overlay.selectRegion({ x: 120, y: 120 }, { x: 480, y: 360 })
    await overlay.shareButton.click()
    const redirect = (await overlay.calls()).find((call) => call.name === 'redirect')?.payload

    const transferPage = await context.newPage()
    await transferPage.addInitScript(installTransferStub(), { config: { ...CONFIG, lastUsedId: SSH_TARGET.id }, scp: [AUTH_FAILED, 'ok'] })
    const transfer = new TransferPage(transferPage)
    await transfer.goto()
    await transfer.enter({ code: 'share', type: 'regex', payload: redirect.payload })

    await transferPage.keyboard.press('Enter')
    await expect(transfer.status).toContainText('上传失败')
    expect(await transfer.titles()).toEqual(['回车重试：上传到「公司服务器」', '打开配置'])

    await transferPage.keyboard.press('Enter')
    await transfer.expectCallCount('copyText', 1)
    expect(await transfer.calls('runScp')).toHaveLength(2)
  })

  test('没有安装大古快传：截图界面保留，不会产生跳转与上传', async ({ page }) => {
    await page.addInitScript(installZtoolsStub())
    await page.addInitScript(() => { (window as any).__stubTransferInstalled = false })
    const overlay = new CaptureOverlayPage(page)
    await overlay.goto()
    await overlay.selectRegion({ x: 120, y: 120 }, { x: 480, y: 360 })

    await overlay.shareButton.click()

    // 宿主的跳转接口此时照样返回成功，覆盖层要等到确认超时才判定没找到快传
    await expect(overlay.hint).toContainText('没有找到「大古快传」', { timeout: 9000 })
    expect((await overlay.state()).finished).toBe(false)
    await expect(overlay.toolbar).toBeVisible()
  })
})
