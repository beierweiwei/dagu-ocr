import { expect, test, type Page } from '@playwright/test'
import {
  LOCAL_TARGET,
  NAS_TARGET,
  NO_PASTED_PATH,
  PASSWORD_DENIED,
  PASSWORD_OPTIONS,
  SSH_TARGET,
  TransferPage,
  installTransferStub
} from '../../pages/TransferPage'

const CONFIG = { targets: [LOCAL_TARGET, NAS_TARGET, SSH_TARGET], downloadDir: '', lastUsedId: '' }
const SSH_OPTIONS = ['-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new']
const DOWNLOAD_ACTION = { code: 'download', type: 'text', payload: '下载文件' }
const PATH_ACTION = { code: 'download', type: 'regex', payload: '/home/wjj/report.pdf' }
const PICK_PLACEHOLDER = '搜索服务器，回车继续'
const PATH_PLACEHOLDER = '粘贴或输入远端文件的绝对路径，回车下载'

type StubSettings = { config?: object; scp?: unknown[]; downloadsDir?: string; secrets?: object }

// 进入「下载文件」的第一步：服务器列表（默认配置下有两台 SSH 服务器）
async function openDownload(page: Page, settings: StubSettings = {}) {
  await page.addInitScript(installTransferStub(), { config: CONFIG, ...settings })
  const transfer = new TransferPage(page)
  await transfer.goto()
  await transfer.enter(DOWNLOAD_ACTION)
  await expect(transfer.rows).toHaveCount(2)
  return transfer
}

// 关键字进入后的第二步：选服务器 → 回车 → 搜索框变成路径输入框
async function openPathStep(page: Page, settings: StubSettings = {}) {
  const transfer = await openDownload(page, settings)
  await page.keyboard.press('Enter')
  await expect(transfer.activeRow).toContainText('粘贴远端路径后回车')
  return transfer
}

