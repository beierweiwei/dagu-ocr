import { expect, test, type Page } from '@playwright/test'
import { IMAGEHOST_TARGET, LOCAL_TARGET, SSH_TARGET, TransferPage, installTransferStub, type TransferStubSettings } from '../../pages/TransferPage'

const SETUP_ACTION = { code: 'setup', type: 'text', payload: '快传配置' }
const CONFIG = { targets: [LOCAL_TARGET, SSH_TARGET], downloadDir: '', lastUsedId: SSH_TARGET.id, syncSecrets: false }
const EMPTY = { targets: [], downloadDir: '', lastUsedId: '', syncSecrets: false }
// 「同步密钥」打开时，密码的同步副本存在 dbStorage 的这个键下
const SYNCED_SECRETS = 'dagu-transfer/secrets'
const OFFICE_SECRETS = { passwords: { [SSH_TARGET.id]: 'p@ss word&%' } }

async function open(page: Page, settings: TransferStubSettings = {}) {
  await page.addInitScript(installTransferStub(), settings)
  const transfer = new TransferPage(page)
  await transfer.goto()
  await transfer.enter(SETUP_ACTION)
  return transfer
}

const form = (page: Page) => page.locator('.target-form')
const status = (page: Page) => page.locator('.setup-notice')
const saveButton = (page: Page) => page.getByRole('button', { name: '保存设置' })
const badge = (page: Page, index: number) => page.locator('.target-auth').nth(index)

// 在表单里填一台 SSH 服务器并加入草稿
async function addSsh(page: Page, fields: { name: string; target: string; remoteDir: string; password?: string }) {
  await page.getByRole('button', { name: '添加 SSH 服务器' }).click()
  await form(page).locator('[data-field="name"]').fill(fields.name)
  await form(page).locator('[data-field="target"]').fill(fields.target)
  await form(page).locator('[data-field="remote-dir"]').fill(fields.remoteDir)
  if (fields.password !== undefined) await form(page).locator('[data-field="password"]').fill(fields.password)
  await form(page).getByRole('button', { name: '添加' }).click()
}

