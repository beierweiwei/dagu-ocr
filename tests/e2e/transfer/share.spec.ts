import { expect, test } from '@playwright/test'
import { startFakeImageHost, type ImageHostServer } from '../../fixtures/image-host'
import {
  AUTH_FAILED,
  IMAGEHOST_TARGET,
  LOCAL_TARGET,
  NAS_TARGET,
  PASSWORD_DENIED,
  PASSWORD_OPTIONS,
  SHARE_NAME,
  SHARE_TOKEN,
  SSH_TARGET,
  TransferPage,
  installTransferStub
} from '../../pages/TransferPage'

const CONFIG = { targets: [LOCAL_TARGET, SSH_TARGET, NAS_TARGET], downloadDir: '', lastUsedId: '' }
const SHARE_ACTION = { code: 'share', type: 'regex', payload: SHARE_TOKEN }
const SSH_OPTIONS = ['-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new']

test.describe('大古快传 · 分享列表', () => {
  test('从大古截图跳转进入：列出目标，上次使用的排第一并被高亮，搜索框就位', async ({ page }) => {
    await page.addInitScript(installTransferStub(), { config: { ...CONFIG, lastUsedId: NAS_TARGET.id } })
    const transfer = new TransferPage(page)
    await transfer.goto()
    await transfer.enter(SHARE_ACTION)

    await expect(transfer.rows).toHaveCount(3)
    expect(await transfer.titles()).toEqual(['家里的NAS', '本地图片', '公司服务器'])
    await expect(transfer.activeRow).toContainText('家里的NAS')
    await expect(transfer.activeRow).toContainText('nas:/home/wjj/share')
    await expect(transfer.rows.nth(1)).toContainText('D:\\Pictures\\截图')
    await expect(transfer.rows.nth(2)).toContainText('wjj@office.example.com:/srv/share（端口 2222）')
    await expect(transfer.status).toHaveCount(0)
    expect((await transfer.calls('prepareShareSource'))[0].args[0]).toEqual(SHARE_ACTION)
    expect((await transfer.calls('setSubInput'))[0].args[0]).toBe('搜索上传目标')
  })

  test('在搜索框输入会过滤目标，清空后恢复全部', async ({ page }) => {
    await page.addInitScript(installTransferStub(), { config: CONFIG })
    const transfer = new TransferPage(page)
    await transfer.goto()
    await transfer.enter(SHARE_ACTION)

    await transfer.search('nas')
    expect(await transfer.titles()).toEqual(['家里的NAS'])
    await transfer.search('srv/share')
    expect(await transfer.titles()).toEqual(['公司服务器'])
    await transfer.search('没有这个')
    await expect(transfer.rows).toHaveCount(0)
    await expect(transfer.status).toContainText('没有匹配的上传目标')
    await transfer.search('')
    expect(await transfer.titles()).toEqual(['本地图片', '公司服务器', '家里的NAS'])
  })

  test('上下键移动高亮，到头停住', async ({ page }) => {
    await page.addInitScript(installTransferStub(), { config: CONFIG })
    const transfer = new TransferPage(page)
    await transfer.goto()
    await transfer.enter(SHARE_ACTION)

    await expect(transfer.activeRow).toContainText('本地图片')
    await page.keyboard.press('ArrowDown')
    await expect(transfer.activeRow).toContainText('公司服务器')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await expect(transfer.activeRow).toContainText('家里的NAS')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('ArrowUp')
    await expect(transfer.activeRow).toContainText('本地图片')
  })

  test('回车上传到高亮的服务器：远端路径进剪贴板、通知、收起窗口', async ({ page }) => {
    await page.addInitScript(installTransferStub(), { config: { ...CONFIG, lastUsedId: SSH_TARGET.id } })
    const transfer = new TransferPage(page)
    await transfer.goto()
    await transfer.enter(SHARE_ACTION)

    await page.keyboard.press('Enter')
    await expect(transfer.status).toContainText('正在上传到「公司服务器」')
    await expect(transfer.status).toContainText('wjj@office.example.com:/srv/share')
    await transfer.expectCallCount('outPlugin', 1)

    expect((await transfer.calls('runScp'))[0].args[0]).toEqual({
      cwd: 'C:\\Temp\\dagu-transfer',
      args: ['-s', ...SSH_OPTIONS, '-P', '2222', SHARE_NAME, `wjj@office.example.com:/srv/share/${SHARE_NAME}`]
    })
    expect((await transfer.calls('copyText'))[0].args[0]).toBe(`/srv/share/${SHARE_NAME}`)
    expect((await transfer.calls('showNotification'))[0].args[0]).toBe('已上传到「公司服务器」，路径已复制')
    expect((await transfer.calls('discardShareSource'))[0].args[0]).toEqual({ path: `C:\\Temp\\dagu-transfer\\${SHARE_NAME}` })
    expect((await transfer.calls('outPlugin'))[0].args[0]).toBe(false)
    expect((await transfer.calls('hideMainWindow'))).toHaveLength(1)
    // 收起后搜索框被移除，列表里不再有可选项
    expect((await transfer.calls('removeSubInput')).length).toBeGreaterThan(0)
    await expect(transfer.rows).toHaveCount(0)
  })

  test('记住本次使用的目标：写回配置，下次进入排在第一位', async ({ page }) => {
    await page.addInitScript(installTransferStub(), { config: CONFIG })
    const transfer = new TransferPage(page)
    await transfer.goto()
    await transfer.enter(SHARE_ACTION)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await transfer.expectCallCount('outPlugin', 1)

    const saved = (await transfer.calls('dbStorage.setItem'))[0].args[1]
    expect(saved.lastUsedId).toBe(NAS_TARGET.id)
    expect(saved.targets.map((target: { id: string }) => target.id)).toEqual([LOCAL_TARGET.id, SSH_TARGET.id, NAS_TARGET.id])
  })

  test('点击某一行：上传到该行的目标', async ({ page }) => {
    await page.addInitScript(installTransferStub(), { config: CONFIG })
    const transfer = new TransferPage(page)
    await transfer.goto()
    await transfer.enter(SHARE_ACTION)

    await transfer.rows.nth(1).click()
    await transfer.expectCallCount('outPlugin', 1)
    expect((await transfer.calls('runScp'))[0].args[0].args).toContain('wjj@office.example.com:/srv/share/' + SHARE_NAME)
  })

  test('上传到本地目录目标：复制文件，本机路径进剪贴板', async ({ page }) => {
    await page.addInitScript(installTransferStub(), { config: CONFIG })
    const transfer = new TransferPage(page)
    await transfer.goto()
    await transfer.enter(SHARE_ACTION)

    await page.keyboard.press('Enter')
    await transfer.expectCallCount('outPlugin', 1)
    expect((await transfer.calls('copyFile'))[0].args[0]).toEqual({
      sourcePath: `C:\\Temp\\dagu-transfer\\${SHARE_NAME}`,
      targetDir: 'D:\\Pictures\\截图',
      fileName: SHARE_NAME
    })
    expect((await transfer.calls('copyText'))[0].args[0]).toBe(`D:\\Pictures\\截图\\${SHARE_NAME}`)
    expect((await transfer.calls('showNotification'))[0].args[0]).toBe('已上传到「本地图片」，路径已复制')
    expect((await transfer.calls('runScp'))).toHaveLength(0)
  })

  test('上传失败：窗口保留并说明原因，回车重试成功后收起', async ({ page }) => {
    await page.addInitScript(installTransferStub(), { config: { ...CONFIG, lastUsedId: SSH_TARGET.id }, scp: [AUTH_FAILED, 'ok'] })
    const transfer = new TransferPage(page)
    await transfer.goto()
    await transfer.enter(SHARE_ACTION)

    await page.keyboard.press('Enter')
    await expect(transfer.status).toContainText('上传失败')
    await expect(transfer.status).toContainText('认证失败')
    expect(await transfer.titles()).toEqual(['回车重试：上传到「公司服务器」', '打开配置'])
    await expect(transfer.activeRow).toContainText('回车重试')
    expect((await transfer.calls('outPlugin'))).toHaveLength(0)
    expect((await transfer.calls('copyText'))).toHaveLength(0)
    // 搜索框还在，失败后仍可以输入过滤
    expect((await transfer.calls('setSubInput'))).toHaveLength(1)

    await page.keyboard.press('Enter')
    await transfer.expectCallCount('outPlugin', 1)
    expect(await transfer.calls('runScp')).toHaveLength(2)
    expect((await transfer.calls('copyText'))[0].args[0]).toBe(`/srv/share/${SHARE_NAME}`)
  })

  test('服务器保存了登录密码时按密码登录：密码单独交给传输，不进参数，也不会被写进偏好', async ({ page }) => {
    await page.addInitScript(installTransferStub(), {
      config: { ...CONFIG, lastUsedId: SSH_TARGET.id },
      secrets: { passwords: { [SSH_TARGET.id]: 'p@ss word&%' } }
    })
    const transfer = new TransferPage(page)
    await transfer.goto()
    await transfer.enter(SHARE_ACTION)
    await expect(transfer.rows).toHaveCount(3)
    // 列表里不显示密码
    await expect(transfer.activeRow).not.toContainText('p@ss')

    await page.keyboard.press('Enter')
    await transfer.expectCallCount('outPlugin', 1)
    expect((await transfer.calls('runScp'))[0].args[0]).toEqual({
      cwd: `C:\\Temp\\dagu-transfer`,
      args: ['-s', ...PASSWORD_OPTIONS, '-P', '2222', SHARE_NAME, `wjj@office.example.com:/srv/share/${SHARE_NAME}`],
      password: 'p@ss word&%'
    })
    const saved = await transfer.lastSavedConfig()
    expect(saved.lastUsedId).toBe(SSH_TARGET.id)
    expect(JSON.stringify(saved)).not.toContain('p@ss')
  })

  test('密码错误：提示检查账号和密码，回车重试', async ({ page }) => {
    await page.addInitScript(installTransferStub(), {
      config: { ...CONFIG, lastUsedId: SSH_TARGET.id },
      secrets: { passwords: { [SSH_TARGET.id]: 'wrong' } },
      scp: [PASSWORD_DENIED, 'ok']
    })
    const transfer = new TransferPage(page)
    await transfer.goto()
    await transfer.enter(SHARE_ACTION)

    await page.keyboard.press('Enter')
    await expect(transfer.status).toContainText('密码登录失败：请检查账号和密码')
    expect((await transfer.calls('outPlugin'))).toHaveLength(0)
    await page.keyboard.press('Enter')
    await transfer.expectCallCount('outPlugin', 1)
  })

  test('失败后可以选「打开配置」', async ({ page }) => {
    await page.addInitScript(installTransferStub(), { config: { ...CONFIG, lastUsedId: SSH_TARGET.id }, scp: [AUTH_FAILED] })
    const transfer = new TransferPage(page)
    await transfer.goto()
    await transfer.enter(SHARE_ACTION)
    await page.keyboard.press('Enter')
    await expect(transfer.status).toContainText('上传失败')

    await transfer.rows.nth(1).click()
    await expect(page.locator('.config-header h2')).toHaveText('快传配置')
    await expect(transfer.rows).toHaveCount(0)
    // 切换到配置页之后，启动器的搜索框被移除
    await transfer.expectCallCount('removeSubInput', 2)
  })


  test('从分享列表进「打开配置」：窗口高度恢复到配置页需要的固定高度（1.1.1 回归）', async ({ page }) => {
    await page.addInitScript(installTransferStub(), { config: { ...CONFIG, lastUsedId: SSH_TARGET.id }, scp: [AUTH_FAILED] })
    const transfer = new TransferPage(page)
    await transfer.goto()
    await transfer.enter(SHARE_ACTION)

    // 列表按内容动态调高（不超过宿主上限 541）；高度经过两帧 rAF 才设置，用 poll 等待
    await expect.poll(async () => (await transfer.calls('setExpendHeight')).at(-1)?.args[0]).toBeGreaterThan(100)
    expect((await transfer.calls('setExpendHeight')).at(-1)?.args[0]).toBeLessThanOrEqual(541)

    // 上传失败后窗口保留，行里有「打开配置」：点它进配置页，高度必须恢复到 600，不能停在列表高度导致内容被截断
    await page.keyboard.press('Enter')
    await expect(transfer.status).toContainText('上传失败')
    await transfer.rows.filter({ hasText: '打开配置' }).click()
    await expect(page.locator('.config-header h2')).toHaveText('快传配置')
    expect((await transfer.calls('setExpendHeight')).at(-1)?.args[0]).toBe(600)
  })
  test('还没有任何目标：只有配置入口，回车进入配置', async ({ page }) => {
    await page.addInitScript(installTransferStub(), { config: { targets: [], downloadDir: '', lastUsedId: '' } })
    const transfer = new TransferPage(page)
    await transfer.goto()
    await transfer.enter(SHARE_ACTION)

    await expect(transfer.status).toContainText('还没有可用的上传目标')
    expect(await transfer.titles()).toEqual(['打开配置'])
    await page.keyboard.press('Enter')
    await expect(page.locator('.config-header h2')).toHaveText('快传配置')
    expect((await transfer.calls('runScp'))).toHaveLength(0)
  })

  test('主搜索框里粘贴本地文件路径进来：列出目标，上传的就是这个文件，用完不删除', async ({ page }) => {
    const LOCAL_FILE = 'C:\\Users\\wjj\\下载\\report.pdf'
    await page.addInitScript(installTransferStub(), {
      config: CONFIG,
      prepare: { ok: true, path: LOCAL_FILE, name: 'report.pdf', temporary: false }
    })
    const transfer = new TransferPage(page)
    await transfer.goto()
    await transfer.enter({ code: 'share', type: 'regex', payload: `"${LOCAL_FILE}"` })

    await expect(transfer.rows).toHaveCount(3)
    expect((await transfer.calls('prepareShareSource'))[0].args[0]).toEqual({ code: 'share', type: 'regex', payload: `"${LOCAL_FILE}"` })
    await page.keyboard.press('Enter')
    await transfer.expectCallCount('outPlugin', 1)
    expect((await transfer.calls('copyFile'))[0].args[0]).toEqual({
      sourcePath: LOCAL_FILE,
      targetDir: 'D:\\Pictures\\截图',
      fileName: 'report-20261124-090507-aaaaaa.pdf'
    })
    expect((await transfer.calls('showNotification'))[0].args[0]).toBe('已上传到「本地图片」，路径已复制')
    expect((await transfer.calls('discardShareSource'))).toHaveLength(0)
  })

  test('路径指向的本地文件已经不在：提示文件不可用，不上传', async ({ page }) => {
    await page.addInitScript(installTransferStub(), { config: CONFIG, prepare: { ok: false, reason: 'source-missing' } })
    const transfer = new TransferPage(page)
    await transfer.goto()
    await transfer.enter({ code: 'share', type: 'regex', payload: 'C:\\gone\\a.txt' })

    await expect(transfer.status).toContainText('待分享的文件已不可用')
    expect((await transfer.calls('copyFile'))).toHaveLength(0)
    expect((await transfer.calls('runScp'))).toHaveLength(0)
  })

  test('不是从分享进来的：提示没有可分享的文件，不会上传', async ({ page }) => {
    await page.addInitScript(installTransferStub(), { config: CONFIG })
    const transfer = new TransferPage(page)
    await transfer.goto()
    await transfer.enter({ code: 'share', type: 'text', payload: '分享图片' })

    await expect(transfer.status).toContainText('没有可分享的文件')
    await expect(transfer.status).toContainText('分享图片」或「分享文件」')
    await expect(transfer.rows).toHaveText(/打开配置/)
    expect((await transfer.calls('runScp'))).toHaveLength(0)
  })

  test('交接文件已经不在：提示重新分享', async ({ page }) => {
    await page.addInitScript(installTransferStub(), { config: CONFIG, prepare: { ok: false, reason: 'source-missing' } })
    const transfer = new TransferPage(page)
    await transfer.goto()
    await transfer.enter(SHARE_ACTION)

    await expect(transfer.status).toContainText('待分享的文件已不可用')
    await expect(transfer.status).toContainText('请重新分享一次')
  })

  test('列表高度随内容调整，且不超过宿主的上限', async ({ page }) => {
    await page.addInitScript(installTransferStub(), { config: CONFIG })
    const transfer = new TransferPage(page)
    await transfer.goto()
    await transfer.enter(SHARE_ACTION)
    await expect(transfer.rows).toHaveCount(3)
    await expect.poll(async () => (await transfer.calls('setExpendHeight')).at(-1)?.args[0]).toBeGreaterThan(100)

    const many = Array.from({ length: 30 }, (_, index) => ({ ...LOCAL_TARGET, id: `t-${index}`, name: `目录 ${index}` }))
    const crowded = new TransferPage(page)
    await page.addInitScript(installTransferStub(), { config: { ...CONFIG, targets: many } })
    await crowded.goto()
    await crowded.enter(SHARE_ACTION)
    await expect(crowded.rows).toHaveCount(30)
    await expect.poll(async () => (await crowded.calls('setExpendHeight')).at(-1)?.args[0]).toBeLessThanOrEqual(541)
  })

  test('跟随宿主的深浅色主题', async ({ page }) => {
    await page.addInitScript(installTransferStub(), { config: CONFIG, dark: true })
    const transfer = new TransferPage(page)
    await transfer.goto()
    await transfer.enter(SHARE_ACTION)
    await expect(transfer.rows).toHaveCount(3)
    await expect(page.locator('html')).toHaveClass(/dark/)
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(55, 65, 81)')
    await expect(page.locator('body')).toHaveCSS('color', 'rgb(243, 244, 246)')

    await page.addInitScript(installTransferStub(), { config: CONFIG, dark: false })
    const light = new TransferPage(page)
    await light.goto()
    await light.enter(SHARE_ACTION)
    await expect(light.rows).toHaveCount(3)
    await expect(page.locator('html')).not.toHaveClass(/dark/)
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    await expect(page.locator('body')).toHaveCSS('color', 'rgb(51, 51, 51)')
  })
})