test.describe('大古快传 · 下载文件（先选服务器，再在搜索框里输入路径）', () => {
  test('只列出 SSH 服务器，上次使用的排第一，此时还没有下载', async ({ page }) => {
    const transfer = await openDownload(page, { config: { ...CONFIG, lastUsedId: NAS_TARGET.id } })

    expect(await transfer.titles()).toEqual(['家里的NAS', '公司服务器'])
    await expect(transfer.activeRow).toContainText('家里的NAS')
    await expect(transfer.status).toHaveCount(0)
    expect((await transfer.searchBox())?.placeholder).toBe(PICK_PLACEHOLDER)
    expect((await transfer.calls('runScp'))).toHaveLength(0)
  })

  test('第二步：搜索框变成路径输入框并整段选中，插件不在列表里另放输入框', async ({ page }) => {
    const transfer = await openPathStep(page)

    expect(await transfer.searchBox()).toMatchObject({ placeholder: PATH_PLACEHOLDER, value: '', selected: true })
    await expect(page.locator('.transfer-list input')).toHaveCount(0)
    await expect(transfer.status).toContainText('从「家里的NAS」下载')
    await expect(transfer.rows.first()).toContainText('路径不能为空')
    await transfer.expectCallCount('subInputSelect', 2)
  })

  test('搜索框为空时粘贴：内容只变成启动器的标签，回车时取剪贴板里的路径开始下载', async ({ page }) => {
    const transfer = await openPathStep(page)

    await transfer.pasteInSearch('"/home/wjj/pasted file.zip"')

    // 粘贴没有进入输入框，插件没有收到路径，列表保持等待状态
    expect((await transfer.searchBox())?.value).toBe('')
    await expect(transfer.activeRow).toContainText('粘贴远端路径后回车下载')

    await page.keyboard.press('Enter')

    await expect(transfer.rows.first()).toContainText('已下载，回车打开所在文件夹')
    expect((await transfer.calls('clipboard.getHistory'))[0].args[0]).toEqual({ page: 1, pageSize: 1 })
    expect((await transfer.calls('runScp'))[0].args[0]).toEqual({
      cwd: 'D:\\Downloads',
      args: ['-s', ...SSH_OPTIONS, 'nas:/home/wjj/pasted file.zip', 'pasted file-20261124-090507-aaaaaa.zip']
    })
    expect((await transfer.calls('copyText'))[0].args[0]).toBe('D:\\Downloads\\pasted file-20261124-090507-aaaaaa.zip')
    expect((await transfer.calls('showNotification'))[0].args[0]).toBe('已下载，本机路径已复制')

    await page.keyboard.press('Enter')
    expect((await transfer.calls('shellShowItemInFolder'))[0].args[0]).toBe('D:\\Downloads\\pasted file-20261124-090507-aaaaaa.zip')
    await transfer.expectCallCount('outPlugin', 1)
    expect((await transfer.calls('outPlugin'))[0].args[0]).toBe(false)
  })

  test('在搜索框里输入路径：下面一行随之更新，回车即下载，不去读剪贴板', async ({ page }) => {
    const transfer = await openPathStep(page)
    await transfer.copyToClipboard('/home/wjj/from-clipboard.zip')

    await transfer.search('/home/wjj/report')
    await expect(transfer.rows.first()).toContainText('下载 /home/wjj/report')
    await transfer.appendSearch(' final.pdf')
    await expect(transfer.rows.first()).toContainText('下载 /home/wjj/report final.pdf')
    await expect(transfer.rows.first()).toContainText('保存到 D:\\Downloads\\report final-20261124-090507-aaaaaa.pdf')
    expect((await transfer.searchBox())?.value).toBe('/home/wjj/report final.pdf')

    await page.keyboard.press('Enter')
    await transfer.expectCallCount('copyText', 1)
    expect((await transfer.calls('runScp'))[0].args[0].args)
      .toEqual(['-s', ...SSH_OPTIONS, 'nas:/home/wjj/report final.pdf', 'report final-20261124-090507-aaaaaa.pdf'])
    expect((await transfer.calls('clipboard.getHistory'))).toHaveLength(0)
  })

  test('第一步里输入的过滤词在进入第二步时被清空；之后粘贴、回车即下载', async ({ page }) => {
    const transfer = await openDownload(page)
    await transfer.search('nas')
    expect(await transfer.titles()).toEqual(['家里的NAS'])
    await page.keyboard.press('Enter')

    expect(await transfer.searchBox()).toMatchObject({ placeholder: PATH_PLACEHOLDER, value: '', selected: true })
    await expect(transfer.activeRow).toContainText('粘贴远端路径后回车下载')

    await transfer.pasteInSearch('/home/wjj/a.zip')
    await expect(transfer.activeRow).toContainText('粘贴远端路径后回车下载')
    await page.keyboard.press('Enter')
    await expect(transfer.rows.first()).toContainText('已下载，回车打开所在文件夹')
    await transfer.expectCallCount('copyText', 1)
    expect((await transfer.calls('runScp'))[0].args[0].args).toEqual(['-s', ...SSH_OPTIONS, 'nas:/home/wjj/a.zip', 'a-20261124-090507-aaaaaa.zip'])
  })

  test('路径不合法时显示原因，回车不会下载，也不去读剪贴板', async ({ page }) => {
    const transfer = await openPathStep(page)
    await transfer.copyToClipboard('/home/wjj/from-clipboard.zip')

    await transfer.search('report.pdf')
    await expect(transfer.rows.first()).toContainText('必须是绝对路径（以 / 开头）')
    await page.keyboard.press('Enter')
    await transfer.search('C:/x/a.zip')
    await expect(transfer.rows.first()).toContainText('必须是绝对路径（以 / 开头）')
    await page.keyboard.press('Enter')
    expect((await transfer.calls('runScp'))).toHaveLength(0)
    expect((await transfer.calls('clipboard.getHistory'))).toHaveLength(0)

    // 只有空白等同于没有输入：这时按回车会去读剪贴板
    await transfer.search('   ')
    await expect(transfer.rows.first()).toContainText('路径不能为空')
    await page.keyboard.press('Enter')
    await transfer.expectCallCount('copyText', 1)
    expect((await transfer.calls('runScp'))[0].args[0].args)
      .toEqual(['-s', ...SSH_OPTIONS, 'nas:/home/wjj/from-clipboard.zip', 'from-clipboard-20261124-090507-aaaaaa.zip'])
  })

  test('回车时剪贴板里没有可用的文本：留在当前步骤并说明怎么办', async ({ page }) => {
    const transfer = await openPathStep(page)

    await page.keyboard.press('Enter')

    await expect(transfer.rows.first()).toContainText(NO_PASTED_PATH)
    expect((await transfer.calls('runScp'))).toHaveLength(0)
  })

  test('上下键在两行之间移动；在「返回选择服务器」上回车回到第一步，路径保留，搜索框里的路径不当成过滤词', async ({ page }) => {
    const transfer = await openPathStep(page)
    await transfer.search('/home/wjj/a.zip')

    await page.keyboard.press('ArrowDown')
    await expect(transfer.activeRow).toContainText('返回选择服务器')
    await page.keyboard.press('Enter')

    expect(await transfer.titles()).toEqual(['家里的NAS', '公司服务器', '更改远端路径'])
    await expect(transfer.status).toContainText('下载 /home/wjj/a.zip')
    expect(await transfer.searchBox()).toMatchObject({ placeholder: PICK_PLACEHOLDER, value: '', selected: true })

    // 换一台服务器直接下载
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await transfer.expectCallCount('copyText', 1)
    expect((await transfer.calls('runScp'))[0].args[0].args)
      .toEqual(['-s', ...SSH_OPTIONS, '-P', '2222', 'wjj@office.example.com:/home/wjj/a.zip', 'a-20261124-090507-aaaaaa.zip'])
  })

  test('下载目录优先用配置的，其次才是系统下载目录', async ({ page }) => {
    const configured = await openPathStep(page, { config: { ...CONFIG, downloadDir: 'E:\\收文件' } })
    await configured.search('/a.zip')
    await expect(configured.rows.first()).toContainText('保存到 E:\\收文件\\a-20261124-090507-aaaaaa.zip')

    const fallback = await openPathStep(page, { downloadsDir: 'F:\\系统下载' })
    await fallback.search('/a.zip')
    await expect(fallback.rows.first()).toContainText('保存到 F:\\系统下载\\a-20261124-090507-aaaaaa.zip')
  })

  test('下载失败：说明原因，回车重试；也可以更改路径或打开配置', async ({ page }) => {
    const transfer = await openPathStep(page, { scp: [{ code: 255, stderr: 'nas: Permission denied (publickey).' }, 'ok'] })
    await transfer.search('/home/wjj/a.zip')
    await page.keyboard.press('Enter')

    await expect(transfer.status).toContainText('下载失败')
    await expect(transfer.status).toContainText('认证失败')
    expect(await transfer.titles()).toEqual(['回车重试：下载 /home/wjj/a.zip', '更改远端路径', '打开配置'])
    expect((await transfer.calls('copyText'))).toHaveLength(0)

    await page.keyboard.press('Enter')
    await transfer.expectCallCount('copyText', 1)
    expect(await transfer.calls('runScp')).toHaveLength(2)
  })

  test('服务器保存了登录密码时按密码登录：密码单独交给传输，不进参数，也不会被写进偏好', async ({ page }) => {
    const transfer = await openPathStep(page, {
      config: { ...CONFIG, lastUsedId: SSH_TARGET.id },
      secrets: { passwords: { [SSH_TARGET.id]: 'p@ss word&%' } }
    })
    await transfer.search('/home/wjj/a.zip')
    await page.keyboard.press('Enter')
    await transfer.expectCallCount('copyText', 1)
    expect((await transfer.calls('runScp'))[0].args[0]).toEqual({
      cwd: 'D:\\Downloads',
      args: ['-s', ...PASSWORD_OPTIONS, '-P', '2222', 'wjj@office.example.com:/home/wjj/a.zip', 'a-20261124-090507-aaaaaa.zip'],
      password: 'p@ss word&%'
    })
    const saved = await transfer.lastSavedConfig()
    expect(saved.lastUsedId).toBe(SSH_TARGET.id)
    expect(JSON.stringify(saved)).not.toContain('p@ss')
  })

  test('下载时密码错误：提示检查账号和密码', async ({ page }) => {
    const transfer = await openPathStep(page, {
      config: { ...CONFIG, lastUsedId: SSH_TARGET.id },
      secrets: { passwords: { [SSH_TARGET.id]: 'wrong' } },
      scp: [PASSWORD_DENIED]
    })
    await transfer.search('/home/wjj/a.zip')
    await page.keyboard.press('Enter')
    await expect(transfer.status).toContainText('下载失败')
    await expect(transfer.status).toContainText('密码登录失败：请检查账号和密码')
    expect((await transfer.calls('copyText'))).toHaveLength(0)
  })

  test('失败后选择「更改远端路径」：带着原来的路径回到输入步骤', async ({ page }) => {
    const transfer = await openPathStep(page, { scp: [{ code: 1, stderr: 'scp: /home/wjj/a.zip: No such file or directory' }] })
    await transfer.search('/home/wjj/a.zip')
    await page.keyboard.press('Enter')
    await expect(transfer.status).toContainText('远端文件不存在')

    await transfer.rows.nth(1).click()
    await expect(transfer.activeRow).toContainText('下载 /home/wjj/a.zip')
    expect(await transfer.searchBox()).toMatchObject({ placeholder: PATH_PLACEHOLDER, value: '/home/wjj/a.zip', selected: true })
  })

  test('在服务器列表里输入关键字过滤；没有匹配时给出提示', async ({ page }) => {
    const transfer = await openDownload(page)
    await transfer.search('office')
    expect(await transfer.titles()).toEqual(['公司服务器'])
    await transfer.search('不存在')
    await expect(transfer.status).toContainText('没有匹配的服务器')
  })

  test('还没有 SSH 服务器：只有配置入口', async ({ page }) => {
    await page.addInitScript(installTransferStub(), { config: { targets: [LOCAL_TARGET], downloadDir: '', lastUsedId: '' } })
    const transfer = new TransferPage(page)
    await transfer.goto()
    await transfer.enter(DOWNLOAD_ACTION)

    await expect(transfer.status).toContainText('还没有可用的 SSH 服务器')
    expect(await transfer.titles()).toEqual(['打开配置'])
    await page.keyboard.press('Enter')
    await expect(page.locator('.config-header h2')).toHaveText('快传配置')
    expect((await transfer.calls('runScp'))).toHaveLength(0)
  })
})

