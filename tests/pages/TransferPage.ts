import { expect, type Locator, type Page } from '@playwright/test'
import { transferServerUrl } from '../fixtures/servers'

export type TransferCall = { name: string; args: any[] }

export const SHARE_NAME = '截图-20261124-090507-abc123.png'
// 与 shared/dagu-transfer-shared.cjs 的 encodeShareToken 结果一致
export const SHARE_TOKEN = `dagu-transfer-share:${encodeURIComponent(SHARE_NAME)}`
export const AUTH_FAILED = { code: 255, stderr: 'admin@10.0.0.5: Permission denied (publickey).' }
export const PASSWORD_DENIED = { code: 255, stderr: 'wjj@office.example.com: Permission denied (publickey,password).' }
// 按保存的密码登录时 scp 的选项（实测得出：允许询问密码、不试公钥、只试一次）
export const PASSWORD_OPTIONS = [
  '-o', 'StrictHostKeyChecking=accept-new',
  '-o', 'PubkeyAuthentication=no',
  '-o', 'PreferredAuthentications=password,keyboard-interactive',
  '-o', 'NumberOfPasswordPrompts=1'
]

export const SSH_TARGET = {
  id: 't-office',
  name: '公司服务器',
  type: 'ssh',
  dir: '',
  target: 'wjj@office.example.com',
  port: '2222',
  remoteDir: '/srv/share'
}

export const LOCAL_TARGET = {
  id: 't-local',
  name: '本地图片',
  type: 'local',
  dir: 'D:\\Pictures\\截图',
  target: '',
  port: '',
  remoteDir: ''
}

export const NAS_TARGET = {
  id: 't-home',
  name: '家里的NAS',
  type: 'ssh',
  dir: '',
  target: 'nas',
  port: '',
  remoteDir: '/home/wjj/share'
}

// 与单测 fakes.js 的 IMAGEHOST_TARGET 同一个 id；api 指向 E2E 里起的假图床
export const IMAGEHOST_TARGET = {
  id: 't-img',
  name: '示例图床',
  type: 'imagehost',
  dir: '',
  target: '',
  port: '',
  remoteDir: '',
  api: '',
  token: '',
  fileNameField: '',
  customHeaders: '',
  responsePath: '',
  urlPrefix: ''
}

export const NO_PASTED_PATH = '没有读到粘贴的内容：请先复制远端路径，粘贴后回车，或直接输入'

export type TransferStubSettings = {
  config?: object
  // 本机保存的登录密码：{ passwords: { 目标 id: 密码 } }
  secrets?: object
  // 「同步密钥」开关打开时写在 dbStorage 里的同步副本
  syncedSecrets?: object
  // 依次作为每次 scp 的结果；用完后一直重复最后一个
  scp?: Array<'ok' | { code: number; stderr: string }>
  prepare?: object
  downloadsDir?: string
  dark?: boolean
  openDialogResult?: string[]
  // 模拟读取配置失败
  loadFails?: boolean
  // 模拟写入配置失败
  saveFails?: boolean
}