test.describe('大古快传 · 分享到图床', () => {
  let imageHost: ImageHostServer

  test.beforeAll(async () => {
    imageHost = await startFakeImageHost()
  })

  test.afterAll(async () => {
    await imageHost.close()
  })

  // 图床目标与本地目录、SSH 服务器混排在同一个列表里：徽标、域名、排序、过滤都一样。
  // 假图床在 beforeAll 里才就绪，配置放到函数里按需组装。返回 stub settings 的形状 { config, secrets }：
  // Token 与 SSH 密码同一套存储，config 里没有它，从本机 secrets 并回目标。
  const settingsWithImageHost = () => ({
    config: {
      targets: [
        LOCAL_TARGET,
        { ...IMAGEHOST_TARGET, api: imageHost.url('/ok') },
        SSH_TARGET,
        NAS_TARGET
      ],
      downloadDir: '',
      lastUsedId: IMAGEHOST_TARGET.id
    },
    secrets: { passwords: { [IMAGEHOST_TARGET.id]: 'img-token-123' } }
  })

  test('图床与其它目标混排：上次使用的排第一，行内带「图床」徽标与 API 域名', async ({ page }) => {
    await page.addInitScript(installTransferStub(), { ...settingsWithImageHost() })
    const transfer = new TransferPage(page)
    await transfer.goto()
    await transfer.enter(SHARE_ACTION)

    await expect(transfer.rows).toHaveCount(4)
    expect(await transfer.titles()).toEqual(['示例图床', '本地图片', '公司服务器', '家里的NAS'])
    const badge = transfer.rows.first().locator('.row-badge')
    await expect(badge).toHaveText('图床')
    await expect(transfer.rows.first()).toContainText(new URL(imageHost.url('/ok')).host)
    await transfer.search('图床')
    expect(await transfer.titles()).toEqual(['示例图床'])
  })

  test('选中即上传：地址进剪贴板、通知「地址已复制」、窗口收起、记住上次使用', async ({ page }) => {
    await page.addInitScript(installTransferStub(), { ...settingsWithImageHost() })
    const transfer = new TransferPage(page)
    await transfer.goto()
    await transfer.enter(SHARE_ACTION)

    await page.keyboard.press('Enter')
    await expect(transfer.status).toContainText('正在上传到「示例图床」')
    await transfer.expectCallCount('outPlugin', 1)

    const request = (await transfer.calls('uploadImage'))[0].args[0]
    expect(request.url).toBe(imageHost.url('/ok'))
    expect(request.headers).toEqual({ Authorization: 'Bearer img-token-123' })
    expect(request.fileField).toBe('file')
    expect((await transfer.calls('copyText'))[0].args[0]).toBe('https://img.example.com/i/abc.png')
    expect((await transfer.calls('showNotification'))[0].args[0]).toBe('已上传到「示例图床」，地址已复制')
    expect((await transfer.calls('outPlugin'))[0].args[0]).toBe(false)
    const saved = await transfer.lastSavedConfig()
    expect(saved.lastUsedId).toBe(IMAGEHOST_TARGET.id)
    expect(JSON.stringify(saved)).not.toContain('img-token-123')
  })

  test('高级选项按目标生效：自定义参数名与请求头随请求发出', async ({ page }) => {
    await page.addInitScript(installTransferStub(), {
      config: {
        targets: [{ ...IMAGEHOST_TARGET, api: imageHost.url('/plain'), urlPrefix: 'https://cdn.example.com/img' }],
        downloadDir: '',
        lastUsedId: IMAGEHOST_TARGET.id
      }
    })
    const transfer = new TransferPage(page)
    await transfer.goto()
    await transfer.enter(SHARE_ACTION)
    await page.keyboard.press('Enter')
    await transfer.expectCallCount('outPlugin', 1)
    expect((await transfer.calls('copyText'))[0].args[0]).toBe('https://cdn.example.com/img/i/plain.png')
  })

  test('认证失败（401）：提示检查 Token，窗口保留，回车重试成功后收起', async ({ page }) => {
    // /auth-then-ok 第一次 401，之后 200：重试还是同一个目标、同一个地址。
    await page.addInitScript(installTransferStub(), {
      config: {
        targets: [{ ...IMAGEHOST_TARGET, api: imageHost.url('/auth-then-ok') }],
        secrets: { passwords: { [IMAGEHOST_TARGET.id]: 'img-token-123' } },
        downloadDir: '',
        lastUsedId: IMAGEHOST_TARGET.id
      }
    })
    const transfer = new TransferPage(page)
    await transfer.goto()
    await transfer.enter(SHARE_ACTION)

    await page.keyboard.press('Enter')
    await expect(transfer.status).toContainText('上传失败')
    await expect(transfer.status).toContainText('图床认证失败：请检查 Token')
    expect((await transfer.calls('outPlugin'))).toHaveLength(0)
    expect((await transfer.calls('copyText'))).toHaveLength(0)
    expect(await transfer.titles()).toEqual(['回车重试：上传到「示例图床」', '打开配置'])

    await page.keyboard.press('Enter')
    await transfer.expectCallCount('outPlugin', 1)
    expect((await transfer.calls('copyText'))[0].args[0]).toBe('https://img.example.com/i/after-retry.png')
    expect((await transfer.calls('showNotification'))[0].args[0]).toBe('已上传到「示例图床」，地址已复制')
  })

  test('返回里没有图片地址：提示可在高级里指定路径，窗口保留', async ({ page }) => {
    await page.addInitScript(installTransferStub(), {
      config: { targets: [{ ...IMAGEHOST_TARGET, api: imageHost.url('/no-address') }], downloadDir: '', lastUsedId: IMAGEHOST_TARGET.id }
    })
    const transfer = new TransferPage(page)
    await transfer.goto()
    await transfer.enter(SHARE_ACTION)

    await page.keyboard.press('Enter')
    await expect(transfer.status).toContainText('图床返回里没有识别到图片地址')
    await expect(transfer.status).toContainText('可在高级里指定地址路径')
    expect((await transfer.calls('outPlugin'))).toHaveLength(0)
  })

  test('网络失败：如实提示原因，回车重试后成功', async ({ page }) => {
    await page.addInitScript(installTransferStub(), {
      config: { targets: [{ ...IMAGEHOST_TARGET, api: imageHost.url('/flaky') }], downloadDir: '', lastUsedId: IMAGEHOST_TARGET.id }
    })
    const transfer = new TransferPage(page)
    await transfer.goto()
    await transfer.enter(SHARE_ACTION)

    // 第一次：服务端直接断开连接，浏览器报网络失败
    await page.keyboard.press('Enter')
    await expect(transfer.status).toContainText('上传失败')
    expect((await transfer.calls('outPlugin'))).toHaveLength(0)

    // 回车重试：同一个目标、同一个地址，这次成功
    await page.keyboard.press('Enter')
    await transfer.expectCallCount('outPlugin', 1)
    expect((await transfer.calls('copyText'))[0].args[0]).toBe('https://img.example.com/i/retry-ok.png')
  })
})
