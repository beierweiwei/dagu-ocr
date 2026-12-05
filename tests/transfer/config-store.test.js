import { describe, expect, it, vi } from 'vitest';
import { CONFIG_KEY, SECRET_KEYS, createConfigStore } from '../../transfer/src/core/config-store.js';
import { createKvStore } from '../../plugin/src/core/kv.js';
import { pickPasswords, targetAuthLabel, withPasswords } from '../../transfer/src/core/targets.js';
import { createShareFlow } from '../../transfer/src/flows/share-flow.js';
import { TARGETS, createFakeHost, createFakeServices } from './fakes.js';

const createDbStorage = () => {
  const values = new Map();
  return {
    values,
    getItem: vi.fn(async (key) => values.get(key) ?? null),
    setItem: vi.fn(async (key, value) => values.set(key, value)),
    removeItem: vi.fn(async (key) => values.delete(key))
  };
};

const createLocalStorage = () => {
  const values = new Map();
  return {
    values,
    getItem: vi.fn((key) => values.get(key) ?? null),
    setItem: vi.fn((key, value) => values.set(key, value))
  };
};

const RAW_CONFIG = { targets: TARGETS, downloadDir: 'D:\\Downloads', lastUsedId: 't-home', syncSecrets: false };
const OFFICE = TARGETS.find((target) => target.id === 't-office');
const withPassword = {
  ...RAW_CONFIG,
  targets: [{ ...OFFICE, password: 'p@ss word&%' }, ...TARGETS.filter((target) => target.id !== 't-office')]
};
const IMG = { id: 't-img', name: '示例图床', type: 'imagehost', api: 'https://img.example.com/api/upload' };
const localSecrets = (localStorage) => JSON.parse(localStorage.values.get(SECRET_KEYS.local) ?? 'null');

describe('大古快传的配置存取', () => {
  it('有 dbStorage 时偏好读写 dbStorage，存成一个文档', async () => {
    const dbStorage = createDbStorage();
    const store = createConfigStore({ kv: createKvStore({ win: { ztools: { dbStorage } } }) });
    await store.save(RAW_CONFIG);
    expect(dbStorage.setItem).toHaveBeenCalledWith(CONFIG_KEY, RAW_CONFIG);
    expect(await store.load()).toEqual(RAW_CONFIG);
  });

  it('宿主没有 dbStorage 时退回本地存储', async () => {
    const localStorage = createLocalStorage();
    const store = createConfigStore({ kv: createKvStore({ win: {}, localStorage }) });
    await store.save(RAW_CONFIG);
    expect(JSON.parse(localStorage.setItem.mock.calls[0][1])).toEqual(RAW_CONFIG);
    expect(await store.load()).toEqual(RAW_CONFIG);
  });

  it('dbStorage 里还没有数据时，回退读取本地存储里的配置', async () => {
    const dbStorage = createDbStorage();
    const localStorage = createLocalStorage();
    localStorage.values.set(CONFIG_KEY, JSON.stringify({ downloadDir: 'E:\\收文件' }));
    const store = createConfigStore({ kv: createKvStore({ win: { ztools: { dbStorage } }, localStorage }) });
    expect(await store.load()).toEqual({ targets: [], downloadDir: 'E:\\收文件', lastUsedId: '', syncSecrets: false });
  });

  it('读出来的一定是归一化之后的配置', async () => {
    const dbStorage = createDbStorage();
    dbStorage.values.set(CONFIG_KEY, { targets: [{ name: '坏的', type: 'ssh' }], downloadDir: ' E:\\收文件 ' });
    const store = createConfigStore({ kv: createKvStore({ win: { ztools: { dbStorage } } }) });
    expect(await store.load()).toEqual({ targets: [], downloadDir: 'E:\\收文件', lastUsedId: '', syncSecrets: false });
  });
});