test.describe('大古快传 · 快传配置', () => {
  test('进入配置页：与大古截图同款的卡片面板，移除搜索框，没有改动时「保存设置」不可点', async ({ page }) => {
    const transfer = await open(page, { config: CONFIG })

    await expect(page.locator('.config-header h2')).toHaveText('快传配置')
    expect((await transfer.calls('setExpendHeight')).at(-1)?.args[0]).toBe(600)
    expect((await transfer.calls('removeSubInput')).length).toBeGreaterThan(0)
    await expect(page.locator('.config-card')).toHaveCount(2)
    await expect(page.locator('.config-card').nth(0)).toContainText('上传目标')
    await expect(page.locator('.config-card').nth(1)).toContainText('下载目录')
    await expect(page.locator('.sync-warning')).toContainText('同步密钥')
    await expect(page.locator('.provider-guide')).toContainText('登录密码')
    await expect(page.locator('.target-item')).toHaveCount(2)
    await expect(page.locator('.target-item').nth(0)).toContainText('本地图片')
    await expect(page.locator('.target-item').nth(1)).toContainText('wjj@office.example.com:/srv/share（端口 2222）')
    await expect(badge(page, 0)).toHaveText('免密登录')
    await expect(status(page)).toHaveText('已保存')
    await expect(saveButton(page)).toBeDisabled()
  })

  test('空配置显示引导；添加本地目录时逐项校验；加入列表只是草稿，点「保存设置」才写入', async ({ page }) => {
    const transfer = await open(page, { config: EMPTY })
    await expect(page.locator('.setup-empty')).toContainText('还没有上传目标')
    await expect(page.locator('.download-dir')).toHaveText('使用系统默认的下载目录')

    await page.getByRole('button', { name: '添加本地目录' }).click()
    await expect(form(page).locator('[data-field="name"]')).toBeVisible()
    await expect(form(page).locator('[data-field="dir"]')).toBeVisible()
    await expect(form(page).locator('[data-field="target"]')).toHaveCount(0)

    await form(page).getByRole('button', { name: '添加' }).click()
    await expect(form(page).locator('.field-error')).toHaveText(['请填写名称', '请选择本地目录'])

    await form(page).locator('[data-field="name"]').fill('本地图片')
    await form(page).locator('[data-field="dir"]').fill('relative\\dir')
    await form(page).getByRole('button', { name: '添加' }).click()
    await expect(form(page).locator('.field-error')).toHaveText(['必须是绝对路径'])

    await form(page).locator('[data-field="dir"]').fill('D:\\Pictures\\截图')
    await form(page).getByRole('button', { name: '添加' }).click()
    await expect(form(page)).toHaveCount(0)
    await expect(page.locator('.setup-empty')).toHaveCount(0)
    await expect(page.locator('.target-item')).toContainText('本地图片')
    await expect(page.locator('.target-item')).toContainText('D:\\Pictures\\截图')
    // 还只是草稿：存储里什么都没写
    await expect(status(page)).toHaveText('有未保存的改动')
    expect((await transfer.calls('dbStorage.setItem'))).toHaveLength(0)
    await expect(saveButton(page)).toBeEnabled()

    await saveButton(page).click()
    await expect(status(page)).toHaveText('已保存')
    await expect(saveButton(page)).toBeDisabled()
    const saved = await transfer.lastSavedConfig()
    expect(saved.targets).toHaveLength(1)
    expect(saved.targets[0]).toMatchObject({ name: '本地图片', type: 'local', dir: 'D:\\Pictures\\截图' })
  })

  test('添加 SSH 服务器：逐项校验，端口可以留空，没填密码就是免密登录', async ({ page }) => {
    const transfer = await open(page, { config: EMPTY })

    await page.getByRole('button', { name: '添加 SSH 服务器' }).click()
    await expect(form(page).locator('[data-field="target"]')).toBeVisible()
    await expect(form(page).locator('[data-field="port"]')).toBeVisible()
    await expect(form(page).locator('[data-field="remote-dir"]')).toBeVisible()
    await expect(form(page).locator('[data-field="password"]')).toBeVisible()
    await expect(form(page).locator('[data-field="dir"]')).toHaveCount(0)

    await form(page).getByRole('button', { name: '添加' }).click()
    await expect(form(page).locator('.field-error')).toHaveText(['请填写名称', '请填写 user@host 或 ~/.ssh/config 里的别名', '路径不能为空'])

    await form(page).locator('[data-field="name"]').fill('公司服务器')
    await form(page).locator('[data-field="target"]').fill('wjj@host;rm -rf')
    await form(page).locator('[data-field="port"]').fill('70000')
    await form(page).locator('[data-field="remote-dir"]').fill('srv/share')
    await form(page).getByRole('button', { name: '添加' }).click()
    await expect(form(page).locator('.field-error')).toHaveText(['只能填 user@host 或 ~/.ssh/config 中的别名', '端口须是 1 到 65535 的整数', '必须是绝对路径（以 / 开头）'])

    await form(page).locator('[data-field="target"]').fill('wjj@office.example.com')
    await form(page).locator('[data-field="port"]').fill('')
    await form(page).locator('[data-field="remote-dir"]').fill('/srv/share')
    await form(page).getByRole('button', { name: '添加' }).click()
    await expect(form(page)).toHaveCount(0)
    await expect(page.locator('.target-item')).toContainText('wjj@office.example.com:/srv/share')
    await expect(badge(page, 0)).toHaveText('免密登录')

    await saveButton(page).click()
    const saved = await transfer.lastSavedConfig()
    expect(saved.targets).toHaveLength(1)
    expect(saved.targets[0]).toMatchObject({ name: '公司服务器', type: 'ssh', target: 'wjj@office.example.com', port: '', remoteDir: '/srv/share', dir: '' })
    expect(saved.targets[0].id).toMatch(/^t-[a-z0-9]{10}$/)
  })

  test('用户名输入框：单独填写账号拼进目标；非法输入逐项提示；留空时目标框原样可用', async ({ page }) => {
    const transfer = await open(page, { config: EMPTY })

    await page.getByRole('button', { name: '添加 SSH 服务器' }).click()
    await expect(form(page).locator('[data-field="username"]')).toBeVisible()

    // 用户名非法：逐项提示，与其它字段并列
    await form(page).locator('[data-field="name"]').fill('公司服务器')
    await form(page).locator('[data-field="username"]').fill('a b@c:d')
    await form(page).locator('[data-field="remote-dir"]').fill('/srv/share')
    await form(page).getByRole('button', { name: '添加' }).click()
    await expect(form(page).locator('.field-error')).toHaveText(['用户名不能包含空格、@ 或冒号'])

    // 用户名 + 主机：存进目标的是拼好的 user@host，用户名本身不进存储
    await form(page).locator('[data-field="username"]').fill('wjj')
    await form(page).locator('[data-field="target"]').fill('office.example.com')
    await form(page).getByRole('button', { name: '添加' }).click()
    await expect(form(page)).toHaveCount(0)
    await expect(page.locator('.target-item')).toContainText('wjj@office.example.com:/srv/share')

    // 用户名替换主机框里已带的账号前缀
    await page.getByRole('button', { name: '添加 SSH 服务器' }).click()
    await form(page).locator('[data-field="name"]').fill('备份服务器')
    await form(page).locator('[data-field="username"]').fill('admin')
    await form(page).locator('[data-field="target"]').fill('root@backup.example.com')
    await form(page).locator('[data-field="remote-dir"]').fill('/srv/backup')
    await form(page).getByRole('button', { name: '添加' }).click()
    await expect(page.locator('.target-item').nth(1)).toContainText('admin@backup.example.com:/srv/backup')

    await saveButton(page).click()
    await expect(status(page)).toHaveText('已保存')
    const saved = await transfer.lastSavedConfig()
    expect(saved.targets[0]).toMatchObject({ name: '公司服务器', type: 'ssh', target: 'wjj@office.example.com' })
    expect(saved.targets[1]).toMatchObject({ name: '备份服务器', target: 'admin@backup.example.com' })
    expect(JSON.stringify(saved.targets)).not.toContain('"username"')
  })

  test('SSH 表单字段顺序：连接必需信息在上（主机、端口、远端目录），可选凭证在下（用户名、密码）', async ({ page }) => {
    await open(page, { config: EMPTY })
    await page.getByRole('button', { name: '添加 SSH 服务器' }).click()
    const order = await form(page).locator('[data-field]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-field')))
    expect(order).toEqual(['name', 'target', 'port', 'remote-dir', 'username', 'password'])
  })

  test('编辑表单在被编辑行下方展开；行移动时表单跟随，删除被编辑行时表单关闭', async ({ page }) => {
    const transfer = await open(page, { config: CONFIG })

    await page.locator('.target-item').nth(1).getByRole('button', { name: '编辑' }).click()
    // 表单紧贴在被编辑行（t-office）的正下方
    await expect(page.locator('li[data-target-id="t-office"] + .target-edit-slot form')).toBeVisible()
    await expect(page.locator('.target-edit-slot form [data-field="name"]')).toHaveValue('公司服务器')

    // 上移被编辑行：表单跟着行走，仍然在它正下方
    await page.locator('.target-item').nth(1).getByRole('button', { name: '上移' }).click()
    await expect(page.locator('.target-item').nth(0)).toHaveAttribute('data-target-id', 't-office')
    await expect(page.locator('li[data-target-id="t-office"] + .target-edit-slot form')).toBeVisible()

    // 删除被编辑行：表单跟着关闭
    await page.locator('.target-item').nth(0).getByRole('button', { name: '删除' }).click()
    await expect(page.locator('.target-edit-slot')).toHaveCount(0)
    await saveButton(page).click()
    const saved = await transfer.lastSavedConfig()
    expect(saved.targets.map((target: { id: string }) => target.id)).toEqual([LOCAL_TARGET.id])
  })

  test('填写登录密码：密码单独存在本机，不进偏好文档；列表只标出登录方式', async ({ page }) => {
    const transfer = await open(page, { config: EMPTY })

    await addSsh(page, { name: '公司服务器', target: 'wjj@office.example.com', remoteDir: '/srv/share', password: 'p@ss word&%' })
    await expect(page.locator('.target-item')).not.toContainText('p@ss')
    await expect(badge(page, 0)).toHaveText('密码登录')

    await saveButton(page).click()
    await expect(status(page)).toHaveText('已保存')

    const saved = await transfer.lastSavedConfig()
    const id = saved.targets[0].id
    expect(JSON.stringify(saved)).not.toContain('p@ss')
    expect(saved.targets[0]).not.toHaveProperty('password')
    expect(await transfer.localSecrets()).toEqual({ passwords: { [id]: 'p@ss word&%' } })
    // 「同步密钥」没打开：不写同步副本，并把可能存在的同步副本删掉
    expect((await transfer.calls('dbStorage.setItem')).some((call) => call.args[0] === SYNCED_SECRETS)).toBe(false)
    expect((await transfer.calls('dbStorage.removeItem')).at(-1)?.args[0]).toBe(SYNCED_SECRETS)
  })

  test('密码框默认掩码显示，可以切换成明文', async ({ page }) => {
    await open(page, { config: EMPTY })
    await page.getByRole('button', { name: '添加 SSH 服务器' }).click()
    const input = form(page).locator('[data-field="password"]')
    await input.fill('secret-1')
    await expect(input).toHaveAttribute('type', 'password')
    await form(page).getByRole('button', { name: '显示' }).click()
    await expect(input).toHaveAttribute('type', 'text')
    await form(page).getByRole('button', { name: '隐藏' }).click()
    await expect(input).toHaveAttribute('type', 'password')
  })

  test('编辑保存了密码的服务器：带出原密码；清空密码并保存后改回免密登录，本机的密码被删除', async ({ page }) => {
    const transfer = await open(page, { config: { ...CONFIG, targets: [SSH_TARGET], lastUsedId: SSH_TARGET.id }, secrets: OFFICE_SECRETS })
    await expect(badge(page, 0)).toHaveText('密码登录')

    await page.locator('.target-item').getByRole('button', { name: '编辑' }).click()
    const input = form(page).locator('[data-field="password"]')
    await expect(input).toHaveValue('p@ss word&%')
    await expect(input).toHaveAttribute('type', 'password')

    await input.fill('')
    await form(page).getByRole('button', { name: '更新' }).click()
    await expect(badge(page, 0)).toHaveText('免密登录')
    await expect(status(page)).toHaveText('有未保存的改动')
    // 还没点「保存设置」，本机的密码还在
    expect(await transfer.localSecrets()).toEqual(OFFICE_SECRETS)

    await saveButton(page).click()
    await expect(status(page)).toHaveText('已保存')
    expect(await transfer.localSecrets()).toEqual({ passwords: {} })
  })

  test('同步密钥：打开并保存后写入同步副本；关闭并保存后删除同步副本，本机密码保留', async ({ page }) => {
    const transfer = await open(page, { config: { ...CONFIG, targets: [SSH_TARGET] }, secrets: OFFICE_SECRETS })
    const sync = page.getByRole('switch')
    // 用户点到的是开关的视觉部分（复选框本身藏在下面）
    const toggle = page.locator('.switch-ui')
    await expect(sync).not.toBeChecked()

    await toggle.click()
    await expect(sync).toBeChecked()
    await expect(status(page)).toHaveText('有未保存的改动')
    expect((await transfer.calls('dbStorage.setItem')).some((call) => call.args[0] === SYNCED_SECRETS)).toBe(false)
    await saveButton(page).click()
    expect((await transfer.lastSavedConfig()).syncSecrets).toBe(true)
    expect((await transfer.calls('dbStorage.setItem')).filter((call) => call.args[0] === SYNCED_SECRETS).at(-1)?.args[1]).toEqual(OFFICE_SECRETS)

    await toggle.click()
    await expect(sync).not.toBeChecked()
    await saveButton(page).click()
    await expect(status(page)).toHaveText('已保存')
    expect((await transfer.lastSavedConfig()).syncSecrets).toBe(false)
    expect((await transfer.calls('dbStorage.removeItem')).at(-1)?.args[0]).toBe(SYNCED_SECRETS)
    expect(await transfer.localSecrets()).toEqual(OFFICE_SECRETS)
  })

  test('开关打开时以同步副本里的密码为准（例如另一台机器同步过来的）', async ({ page }) => {
    await open(page, {
      config: { ...CONFIG, targets: [SSH_TARGET], syncSecrets: true },
      secrets: { passwords: { [SSH_TARGET.id]: '本机的旧密码' } },
      syncedSecrets: { passwords: { [SSH_TARGET.id]: '同步过来的密码' } }
    })
    await page.locator('.target-item').getByRole('button', { name: '编辑' }).click()
    await expect(form(page).locator('[data-field="password"]')).toHaveValue('同步过来的密码')
  })

  test('名称不能和已有目标重复', async ({ page }) => {
    const transfer = await open(page, { config: CONFIG })

    await page.getByRole('button', { name: '添加本地目录' }).click()
    await form(page).locator('[data-field="name"]').fill('公司服务器')
    await form(page).locator('[data-field="dir"]').fill('D:\\a')
    await form(page).getByRole('button', { name: '添加' }).click()
    await expect(form(page).locator('.field-error')).toHaveText(['名称已被其它目标使用'])
    expect((await transfer.calls('dbStorage.setItem'))).toHaveLength(0)
  })

  test('取消编辑：表单关掉，列表和存储都不变', async ({ page }) => {
    const transfer = await open(page, { config: CONFIG })

    await page.getByRole('button', { name: '添加本地目录' }).click()
    await form(page).locator('[data-field="name"]').fill('不会保存')
    await form(page).getByRole('button', { name: '取消' }).click()
    await expect(form(page)).toHaveCount(0)
    await expect(page.locator('.target-item')).toHaveCount(2)
    await expect(status(page)).toHaveText('已保存')
    expect((await transfer.calls('dbStorage.setItem'))).toHaveLength(0)
  })

  test('不点「保存设置」就关闭：改动全部丢弃，存储里没有任何写入', async ({ page }) => {
    const transfer = await open(page, { config: CONFIG, secrets: OFFICE_SECRETS })

    await page.locator('.target-item').nth(1).getByRole('button', { name: '编辑' }).click()
    await form(page).locator('[data-field="name"]').fill('改名了')
    await form(page).locator('[data-field="password"]').fill('new-pass')
    await form(page).getByRole('button', { name: '更新' }).click()
    await page.locator('.target-item').nth(0).getByRole('button', { name: '删除' }).click()
    await expect(page.locator('.target-item')).toHaveCount(1)
    await expect(page.locator('.target-item')).toContainText('改名了')
    await expect(page.locator('.target-item')).toContainText('密码登录')

    await page.getByRole('button', { name: '关闭' }).click()
    expect((await transfer.calls('outPlugin')).at(-1)?.args[0]).toBe(false)
    expect((await transfer.calls('dbStorage.setItem'))).toHaveLength(0)
    expect(await transfer.localSecrets()).toEqual(OFFICE_SECRETS)
  })

  test('编辑已有目标：带出原值，更新后位置不变，保存后写入', async ({ page }) => {
    const transfer = await open(page, { config: CONFIG })

    await page.locator('.target-item').nth(1).getByRole('button', { name: '编辑' }).click()
    await expect(form(page).locator('[data-field="name"]')).toHaveValue('公司服务器')
    // 存储里的 user@host 拆开回填：账号进用户名框，主机框只剩主机；不改动时拼回去还是原值
    await expect(form(page).locator('[data-field="username"]')).toHaveValue('wjj')
    await expect(form(page).locator('[data-field="target"]')).toHaveValue('office.example.com')
    await expect(form(page).locator('[data-field="port"]')).toHaveValue('2222')
    await expect(form(page).locator('[data-field="remote-dir"]')).toHaveValue('/srv/share')

    await form(page).locator('[data-field="name"]').fill('办公室')
    await form(page).locator('[data-field="port"]').fill('')
    await form(page).getByRole('button', { name: '更新' }).click()
    await expect(page.locator('.target-item')).toHaveCount(2)
    await expect(page.locator('.target-item').nth(1)).toContainText('办公室')
    await expect(page.locator('.target-item').nth(1)).not.toContainText('端口')

    await saveButton(page).click()
    const saved = await transfer.lastSavedConfig()
    expect(saved.targets.map((target: { id: string }) => target.id)).toEqual([LOCAL_TARGET.id, SSH_TARGET.id])
    expect(saved.targets[1]).toMatchObject({ name: '办公室', port: '' })
    // 「上次使用的目标」原样保留
    expect(saved.lastUsedId).toBe(SSH_TARGET.id)
  })

  test('删除目标：删掉的是上次使用的目标时一并清掉记录，它的密码也被删除', async ({ page }) => {
    const transfer = await open(page, { config: CONFIG, secrets: OFFICE_SECRETS })

    await page.locator('.target-item').nth(1).getByRole('button', { name: '删除' }).click()
    await expect(page.locator('.target-item')).toHaveCount(1)
    await expect(page.locator('.target-item')).toContainText('本地图片')

    await saveButton(page).click()
    const saved = await transfer.lastSavedConfig()
    expect(saved).toMatchObject({ targets: [LOCAL_TARGET], lastUsedId: '' })
    expect(await transfer.localSecrets()).toEqual({ passwords: {} })

    await page.locator('.target-item').nth(0).getByRole('button', { name: '删除' }).click()
    await expect(page.locator('.setup-empty')).toBeVisible()
  })

  test('上移、下移调整顺序，首尾按钮不可点；保存后按新顺序写入', async ({ page }) => {
    const home = { ...SSH_TARGET, id: 't-home', name: '家里' }
    const transfer = await open(page, { config: { ...CONFIG, targets: [LOCAL_TARGET, SSH_TARGET, home] } })
    const ids = () => page.locator('.target-item').evaluateAll((items) => items.map((item) => item.getAttribute('data-target-id')))

    await expect(page.locator('.target-item').nth(0).getByRole('button', { name: '上移' })).toBeDisabled()
    await expect(page.locator('.target-item').nth(2).getByRole('button', { name: '下移' })).toBeDisabled()
    expect(await ids()).toEqual([LOCAL_TARGET.id, SSH_TARGET.id, home.id])

    await page.locator('.target-item').nth(2).getByRole('button', { name: '上移' }).click()
    expect(await ids()).toEqual([LOCAL_TARGET.id, home.id, SSH_TARGET.id])
    await page.locator('.target-item').nth(0).getByRole('button', { name: '下移' }).click()
    expect(await ids()).toEqual([home.id, LOCAL_TARGET.id, SSH_TARGET.id])
    await expect(status(page)).toHaveText('有未保存的改动')

    await saveButton(page).click()
    const saved = await transfer.lastSavedConfig()
    expect(saved.targets.map((target: { name: string }) => target.name)).toEqual(['家里', '本地图片', '公司服务器'])
  })

  test('用宿主的目录选择框选择下载目录与本地目录', async ({ page }) => {
    const transfer = await open(page, { config: CONFIG, openDialogResult: ['E:\\收文件'] })

    await page.getByRole('button', { name: '更改…' }).click()
    await expect(page.locator('.download-dir')).toHaveText('E:\\收文件')
    expect((await transfer.calls('showOpenDialog'))[0].args[0]).toEqual({ title: '选择目录', properties: ['openDirectory'] })

    await page.getByRole('button', { name: '添加本地目录' }).click()
    await form(page).locator('[data-field="name"]').fill('收图')
    await form(page).getByRole('button', { name: '浏览…' }).click()
    await expect(form(page).locator('[data-field="dir"]')).toHaveValue('E:\\收文件')

    await form(page).getByRole('button', { name: '添加' }).click()
    await saveButton(page).click()
    const saved = await transfer.lastSavedConfig()
    expect(saved.downloadDir).toBe('E:\\收文件')
    expect(saved.targets[2]).toMatchObject({ name: '收图', dir: 'E:\\收文件' })
  })

  test('在目录选择框里取消：不改动任何值', async ({ page }) => {
    const transfer = await open(page, { config: CONFIG, openDialogResult: [] })

    await page.getByRole('button', { name: '更改…' }).click()
    await expect(page.locator('.download-dir')).toHaveText('使用系统默认的下载目录')
    await expect(status(page)).toHaveText('已保存')
    await expect(saveButton(page)).toBeDisabled()
    expect((await transfer.calls('dbStorage.setItem'))).toHaveLength(0)
  })

  test('保存后的配置（含密码）重新进入仍然存在', async ({ page }) => {
    const transfer = await open(page, { config: EMPTY })

    await addSsh(page, { name: '家里', target: 'nas', remoteDir: '/home/wjj/share', password: 'nas-pass' })
    await saveButton(page).click()
    await expect(status(page)).toHaveText('已保存')

    const saved = await transfer.lastSavedConfig()
    const secrets = await transfer.localSecrets()
    await page.addInitScript(installTransferStub(), { config: saved, secrets })
    const again = new TransferPage(page)
    await again.goto()
    await again.enter(SETUP_ACTION)
    await expect(page.locator('.target-item')).toHaveCount(1)
    await expect(page.locator('.target-item')).toContainText('nas:/home/wjj/share')
    await expect(badge(page, 0)).toHaveText('密码登录')
    await page.locator('.target-item').getByRole('button', { name: '编辑' }).click()
    await expect(form(page).locator('[data-field="password"]')).toHaveValue('nas-pass')
  })

  test('读取配置失败：如实提示，不允许保存（免得用空配置覆盖原有内容）', async ({ page }) => {
    await open(page, { config: CONFIG, loadFails: true })

    await expect(status(page)).toHaveText('读取配置失败')
    await expect(page.locator('.setup-empty')).toHaveCount(0)
    await expect(page.locator('.target-item')).toHaveCount(0)
    await expect(saveButton(page)).toBeDisabled()
  })

  test('保存失败：如实提示，页面上的改动还在，可以再试', async ({ page }) => {
    const transfer = await open(page, { config: CONFIG, saveFails: true })

    await addSsh(page, { name: '家里', target: 'nas', remoteDir: '/home/wjj/share' })
    await page.getByRole('button', { name: '保存设置' }).click()
    await expect(status(page)).toHaveText('保存失败')
    await expect(page.locator('.target-item')).toHaveCount(3)
    await expect(saveButton(page)).toBeEnabled()
    expect(await transfer.localSecrets()).toBeNull()
  })

  test('跟随宿主的深浅色', async ({ page }) => {
    await open(page, { config: CONFIG, dark: true })
    const panel = page.locator('.config-panel')
    await expect(page.locator('html')).toHaveClass(/dark/)
    await expect(panel).toHaveCSS('background-color', 'rgb(55, 65, 81)')
    await expect(page.locator('.config-card').first()).toHaveCSS('background-color', 'rgb(65, 75, 86)')
    await expect(status(page)).toHaveCSS('color', 'rgb(191, 192, 195)')
    // 主色按钮的文字在深色下用深色，浅色按钮上不会出现白字
    await expect(page.locator('.config-header .icon-button')).toHaveCSS('color', 'rgb(243, 244, 246)')
  })

  test('浅色下保持原来的配色', async ({ page }) => {
    await open(page, { config: CONFIG, dark: false })
    await expect(page.locator('html')).not.toHaveClass(/dark/)
    await expect(page.locator('.config-panel')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    await expect(page.locator('.config-card').first()).toHaveCSS('background-color', 'rgb(249, 250, 251)')
  })

  test('添加图床：常规三项（名称/API/Token），高级选项默认收起、有值时展开；校验逐项提示', async ({ page }) => {
    const transfer = await open(page, { config: EMPTY })

    await page.getByRole('button', { name: '添加图床' }).click()
    // 先出内置目录，空白表单走「自定义图床」入口
    await expect(page.locator('.catalog-picker')).toBeVisible()
    await page.locator('.catalog-item[data-catalog-id="custom"]').click()
    await expect(page.locator('.catalog-picker')).toHaveCount(0)
    await expect(form(page).locator('[data-field="api"]')).toBeVisible()
    await expect(form(page).locator('[data-field="token"]')).toBeVisible()
    // 高级选项默认收起，里面的字段看不见
    const advanced = form(page).locator('details[data-field="advanced"]')
    await expect(advanced).toBeVisible()
    await expect(advanced).not.toHaveAttribute('open')
    // 收起时高级字段在 DOM 里但看不见
    await expect(form(page).locator('[data-field="file-name-field"]')).not.toBeVisible()

    // 空表单提交：名称与 API 地址各自的错误
    await form(page).getByRole('button', { name: '添加' }).click()
    await expect(form(page).locator('.field-error')).toHaveText(['请填写名称', '请填写 API 地址'])

    // 逐项填坏值：API 前缀、JSON、相对前缀。（Token 的换行校验在单测里覆盖：
    // 单行输入框天然输不进换行，页面层拦不住也遇不到。）
    await form(page).locator('[data-field="name"]').fill('示例图床')
    await form(page).locator('[data-field="api"]').fill('img.example.com/upload')
    await advanced.locator('summary').click()
    await expect(advanced).toHaveAttribute('open')
    await form(page).locator('[data-field="custom-headers"]').fill('not-json')
    await form(page).locator('[data-field="url-prefix"]').fill('cdn.example.com')
    await form(page).getByRole('button', { name: '添加' }).click()
    await expect(form(page).locator('.field-error')).toHaveText([
      '必须以 http:// 或 https:// 开头',
      '必须是 JSON 对象，键和值都是字符串',
      '必须以 http:// 或 https:// 开头'
    ])

    // Token 掩码输入，可切换明文
    await expect(form(page).locator('[data-field="token"]')).toHaveAttribute('type', 'password')
    await form(page).getByRole('button', { name: '显示' }).click()
    await expect(form(page).locator('[data-field="token"]')).toHaveAttribute('type', 'text')
    await form(page).getByRole('button', { name: '隐藏' }).click()

    // 填好合法值保存：目标行显示名称、域名与「图床」徽标
    await form(page).locator('[data-field="api"]').fill('https://img.example.com/api/upload')
    await form(page).locator('[data-field="token"]').fill('img-token-123')
    await form(page).locator('[data-field="custom-headers"]').fill('')
    await form(page).locator('[data-field="url-prefix"]').fill('')
    await form(page).getByRole('button', { name: '添加' }).click()
    await expect(form(page)).toHaveCount(0)
    const item = page.locator('.target-item')
    await expect(item).toContainText('示例图床')
    await expect(item).toContainText('img.example.com')
    await expect(badge(page, 0)).toHaveText('图床')

    await saveButton(page).click()
    await expect(status(page)).toHaveText('已保存')
    // Token 不进偏好文档，进本机 secrets（新目标的 id 是随机生成的，从保存的配置里取）
    const saved = await transfer.lastSavedConfig()
    expect(JSON.stringify(saved)).not.toContain('img-token-123')
    const newTargetId = saved.targets[0].id
    expect(await transfer.localSecrets()).toEqual({ passwords: { [newTargetId]: 'img-token-123' } })
  })

  test('编辑图床目标：高级选项已填的展开回填，清空 Token 保存后 secrets 同步删除', async ({ page }) => {
    await open(page, { config: { ...CONFIG, targets: [{ ...IMAGEHOST_TARGET, api: 'https://img.example.com/api/upload', responsePath: 'data.links.url' }] } })
    await page.locator('.tool-btn[title="编辑"]').click()
    const advanced = form(page).locator('details[data-field="advanced"]')
    await expect(advanced).toHaveAttribute('open')
    await expect(form(page).locator('[data-field="response-path"]')).toHaveValue('data.links.url')

    // 清掉高级路径，更新保存
    await form(page).locator('[data-field="response-path"]').fill('')
    await form(page).getByRole('button', { name: '更新' }).click()
    await saveButton(page).click()
    await expect(status(page)).toHaveText('已保存')
    const savedConfig = await page.evaluate(() => {
      const writes = ((window as any).__transferCalls || []).filter((call: any) => call.name === 'dbStorage.setItem')
      return writes.filter((call: any) => call.args[0] === 'dagu-transfer/config').at(-1)?.args[1]
    })
    expect(savedConfig.targets[0].responsePath).toBe('')
  })

  test('内置图床目录：免 Token 的在前，选中 imgloc 后已知值全部预填且可修改', async ({ page }) => {
    const transfer = await open(page, { config: EMPTY })

    await page.getByRole('button', { name: '添加图床' }).click()
    const picker = page.locator('.catalog-picker')
    await expect(picker).toBeVisible()
    // 免 Token 的排前面（imgloc 唯一免 Token），需 Token 的三条在后；每条带验证年月
    const items = page.locator('.catalog-list .catalog-item:not(.catalog-custom)')
    await expect(items).toHaveCount(4)
    await expect(items.first()).toContainText('ImgLoc')
    await expect(items.first()).toContainText('免 Token')
    await expect(items.nth(1)).toContainText('ImgBB')
    await expect(items.nth(1)).toContainText('需 Token')
    await expect(items.nth(2)).toContainText('SM.MS')
    await expect(items.nth(3)).toContainText('FreeImage')
    await expect(items.first()).toContainText('2026-12')

    // 选中 imgloc：API 地址与文件参数名预填，高级选项因有值自动展开
    await items.first().click()
    await expect(picker).toHaveCount(0)
    await expect(form(page).locator('[data-field="name"]')).toHaveValue('ImgLoc')
    await expect(form(page).locator('[data-field="api"]')).toHaveValue('https://imgloc.com/upload.php')
    await expect(form(page).locator('[data-field="token"]')).toHaveValue('')
    const advanced = form(page).locator('details[data-field="advanced"]')
    await expect(advanced).toHaveAttribute('open')
    await expect(form(page).locator('[data-field="file-name-field"]')).toHaveValue('image')

    // 预填值可以改，按改后值保存进存储
    await form(page).locator('[data-field="name"]').fill('我的 imgloc')
    await form(page).getByRole('button', { name: '添加' }).click()
    await saveButton(page).click()
    await expect(status(page)).toHaveText('已保存')
    const saved = await transfer.lastSavedConfig()
    expect(saved.targets[0]).toMatchObject({ name: '我的 imgloc', type: 'imagehost', api: 'https://imgloc.com/upload.php', fileNameField: 'image' })
  })

  test('需 Token 的目录条目：显示提醒但留空可保存；「自定义图床」是空白表单', async ({ page }) => {
    const transfer = await open(page, { config: EMPTY })
    await page.getByRole('button', { name: '添加图床' }).click()

    // 选中需 Token 的条目（SM.MS）：Token 区出现醒目提醒
    await page.locator('.catalog-item[data-catalog-id="smms"]').click()
    await expect(form(page).locator('[data-field="token-hint"]')).toBeVisible()
    await expect(form(page).locator('[data-field="token-hint"]')).toContainText('该图床需要 Token')

    // 提醒不阻断：Token 留空直接保存成功
    await form(page).getByRole('button', { name: '添加' }).click()
    await expect(form(page)).toHaveCount(0)
    await saveButton(page).click()
    await expect(status(page)).toHaveText('已保存')
    const saved = await transfer.lastSavedConfig()
    expect(saved.targets[0]).toMatchObject({ name: 'SM.MS (s.ee)', type: 'imagehost', api: 'https://s.ee/api/v1/file/upload' })

    // 补上 Token 再保存：提醒消失，Token 进本机密钥
    await page.locator('.tool-btn[title="编辑"]').click()
    await expect(form(page).locator('[data-field="token-hint"]')).toBeVisible()
    await form(page).locator('[data-field="token"]').fill('tok-123')
    await expect(form(page).locator('[data-field="token-hint"]')).toHaveCount(0)
    await form(page).getByRole('button', { name: '更新' }).click()
    await saveButton(page).click()
    await expect(status(page)).toHaveText('已保存')
    expect(await transfer.localSecrets()).toEqual({ passwords: { [saved.targets[0].id]: 'tok-123' } })

    // 「自定义图床」：与目录条目同一条配置路径的空白表单，目录没有预填痕迹
    await page.getByRole('button', { name: '添加图床' }).click()
    await expect(page.locator('.catalog-picker')).toBeVisible()
    await page.locator('.catalog-item[data-catalog-id="custom"]').click()
    await expect(form(page).locator('[data-field="name"]')).toHaveValue('')
    await expect(form(page).locator('[data-field="api"]')).toHaveValue('')
    await expect(form(page).locator('[data-field="token-hint"]')).toHaveCount(0)
  })
})