// 大古快传页面的宿主与 Node 侧替身：记录调用，结果可按用例配置。
// 必须在页面脚本执行前注入（page.addInitScript），与真实环境里 preload 先于页面运行一致。
// 搜索框的替身按 ZTools 3.2.0 启动器的真实行为来写（见宿主搜索框组件的 handlePaste）：
//  - 输入框为空时粘贴文本，内容只变成旁边的一个标签，不进输入框，也不通知插件；
//  - 输入框里有文字、或有选中内容时，粘贴的文字被插入或替换选中内容，然后通知插件；
//  - 插件的 setSubInputValue 会立刻设置输入框的内容，宿主再把这段文字回传给插件。
export function installTransferStub() {
  return (settings: TransferStubSettings = {}) => {
    const calls: TransferCall[] = []
    const record = (name: string, ...args: any[]) => {
      calls.push({ name, args })
    }
    const values = new Map<string, any>()
    if (settings.config) values.set('dagu-transfer/config', settings.config)
    if (settings.syncedSecrets) values.set('dagu-transfer/secrets', settings.syncedSecrets)
    // 与真实宿主一致：插件自己的 localStorage 只在本机，不随备份同步
    if (settings.secrets) localStorage.setItem('dagu-transfer.secrets', JSON.stringify(settings.secrets))

    type SubInput = { callback: (details: { text: string }) => void; placeholder: string; value: string; selected: boolean }
    const state: {
      subInput: SubInput | null
      pastedChip: string
      clipboard: Array<{ type: string; content: string }>
      typeText: (text: string) => void
      pasteText: (text: string) => void
    } = { subInput: null, pastedChip: '', clipboard: [], typeText: () => {}, pasteText: () => {} }

    const subInput = (): SubInput => {
      if (!state.subInput) throw new Error('搜索框当前没有注册给插件')
      return state.subInput
    }

    // 相当于用户在搜索框里输入：选中内容被替换，否则追加到末尾。
    state.typeText = (text: string) => {
      const box = subInput()
      box.value = box.selected ? text : box.value + text
      box.selected = false
      box.callback({ text: box.value })
    }

    // 相当于用户在搜索框里按 Ctrl+V。
    state.pasteText = (text: string) => {
      const box = subInput()
      if (box.value.trim() === '') {
        state.pastedChip = text
        record('pastedChip', text)
        return
      }
      state.typeText(text)
    }

    const host: any = {
      getPath: (name: string) => settings.downloadsDir || 'D:\\Downloads',
      copyText: (text: string) => record('copyText', text),
      showNotification: async (body: string) => {
        record('showNotification', body)
      },
      hideMainWindow: async () => {
        record('hideMainWindow')
      },
      outPlugin: async (isKill: boolean) => {
        record('outPlugin', isKill)
      },
      shellShowItemInFolder: (filePath: string) => record('shellShowItemInFolder', filePath),
      showOpenDialog: (options: any) => {
        record('showOpenDialog', options)
        return settings.openDialogResult || []
      },
      getThemeInfo: () => ({ isDark: Boolean(settings.dark) }),
      onThemeChange: () => {},
      setExpendHeight: (height: number) => record('setExpendHeight', height),
      setSubInput: (callback: (details: { text: string }) => void, placeholder: string) => {
        // 与宿主一致：重新注册不会清空输入框里已有的文字
        const previous = state.subInput
        state.subInput = { callback, placeholder, value: previous ? previous.value : '', selected: false }
        record('setSubInput', placeholder)
      },
      // 与宿主一致：设置搜索框的值会立刻生效，宿主随后把这段文字回传给插件，并聚焦搜索框
      setSubInputValue: async (text: string) => {
        record('setSubInputValue', text)
        const box = state.subInput
        if (box) {
          box.value = text
          box.selected = false
          box.callback({ text })
        }
      },
      // 与宿主一致：让搜索框获得焦点并全选
      subInputSelect: () => {
        if (state.subInput) state.subInput.selected = true
        record('subInputSelect')
        return true
      },
      removeSubInput: async () => {
        state.subInput = null
        record('removeSubInput')
      },
      clipboard: {
        getHistory: async (page: number, pageSize: number) => {
          record('clipboard.getHistory', { page, pageSize })
          const items = state.clipboard.slice((page - 1) * pageSize, page * pageSize)
          return { items, total: state.clipboard.length }
        }
      },
      onPluginOut: (callback: () => void) => {
        host.pluginOut = callback
      },
      onPluginEnter: (callback: (action: any) => void) => {
        host.pluginEnter = callback
      },
      dbStorage: {
        getItem: (key: string) => {
          record('dbStorage.getItem', key)
          if (settings.loadFails) throw new Error('storage unavailable')
          return values.get(key) ?? null
        },
        setItem: (key: string, value: any) => {
          record('dbStorage.setItem', key, value)
          if (settings.saveFails) throw new Error('storage unavailable')
          values.set(key, value)
        },
        removeItem: (key: string) => {
          record('dbStorage.removeItem', key)
          values.delete(key)
        }
      }
    }

    const scpResults = settings.scp || ['ok']
    let scpRuns = 0
    const services: any = {
      // 与真实实现同一条规则：已是唯一命名的原样返回，否则追加固定后缀
      uniqueName: (fileName: string, options: { force?: boolean } = {}) => {
        record('uniqueName', fileName)
        if (!options.force && /.+-\d{8}-\d{6}-[a-z0-9]{6}\.[a-z0-9]{1,5}$/.test(fileName)) return fileName
        const dot = fileName.lastIndexOf('.')
        const suffix = '-20261124-090507-aaaaaa'
        return dot > 0 ? `${fileName.slice(0, dot)}${suffix}${fileName.slice(dot)}` : `${fileName}${suffix}`
      },
      cleanPath: (text: string) => {
        const value = String(text ?? '').trim()
        const first = value[0]
        return (first === '"' || first === "'") && value.length > 1 && value.endsWith(first) ? value.slice(1, -1).trim() : value
      },
      fileExists: () => false,
      copyFile: (request: any) => {
        record('copyFile', request)
        return { ok: true, path: `${request.targetDir}\\${request.fileName}`, name: request.fileName }
      },
      prepareShareSource: (action: any) => {
        record('prepareShareSource', action)
        if (settings.prepare) return settings.prepare
        // 与真实服务一致：只有大古截图的 token（regex / over）或图片、文件输入才带得来文件
        if (!['regex', 'over', 'img', 'files'].includes(action?.type)) return { ok: false, reason: 'no-input' }
        // 初始化脚本在页面里执行，不能引用模块作用域的常量，只能写字面量（与 SHARE_NAME 相同）
        const shareName = '截图-20261124-090507-abc123.png'
        return { ok: true, path: `C:\\Temp\\dagu-transfer\\${shareName}`, name: shareName, temporary: true }
      },
      discardShareSource: (request: any) => {
        record('discardShareSource', request)
        return true
      },
      defaultDownloadDir: () => 'D:\\Downloads',
      runScp: async (request: any) => {
        record('runScp', request)
        const outcome = scpResults[Math.min(scpRuns, scpResults.length - 1)]
        scpRuns += 1
        return outcome === 'ok' ? { ok: true, reason: '', code: 0, stderr: '' } : { ok: false, reason: 'exit', ...outcome }
      },
      // 图床上传：请求由页面侧构造，这里与真实服务一样「把请求发出去、带回状态码与响应正文」。
      // 真实实现走 Node 的 http 模块（不受 CORS 约束）；替身用页面 fetch 打同一个回环服务，
      // 假图床返回 CORS 头后行为等价。超时不在这里模拟，真实超时由 services.test.js 覆盖。
      uploadImage: async (request: any) => {
        record('uploadImage', request)
        try {
          const form = new FormData()
          form.append(request.fileField || 'file', new Blob([new Uint8Array([1, 2, 3])]), request.fileName || 'file.png')
          const response = await fetch(request.url, { method: 'POST', headers: request.headers || {}, body: form })
          return { ok: response.ok, reason: '', status: response.status, body: await response.text() }
        } catch (error) {
          return { ok: false, reason: 'network', status: null, body: '', message: String(error) }
        }
      }
    }

    ;(window as any).ztools = host
    ;(window as any).__daguTransfer = services
    ;(window as any).__transferCalls = calls
    ;(window as any).__transferState = state
  }
}