test.describe('大古快传 · 在主搜索框里直接输入路径', () => {
  async function openWithPath(page: Page, config = CONFIG, action = PATH_ACTION) {
    await page.addInitScript(installTransferStub(), { config })
    const transfer = new TransferPage(page)
    await transfer.goto()
    await transfer.enter(action)
    await expect(transfer.rows.first()).toBeVisible()
    return transfer
  }

  test('带着路径进来：直接选服务器，回车即下载，不用再输入路径', async ({ page }) => {
    const transfer = await openWithPath(page)

    await expect(transfer.status).toContainText('下载 /home/wjj/report.pdf')
    await expect(transfer.status).toContainText('选择服务器，回车开始')
    expect(await transfer.titles()).toEqual(['家里的NAS', '公司服务器', '更改远端路径'])

    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await transfer.expectCallCount('copyText', 1)
    expect((await transfer.calls('runScp'))[0].args[0]).toEqual({
      cwd: 'D:\\Downloads',
      args: ['-s', ...SSH_OPTIONS, '-P', '2222', 'wjj@office.example.com:/home/wjj/report.pdf', 'report-20261124-090507-aaaaaa.pdf']
    })
    expect((await transfer.calls('copyText'))[0].args[0]).toBe('D:\\Downloads\\report-20261124-090507-aaaaaa.pdf')
  })

  test('粘贴文本启动时类型标记不是正则匹配，同样带着路径；引号被去掉', async ({ page }) => {
    const transfer = await openWithPath(page, CONFIG, { code: 'download', type: 'text', payload: '"/home/wjj/my report.pdf"' })

    await expect(transfer.status).toContainText('下载 /home/wjj/my report.pdf')
    expect(await transfer.titles()).toEqual(['家里的NAS', '公司服务器', '更改远端路径'])
  })

  test('在列表里过滤服务器；要下载的路径始终显示在上方', async ({ page }) => {
    const transfer = await openWithPath(page)

    await transfer.search('nas')
    expect(await transfer.titles()).toEqual(['家里的NAS', '更改远端路径'])
    await transfer.search('不存在')
    expect(await transfer.titles()).toEqual(['更改远端路径'])
    await expect(transfer.status).toContainText('下载 /home/wjj/report.pdf')
  })

  test('「更改远端路径」：搜索框带着原路径并整段选中，改完回车回到选服务器', async ({ page }) => {
    const transfer = await openWithPath(page)

    await transfer.rows.nth(2).click()
    await expect(transfer.activeRow).toContainText('下载 /home/wjj/report.pdf')
    expect(await transfer.searchBox()).toMatchObject({ placeholder: PATH_PLACEHOLDER, value: '/home/wjj/report.pdf', selected: true })
    await expect(transfer.status).toHaveCount(0)

    await transfer.pasteInSearch('/home/wjj/another.zip')
    expect((await transfer.searchBox())?.value).toBe('/home/wjj/another.zip')
    await page.keyboard.press('Enter')
    await expect(transfer.status).toContainText('下载 /home/wjj/another.zip')
    expect(await transfer.titles()).toEqual(['家里的NAS', '公司服务器', '更改远端路径'])
    expect((await transfer.calls('runScp'))).toHaveLength(0)
  })

  test('主搜索框里的文本不是路径时，按普通进入处理', async ({ page }) => {
    const transfer = await openWithPath(page, CONFIG, { code: 'download', type: 'regex', payload: 'relative/path.zip' })

    expect(await transfer.titles()).toEqual(['家里的NAS', '公司服务器'])
    await expect(transfer.status).toHaveCount(0)
  })

  test('带着路径但没有 SSH 服务器：只有配置入口', async ({ page }) => {
    const transfer = await openWithPath(page, { targets: [LOCAL_TARGET], downloadDir: '', lastUsedId: '' })

    await expect(transfer.status).toContainText('还没有可用的 SSH 服务器')
    expect(await transfer.titles()).toEqual(['打开配置'])
  })
})
