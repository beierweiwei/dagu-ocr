// 流程测试用的替身：只记录调用，不触碰真实文件、进程或宿主。
import path from 'node:path';
import handoff from '../../shared/dagu-transfer-shared.cjs';
import { normalizeConfig, pickPasswords, withPasswords } from '../../transfer/src/core/targets.js';
import { createShareFlow } from '../../transfer/src/flows/share-flow.js';
import { createDownloadFlow } from '../../transfer/src/flows/download-flow.js';

// 2026-11-24 09:05:07
const NOW = () => new Date(2026, 10, 24, 9, 5, 7);
const zero = () => 0;

export const SHARE_NAME = '截图-20261124-090507-abc123.png';
export const SHARE_PATH = path.win32.join('C:', 'Temp', 'dagu-transfer', SHARE_NAME);
export const SHARE_TOKEN = handoff.encodeShareToken(SHARE_NAME);

export const TARGETS = Object.freeze([
  { id: 't-local', name: '本地图片', type: 'local', dir: 'D:\\Pictures\\截图', target: '', port: '', remoteDir: '' },
  { id: 't-office', name: '公司服务器', type: 'ssh', dir: '', target: 'wjj@office.example.com', port: '2222', remoteDir: '/srv/share' },
  { id: 't-home', name: '家里的NAS', type: 'ssh', dir: '', target: 'nas', port: '', remoteDir: '/home/wjj/share' }
]);

export const CONFIG_BASE = Object.freeze({ targets: TARGETS, downloadDir: '', lastUsedId: '', syncSecrets: false });

export const LOCAL_TARGET = TARGETS[0];

// 图床目标独立给出，需要它的用例用 TARGETS_WITH_IMAGEHOST 组合成完整配置。
export const IMAGEHOST_TARGET = Object.freeze({
  id: 't-img', name: '示例图床', type: 'imagehost', dir: '', target: '', port: '', remoteDir: '',
  api: 'https://img.example.com/api/upload', token: '', fileNameField: '', customHeaders: '', responsePath: '', urlPrefix: ''
});

export const TARGETS_WITH_IMAGEHOST = Object.freeze([...TARGETS, IMAGEHOST_TARGET]);

// 「示例图床」保存了 Token，其余目标不变。
export const CONFIG_WITH_TOKEN = Object.freeze({
  ...CONFIG_BASE,
  targets: TARGETS_WITH_IMAGEHOST.map((target) => (target.id === 't-img' ? { ...target, token: 'img-token-123' } : target))
});

// 图床上传的典型返回：兰空风格的 data.links.url。
export const IMAGEHOST_OK_BODY = JSON.stringify({ code: 200, data: { links: { url: 'https://img.example.com/i/abc.png' } } });

// 「公司服务器」保存了登录密码，其余目标不变。
export const CONFIG_WITH_PASSWORD = Object.freeze({
  ...CONFIG_BASE,
  targets: TARGETS.map((target) => (target.id === 't-office' ? { ...target, password: 'p@ss' } : target))
});

// 密码登录时 scp 的选项（实测得出：允许询问密码、不试公钥、只试一次）。
export const PASSWORD_OPTIONS = Object.freeze([
  '-o', 'StrictHostKeyChecking=accept-new',
  '-o', 'PubkeyAuthentication=no',
  '-o', 'PreferredAuthentications=password,keyboard-interactive',
  '-o', 'NumberOfPasswordPrompts=1'
]);

export const AUTH_FAILED = { ok: false, reason: 'exit', code: 255, stderr: 'admin@10.0.0.5: Permission denied (publickey).' };
export const PASSWORD_DENIED = { ok: false, reason: 'exit', code: 255, stderr: 'wjj@office.example.com: Permission denied (publickey,password).' };
export const PASSWORD_NOT_ALLOWED = { ok: false, reason: 'exit', code: 255, stderr: 'wjj@office.example.com: Permission denied (publickey).' };