describe('登录密码的保存（与大古截图的密钥同一套规则）', () => {
  it('「保存设置」把密码单独存进本机存储，偏好文档里没有密码', async () => {
    const dbStorage = createDbStorage();
    const localStorage = createLocalStorage();
    const store = createConfigStore({ kv: createKvStore({ win: { ztools: { dbStorage } }, localStorage }) });

    await store.saveSettings(withPassword);

    const preferences = dbStorage.setItem.mock.calls.find(([key]) => key === CONFIG_KEY)?.[1];
    expect(JSON.stringify(preferences)).not.toContain('p@ss');
    expect(localSecrets(localStorage)).toEqual({ passwords: { 't-office': 'p@ss word&%' } });
    // 开关没打开：不写同步副本，并把可能存在的同步副本删掉
    expect(dbStorage.setItem).not.toHaveBeenCalledWith(SECRET_KEYS.synced, expect.anything());
    expect(dbStorage.removeItem).toHaveBeenCalledWith(SECRET_KEYS.synced);

    const loaded = await store.load();
    expect(loaded.targets.find((target) => target.id === 't-office').password).toBe('p@ss word&%');
    expect(loaded.targets.find((target) => target.id === 't-home').password).toBeUndefined();
  });

  it('打开「同步密钥」后写入同步副本；关闭后删除同步副本，本机密码保留', async () => {
    const dbStorage = createDbStorage();
    const localStorage = createLocalStorage();
    const store = createConfigStore({ kv: createKvStore({ win: { ztools: { dbStorage } }, localStorage }) });

    await store.saveSettings({ ...withPassword, syncSecrets: true });
    expect(dbStorage.setItem).toHaveBeenCalledWith(SECRET_KEYS.synced, { passwords: { 't-office': 'p@ss word&%' } });
    expect(dbStorage.setItem).toHaveBeenCalledWith(CONFIG_KEY, expect.objectContaining({ syncSecrets: true }));

    await store.saveSettings({ ...withPassword, syncSecrets: false });
    expect(dbStorage.removeItem).toHaveBeenLastCalledWith(SECRET_KEYS.synced);
    expect(localSecrets(localStorage)).toEqual({ passwords: { 't-office': 'p@ss word&%' } });
  });

  it('开关打开时以同步副本为准，关闭时忽略同步副本', async () => {
    const dbStorage = createDbStorage();
    const localStorage = createLocalStorage();
    dbStorage.values.set(CONFIG_KEY, { ...RAW_CONFIG, syncSecrets: true });
    dbStorage.values.set(SECRET_KEYS.synced, { passwords: { 't-office': 'from-another-machine' } });
    localStorage.values.set(SECRET_KEYS.local, JSON.stringify({ passwords: { 't-office': 'local-copy' } }));
    const store = createConfigStore({ kv: createKvStore({ win: { ztools: { dbStorage } }, localStorage }) });

    const passwordOf = async () => (await store.load()).targets.find((target) => target.id === 't-office').password;
    expect(await passwordOf()).toBe('from-another-machine');
    dbStorage.values.set(CONFIG_KEY, RAW_CONFIG);
    expect(await passwordOf()).toBe('local-copy');
  });

  it('流程记住「上次使用的目标」时只写偏好，不会把密码写进偏好文档，也不动密码', async () => {
    const dbStorage = createDbStorage();
    const localStorage = createLocalStorage();
    const store = createConfigStore({ kv: createKvStore({ win: { ztools: { dbStorage } }, localStorage }) });

    await store.save({ ...withPassword, lastUsedId: 't-office' });

    expect(JSON.stringify(dbStorage.setItem.mock.calls[0][1])).not.toContain('p@ss');
    expect(localStorage.setItem).not.toHaveBeenCalled();
  });

  it('删除目标时它的密码一并清除；本地目录目标永远不会带密码', async () => {
    const dbStorage = createDbStorage();
    const localStorage = createLocalStorage();
    const store = createConfigStore({ kv: createKvStore({ win: { ztools: { dbStorage } }, localStorage }) });

    await store.saveSettings(withPassword);
    const localTarget = { id: 't-local', name: '本机', type: 'local', dir: 'D:\\收图' };
    await store.saveSettings({
      ...withPassword,
      targets: withPassword.targets.filter((target) => target.id !== 't-office').concat({ ...localTarget, password: '不该存' })
    });

    expect(localSecrets(localStorage)).toEqual({ passwords: {} });
    expect(pickPasswords({ targets: [{ ...localTarget, password: 'x' }] })).toEqual({});
    expect(withPasswords({ targets: [localTarget] }, { 't-local': 'x' }).targets[0].password).toBeUndefined();
  });

  it('图床 Token 与密码同一套规则：单独存本机、不进偏好文档、随同步开关写同步副本', async () => {
    const dbStorage = createDbStorage();
    const localStorage = createLocalStorage();
    const store = createConfigStore({ kv: createKvStore({ win: { ztools: { dbStorage } }, localStorage }) });
    const withToken = {
      ...withPassword,
      targets: [...withPassword.targets, { ...IMG, token: 'img-token-123' }],
      syncSecrets: true
    };

    await store.saveSettings(withToken);

    const preferences = dbStorage.setItem.mock.calls.find(([key]) => key === CONFIG_KEY)?.[1];
    expect(JSON.stringify(preferences)).not.toContain('img-token-123');
    expect(localSecrets(localStorage)).toEqual({ passwords: { 't-office': 'p@ss word&%', 't-img': 'img-token-123' } });
    expect(dbStorage.setItem).toHaveBeenCalledWith(SECRET_KEYS.synced, { passwords: { 't-office': 'p@ss word&%', 't-img': 'img-token-123' } });

    const loaded = await store.load();
    expect(loaded.targets.find((target) => target.id === 't-img').token).toBe('img-token-123');
    // 删掉图床目标再保存：它的 Token 一并清除
    await store.saveSettings({ ...withToken, targets: withToken.targets.filter((target) => target.id !== 't-img') });
    expect(localSecrets(localStorage)).toEqual({ passwords: { 't-office': 'p@ss word&%' } });
  });

  it('列表里只标出登录方式，不显示密码', () => {
    expect(targetAuthLabel({ ...OFFICE, password: 'secret' })).toBe('密码登录');
    expect(targetAuthLabel({ ...OFFICE, password: '' })).toBe('免密登录');
    expect(targetAuthLabel({ ...OFFICE, type: 'local' })).toBe('');
  });
});