export class TransferPage {
  readonly page: Page
  readonly status: Locator
  readonly rows: Locator
  readonly activeRow: Locator

  constructor(page: Page) {
    this.page = page
    this.status = page.locator('.transfer-status')
    this.rows = page.locator('.transfer-row')
    this.activeRow = page.locator('.transfer-row.active')
  }

  async goto() {
    await this.page.goto(`${transferServerUrl}/index.html`)
    await this.page.waitForFunction(() => typeof (window as any).ztools?.pluginEnter === 'function')
  }

  // 相当于宿主把用户带进插件的某个功能
  async enter(action: Record<string, unknown>) {
    await this.page.evaluate((value) => (window as any).ztools.pluginEnter(value), action)
  }

  // 相当于用户全选搜索框后输入：搜索框的内容变成这段文字
  async search(text: string) {
    await this.page.evaluate(() => (window as any).ztools.subInputSelect())
    await this.page.evaluate((value) => (window as any).__transferState.typeText(value), text)
  }

  // 相当于用户把光标移到末尾后继续输入
  async appendSearch(text: string) {
    await this.page.evaluate((value) => (window as any).__transferState.typeText(value), text)
  }

  // 相当于用户在启动器搜索框里按 Ctrl+V。能粘贴的前提是之前复制过，所以内容同时进入剪贴板历史。
  async pasteInSearch(text: string) {
    await this.copyToClipboard(text)
    await this.page.evaluate((value) => (window as any).__transferState.pasteText(value), text)
  }

  // 相当于用户在此之前复制了一段文本：剪贴板历史里最新的一条
  async copyToClipboard(text: string) {
    await this.page.evaluate((value) => {
      ;(window as any).__transferState.clipboard.unshift({ type: 'text', content: value })
    }, text)
  }

  searchBox() {
    return this.page.evaluate(() => {
      const box = (window as any).__transferState.subInput
      return box ? { placeholder: box.placeholder, value: box.value, selected: box.selected } : null
    })
  }

  // 行标题的纯文本（不含行内徽标——徽标是「图床」这类标签，不属于名字）
  titles() {
    return this.rows
      .locator('.transfer-row-title')
      .evaluateAll((nodes) => nodes.map((node) => (node.childNodes[0]?.textContent ?? '').trim()))
  }

  // 本机保存的登录密码（插件 localStorage 里的 dagu-transfer.secrets）
  localSecrets(): Promise<any> {
    return this.page.evaluate(() => JSON.parse(localStorage.getItem('dagu-transfer.secrets') ?? 'null'))
  }

  // 最近一次写进 dbStorage 的偏好文档
  async lastSavedConfig(): Promise<any> {
    const writes = await this.calls('dbStorage.setItem')
    return writes.filter((call) => call.args[0] === 'dagu-transfer/config').at(-1)?.args[1]
  }

  calls(name?: string): Promise<TransferCall[]> {
    return this.page.evaluate((wanted) => {
      const calls: TransferCall[] = (window as any).__transferCalls || []
      return wanted ? calls.filter((call) => call.name === wanted) : calls
    }, name)
  }

  async expectCallCount(name: string, count: number) {
    await expect.poll(async () => (await this.calls(name)).length).toBe(count)
  }
}