export function createFakeServices(overrides = {}) {
  const calls = [];
  const record = (name, payload) => calls.push({ name, payload });
  return {
    calls,
    uniqueName: (fileName, options = {}) => handoff.uniqueFileName(fileName, { now: NOW(), random: zero, force: options.force }),
    cleanPath: (text) => handoff.unquotePath(text),
    fileExists: () => false,
    copyFile: (request) => {
      record('copyFile', request);
      return { ok: true, path: path.win32.join(request.targetDir, request.fileName), name: request.fileName };
    },
    prepareShareSource: (action) => {
      record('prepareShareSource', action);
      return { ok: true, path: SHARE_PATH, name: SHARE_NAME, temporary: true };
    },
    discardShareSource: (request) => {
      record('discardShareSource', request);
      return true;
    },
    runScp: async (request) => {
      record('runScp', request);
      return { ok: true, reason: '', code: 0, stderr: '' };
    },
    // 默认成功并返回兰空风格的地址；用例里用 uploadImage 覆盖成失败结果。
    uploadImage: async (request) => {
      record('uploadImage', request);
      return { ok: true, reason: '', status: 200, body: IMAGEHOST_OK_BODY };
    },
    defaultDownloadDir: () => 'D:\\Downloads',
    ...overrides
  };
}

export function createFakeHost(overrides = {}) {
  const calls = [];
  const record = (name, ...args) => {
    calls.push({ name, args });
  };
  return {
    calls,
    copyText: (text) => record('copyText', text),
    showNotification: async (body) => {
      record('showNotification', body);
      return true;
    },
    hideMainWindow: async () => {
      record('hideMainWindow');
      return true;
    },
    outPlugin: async (isKill) => {
      record('outPlugin', isKill);
      return true;
    },
    shellShowItemInFolder: (filePath) => record('shellShowItemInFolder', filePath),
    getPath: () => 'D:\\Downloads',
    // 让启动器把搜索框里的文字整段选中
    subInputSelect: () => {
      record('subInputSelect');
      return true;
    },
    // 宿主的剪贴板历史；默认是空的，用例里可以换成自己的实现
    clipboard: {
      getHistory: async (page, pageSize) => {
        record('clipboard.getHistory', { page, pageSize });
        return { items: [], total: 0 };
      }
    },
    ...overrides
  };
}

// 让宿主替本的剪贴板历史里有一条文本记录。
export function withClipboardText(host, content) {
  host.clipboard = {
    getHistory: async (page, pageSize) => {
      host.calls.push({ name: 'clipboard.getHistory', payload: { page, pageSize } });
      return { items: [{ type: 'text', content }], total: 1 };
    }
  };
}

// 与真实存储一致：偏好读出来一定是归一化之后的配置，密码单独存放并并回各个 SSH 目标；
// save 只写偏好（不动密码），saveSettings 才连同密码一起写。
export function createFakeConfigStore(initial) {
  let preferences = normalizeConfig(initial);
  let passwords = pickPasswords(initial);
  return {
    load: async () => structuredClone(withPasswords(preferences, passwords)),
    save: async (next) => {
      preferences = normalizeConfig(next);
      return true;
    },
    saveSettings: async (next) => {
      preferences = normalizeConfig(next);
      passwords = pickPasswords(next);
      return true;
    },
    get current() {
      return structuredClone(withPasswords(preferences, passwords));
    }
  };
}

// 把替身接进两个流程。opened 记录「打开配置」被调用了几次。
export function setupWorld(config = CONFIG_BASE, servicesOverrides = {}, hostOverrides = {}) {
  const services = createFakeServices(servicesOverrides);
  const host = createFakeHost(hostOverrides);
  const opened = [];
  const configStore = createFakeConfigStore(config);
  const deps = { services, host, configStore, openSetup: () => opened.push('setup') };
  return {
    services,
    host,
    opened,
    configStore,
    shareFlow: createShareFlow(deps),
    downloadFlow: createDownloadFlow(deps)
  };
}

export const called = (subject, name) => subject.calls.filter((call) => call.name === name);

export const titles = (flow) => flow.state.rows.map((row) => row.title);

// 让替身的 scp 第一次失败、之后成功：用来验证「失败保留、回车重试」。返回读取尝试次数的函数。
export function flakyScp(services, first) {
  let attempts = 0;
  services.runScp = async (request) => {
    services.calls.push({ name: 'runScp', payload: request });
    attempts += 1;
    return attempts === 1 ? first : { ok: true, reason: '', code: 0, stderr: '' };
  };
  return () => attempts;
}