describe('图床高级字段的配置往返（真实存储路径，2026-12-05 插单回归）', () => {
  // 内存版 dbStorage 与 localStorage：走真实的 createConfigStore → normalizeConfig → withPasswords 全链路，
  // 不用任何流程替身——排查「保存写进去的键和读取读出来的键是否一致」。
  const createMemDb = () => {
    const values = new Map();
    return { values, getItem: async (key) => values.get(key) ?? null, setItem: async (key, value) => values.set(key, value), removeItem: async (key) => values.delete(key) };
  };

  it('保存→读取→分享构造，高级字段全程存活，最终 multipart 字段名是配置的值', async () => {
    const dbStorage = createMemDb();
    const localStorage = { values: new Map(), getItem: (key) => localStorage.values.get(key) ?? null, setItem: (key, value) => localStorage.values.set(key, value) };
    const store = createConfigStore({ kv: createKvStore({ win: { ztools: { dbStorage } }, localStorage }) });

    const saved = await store.saveSettings({
      targets: [{
        id: 't-img', name: 'imgloc', type: 'imagehost',
        api: 'https://imgloc.com/upload.php', token: 'img-token-123',
        fileNameField: 'image', customHeaders: '{"X-Tag": "prod"}', responsePath: 'data.image.url', urlPrefix: 'https://cdn.example.com'
      }],
      downloadDir: '', lastUsedId: 't-img', syncSecrets: false
    });
    expect(saved).toBe(true);

    const loaded = await store.load();
    const target = loaded.targets.find((item) => item.id === 't-img');
    // 四个高级字段原样存活（键名一致、值一致），Token 走 secrets 并回
    expect(target).toMatchObject({
      fileNameField: 'image',
      customHeaders: '{"X-Tag": "prod"}',
      responsePath: 'data.image.url',
      urlPrefix: 'https://cdn.example.com',
      token: 'img-token-123'
    });

    // 再接真实分享流程：构造出的请求里字段名与自定义头必须是配置的值，不能回退默认 file
    const services = createFakeServices();
    const flow = createShareFlow({ services, host: createFakeHost(), configStore: store, openSetup: () => {} });
    await flow.enter({ code: 'share', type: 'regex', payload: 'dagu-transfer-share:x' });
    await flow.activate();
    const request = services.calls.filter((call) => call.name === 'uploadImage')[0].payload;
    expect(request.fileField).toBe('image');
    expect(request.headers).toEqual({ Authorization: 'Bearer img-token-123', 'X-Tag': 'prod' });
    // 构造请求时同样读的是存活下来的高级地址路径
    expect(request.url).toBe('https://imgloc.com/upload.php');
  });
});

