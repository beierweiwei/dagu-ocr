import { describe, expect, it } from 'vitest';
import { createShareFlow } from '../../transfer/src/flows/share-flow.js';
import {
  AUTH_FAILED,
  CONFIG_BASE,
  CONFIG_WITH_PASSWORD,
  CONFIG_WITH_TOKEN,
  IMAGEHOST_TARGET,
  IMAGEHOST_OK_BODY,
  PASSWORD_DENIED,
  PASSWORD_NOT_ALLOWED,
  PASSWORD_OPTIONS,
  SHARE_PATH,
  SHARE_TOKEN,
  TARGETS_WITH_IMAGEHOST,
  called,
  createFakeConfigStore,
  createFakeHost,
  createFakeServices,
  flakyScp,
  setupWorld,
  titles
} from './fakes.js';

const TOKEN_ACTION = { code: 'share', type: 'regex', payload: SHARE_TOKEN };
const SSH_OPTIONS = ['-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new'];

describe('分享流程', () => {
  it('进入后列出目标，上次使用的排第一并被高亮', async () => {
    const { shareFlow } = setupWorld({ ...CONFIG_BASE, lastUsedId: 't-home' });
    await shareFlow.enter(TOKEN_ACTION);
    expect(titles(shareFlow)).toEqual(['家里的NAS', '本地图片', '公司服务器']);
    expect(shareFlow.state).toMatchObject({ phase: 'targets', highlight: 0, placeholder: '搜索上传目标', status: null });
    expect(shareFlow.state.rows[0].subtitle).toBe('nas:/home/wjj/share');
  });

  it('输入关键字过滤，清空后恢复全部并把高亮放回第一项', async () => {
    const { shareFlow } = setupWorld();
    await shareFlow.enter(TOKEN_ACTION);
    shareFlow.move(1);
    shareFlow.search('NAS');
    expect(titles(shareFlow)).toEqual(['家里的NAS']);
    expect(shareFlow.state.highlight).toBe(0);
    shareFlow.search('不存在的目标');
    expect(shareFlow.state).toMatchObject({ phase: 'targets', rows: [] });
    expect(shareFlow.state.status.title).toBe('没有匹配的上传目标');
    shareFlow.search('');
    expect(titles(shareFlow)).toEqual(['本地图片', '公司服务器', '家里的NAS']);
  });

  it('上下键移动高亮，到头停住；没有可选行时不响应', async () => {
    const { shareFlow } = setupWorld();
    shareFlow.move(1);
    expect(shareFlow.state.highlight).toBe(0);
    await shareFlow.enter(TOKEN_ACTION);
    shareFlow.move(1);
    shareFlow.move(5);
    expect(shareFlow.state.highlight).toBe(2);
    shareFlow.move(-5);
    expect(shareFlow.state.highlight).toBe(0);
  });

  it('回车上传到高亮的 SSH 目标：只传文件名，工作目录是文件所在目录，已是唯一命名的不重复加后缀', async () => {
    const { shareFlow, services } = setupWorld();
    await shareFlow.enter(TOKEN_ACTION);
    await shareFlow.select(1);
    expect(called(services, 'runScp')[0].payload).toEqual({
      cwd: 'C:\\Temp\\dagu-transfer',
      args: ['-s', ...SSH_OPTIONS, '-P', '2222', '截图-20261124-090507-abc123.png', 'wjj@office.example.com:/srv/share/截图-20261124-090507-abc123.png']
    });
  });

  it('端口留空的目标不传 -P', async () => {
    const { shareFlow, services } = setupWorld();
    await shareFlow.enter(TOKEN_ACTION);
    await shareFlow.select(2);
    expect(called(services, 'runScp')[0].payload.args)
      .toEqual(['-s', ...SSH_OPTIONS, '截图-20261124-090507-abc123.png', 'nas:/home/wjj/share/截图-20261124-090507-abc123.png']);
  });

  it('本地目标：按唯一文件名复制到目标目录', async () => {
    const { shareFlow, services } = setupWorld();
    await shareFlow.enter(TOKEN_ACTION);
    await shareFlow.activate();
    expect(called(services, 'copyFile')[0].payload).toEqual({
      sourcePath: SHARE_PATH,
      targetDir: 'D:\\Pictures\\截图',
      fileName: '截图-20261124-090507-abc123.png'
    });
  });

  it('上传成功：复制目标路径、通知、记住上次使用、删除交接文件、收起', async () => {
    const { shareFlow, services, host, configStore } = setupWorld();
    await shareFlow.enter(TOKEN_ACTION);
    await shareFlow.select(1);
    expect(called(host, 'copyText')[0].args).toEqual(['/srv/share/截图-20261124-090507-abc123.png']);
    expect(called(host, 'showNotification')[0].args).toEqual(['已上传到「公司服务器」，路径已复制']);
    expect(called(services, 'discardShareSource')[0].payload).toEqual({ path: SHARE_PATH });
    expect(configStore.current.lastUsedId).toBe('t-office');
    expect(host.calls.map((call) => call.name)).toEqual(['copyText', 'showNotification', 'hideMainWindow', 'outPlugin']);
    expect(called(host, 'outPlugin')[0].args).toEqual([false]);
    expect(shareFlow.state.placeholder).toBe('');
  });

  it('本地目标上传成功时复制的是本机完整路径', async () => {
    const { shareFlow, host } = setupWorld();
    await shareFlow.enter(TOKEN_ACTION);
    await shareFlow.activate();
    expect(called(host, 'copyText')[0].args).toEqual(['D:\\Pictures\\截图\\截图-20261124-090507-abc123.png']);
  });

  it('上传失败：窗口保留并说明原因，回车重试成功后收起', async () => {
    const world = setupWorld();
    const attempts = flakyScp(world.services, AUTH_FAILED);
    await world.shareFlow.enter(TOKEN_ACTION);
    await world.shareFlow.select(1);
    expect(world.shareFlow.state.phase).toBe('failed');
    expect(world.shareFlow.state.status).toMatchObject({ title: '上传失败', tone: 'danger' });
    expect(world.shareFlow.state.status.subtitle).toContain('认证失败');
    expect(world.shareFlow.state.status.subtitle).toContain('填写登录密码');
    expect(titles(world.shareFlow)).toEqual(['回车重试：上传到「公司服务器」', '打开配置']);
    expect(called(world.host, 'hideMainWindow')).toHaveLength(0);
    expect(called(world.host, 'copyText')).toHaveLength(0);
    // 失败后交接文件要留着，重试时还要用
    expect(called(world.services, 'discardShareSource')).toHaveLength(0);

    await world.shareFlow.activate();
    expect(attempts()).toBe(2);
    expect(called(world.host, 'copyText')[0].args).toEqual(['/srv/share/截图-20261124-090507-abc123.png']);
    expect(called(world.host, 'outPlugin')).toHaveLength(1);
  });

  it('目标保存了密码时按密码登录：换成密码登录的选项，密码单独交给 runScp，不出现在参数里', async () => {
    const { shareFlow, services, host } = setupWorld(CONFIG_WITH_PASSWORD);
    await shareFlow.enter(TOKEN_ACTION);
    await shareFlow.select(1);
    expect(called(services, 'runScp')[0].payload).toEqual({
      cwd: 'C:\\Temp\\dagu-transfer',
      args: ['-s', ...PASSWORD_OPTIONS, '-P', '2222', '截图-20261124-090507-abc123.png', 'wjj@office.example.com:/srv/share/截图-20261124-090507-abc123.png'],
      password: 'p@ss'
    });
    expect(called(host, 'outPlugin')).toHaveLength(1);
    // 没保存密码的目标照旧免密登录
    await shareFlow.reset();
    await shareFlow.enter(TOKEN_ACTION);
    await shareFlow.select(2);
    expect(called(services, 'runScp')[1].payload).toEqual({
      cwd: 'C:\\Temp\\dagu-transfer',
      args: ['-s', ...SSH_OPTIONS, '截图-20261124-090507-abc123.png', 'nas:/home/wjj/share/截图-20261124-090507-abc123.png']
    });
  });

  it('密码错误：提示检查账号和密码，回车重试', async () => {
    const world = setupWorld(CONFIG_WITH_PASSWORD);
    const attempts = flakyScp(world.services, PASSWORD_DENIED);
    await world.shareFlow.enter(TOKEN_ACTION);
    await world.shareFlow.select(1);
    expect(world.shareFlow.state.status.subtitle).toBe('密码登录失败：请检查账号和密码');
    await world.shareFlow.activate();
    expect(attempts()).toBe(2);
    expect(called(world.host, 'outPlugin')).toHaveLength(1);
  });

  it('服务器不允许密码登录时如实说明', async () => {
    const world = setupWorld(CONFIG_WITH_PASSWORD);
    flakyScp(world.services, PASSWORD_NOT_ALLOWED);
    await world.shareFlow.enter(TOKEN_ACTION);
    await world.shareFlow.select(1);
    expect(world.shareFlow.state.status.subtitle).toBe('服务器不允许密码登录（只接受密钥），请清空密码或改用密钥');
  });

  it('上传过程中不响应重复触发', async () => {
    let release = () => {};
    const world = setupWorld(CONFIG_BASE, {
      runScp: () => new Promise((resolve) => {
        release = () => resolve({ ok: true, reason: '', code: 0, stderr: '' });
      })
    });
    await world.shareFlow.enter(TOKEN_ACTION);
    const running = world.shareFlow.select(2);
    expect(world.shareFlow.state).toMatchObject({ phase: 'uploading', rows: [] });
    expect(world.shareFlow.state.status.title).toBe('正在上传到「家里的NAS」…');

    await world.shareFlow.activate();
    release();
    await running;
    expect(called(world.host, 'copyText')).toHaveLength(1);
    expect(called(world.host, 'outPlugin')).toHaveLength(1);
  });

  it('没有目标：只有一行配置入口，回车打开配置', async () => {
    const { shareFlow, opened } = setupWorld({ targets: [], downloadDir: '', lastUsedId: '' });
    await shareFlow.enter(TOKEN_ACTION);
    expect(shareFlow.state).toMatchObject({ phase: 'no-targets' });
    expect(shareFlow.state.status.title).toBe('还没有可用的上传目标');
    await shareFlow.activate();
    expect(opened).toEqual(['setup']);
  });

  it('不是分享 token 进来的：提示没有可分享的文件', async () => {
    const { shareFlow } = setupWorld(CONFIG_BASE, {
      prepareShareSource: () => ({ ok: false, reason: 'no-input' })
    });
    await shareFlow.enter({ code: 'share', type: 'text', payload: '分享图片' });
    expect(shareFlow.state).toMatchObject({ phase: 'no-input' });
    expect(shareFlow.state.status.title).toBe('没有可分享的文件');
    expect(titles(shareFlow)).toEqual(['打开配置']);
  });

  it('主搜索框里粘贴本地文件路径进来：列出目标，上传的就是这个文件，用完不删除', async () => {
    const LOCAL_FILE = 'C:\\Users\\wjj\\下载\\report.pdf';
    const world = setupWorld(CONFIG_BASE, {
      prepareShareSource: () => ({ ok: true, path: LOCAL_FILE, name: 'report.pdf', temporary: false })
    });
    await world.shareFlow.enter({ code: 'share', type: 'regex', payload: `"${LOCAL_FILE}"` });
    expect(titles(world.shareFlow)).toEqual(['本地图片', '公司服务器', '家里的NAS']);

    await world.shareFlow.activate();
    expect(called(world.services, 'copyFile')[0].payload).toEqual({
      sourcePath: LOCAL_FILE,
      targetDir: 'D:\\Pictures\\截图',
      fileName: 'report-20261124-090507-aaaaaa.pdf'
    });
    expect(called(world.services, 'discardShareSource')).toHaveLength(0);
  });

  it('路径文本指向的文件已经不在：提示文件不可用，不会上传', async () => {
    const world = setupWorld(CONFIG_BASE, {
      prepareShareSource: () => ({ ok: false, reason: 'source-missing' })
    });
    await world.shareFlow.enter({ code: 'share', type: 'regex', payload: 'C:\\gone\\a.txt' });
    expect(world.shareFlow.state.status.title).toBe('待分享的文件已不可用');
    expect(called(world.services, 'runScp')).toHaveLength(0);
  });

  it('交接文件已经不在：提示重新分享', async () => {
    const { shareFlow } = setupWorld(CONFIG_BASE, {
      prepareShareSource: () => ({ ok: false, reason: 'source-missing' })
    });
    await shareFlow.enter(TOKEN_ACTION);
    expect(shareFlow.state).toMatchObject({ phase: 'error' });
    expect(shareFlow.state.status).toMatchObject({ title: '待分享的文件已不可用' });
  });

  it('普通浏览器里没有 Node 能力：提示需要在 ZTools 中运行', async () => {
    const configStore = createFakeConfigStore(CONFIG_BASE);
    const flow = createShareFlow({ services: null, host: createFakeHost(), configStore });
    await flow.enter(TOKEN_ACTION);
    expect(flow.state).toMatchObject({ phase: 'error' });
    expect(flow.state.status.title).toBe('需要在 ZTools 中运行');
  });

  it('退出时删除没用上的交接文件', async () => {
    const { shareFlow, services } = setupWorld();
    await shareFlow.enter(TOKEN_ACTION);
    shareFlow.reset();
    expect(called(services, 'discardShareSource')[0].payload).toEqual({ path: SHARE_PATH });
    expect(shareFlow.state.phase).toBe('idle');
  });
});

describe('分享流程 · 图床', () => {
  const IMAGE_ACTION = TOKEN_ACTION;
  // 与其它目标混排：上次使用的排第一，其余按配置顺序，图床照常参与。
  it('图床出现在目标列表里，显示名称与 API 域名，徽标是「图床」', async () => {
    const { shareFlow } = setupWorld({ targets: TARGETS_WITH_IMAGEHOST, downloadDir: '', lastUsedId: 't-img' });
    await shareFlow.enter(IMAGE_ACTION);
    expect(titles(shareFlow)).toEqual(['示例图床', '本地图片', '公司服务器', '家里的NAS']);
    expect(shareFlow.state.rows[0]).toMatchObject({ badge: '图床', subtitle: 'img.example.com' });
    // 按 API 域名也能过滤出来
    shareFlow.search('img.example');
    expect(titles(shareFlow)).toEqual(['示例图床']);
  });

  it('选中即上传：请求按目标构造，成功后图片地址进剪贴板，通知说「地址已复制」，收起', async () => {
    const { shareFlow, services, host, configStore } = setupWorld({ ...CONFIG_WITH_TOKEN, lastUsedId: 't-img' });
    await shareFlow.enter(IMAGE_ACTION);
    await shareFlow.activate();
    expect(called(services, 'uploadImage')[0].payload).toMatchObject({
      url: 'https://img.example.com/api/upload',
      headers: { Authorization: 'Bearer img-token-123' },
      fileField: 'file',
      filePath: SHARE_PATH,
      // 文件名已经过唯一命名
      fileName: '截图-20261124-090507-abc123.png',
      timeoutMs: 45000
    });
    expect(called(host, 'copyText')[0].args).toEqual(['https://img.example.com/i/abc.png']);
    expect(called(host, 'showNotification')[0].args).toEqual(['已上传到「示例图床」，地址已复制']);
    expect(called(services, 'discardShareSource')[0].payload).toEqual({ path: SHARE_PATH });
    expect(configStore.current.lastUsedId).toBe('t-img');
    expect(host.calls.map((call) => call.name)).toEqual(['copyText', 'showNotification', 'hideMainWindow', 'outPlugin']);
  });

  it('高级选项生效：自定义参数名与请求头按目标传给上传', async () => {
    const target = {
      ...IMAGEHOST_TARGET,
      fileNameField: 'image',
      customHeaders: '{"X-API-Key": "k1"}'
    };
    const { shareFlow, services } = setupWorld({ targets: [target], downloadDir: '', lastUsedId: '' });
    await shareFlow.enter(IMAGE_ACTION);
    await shareFlow.activate();
    const request = called(services, 'uploadImage')[0].payload;
    expect(request.fileField).toBe('image');
    expect(request.headers).toEqual({ 'X-API-Key': 'k1' });
    expect(JSON.stringify(request)).not.toContain('img-token-123');
  });

  it('返回里没有图片地址：提示去高级里指定路径，窗口保留可重试', async () => {
    const world = setupWorld({ ...CONFIG_WITH_TOKEN, lastUsedId: 't-img' }, {
      uploadImage: async () => ({ ok: true, reason: '', status: 200, body: JSON.stringify({ code: 200, message: 'ok' }) })
    });
    await world.shareFlow.enter(IMAGE_ACTION);
    await world.shareFlow.activate();
    expect(world.shareFlow.state.phase).toBe('failed');
    expect(world.shareFlow.state.status.subtitle).toBe('图床返回里没有识别到图片地址，可在高级里指定地址路径');
    expect(called(world.host, 'copyText')).toHaveLength(0);
  });

  it('认证失败：提示检查 Token；回车重试成功后收起', async () => {
    let attempts = 0;
    const world = setupWorld({ ...CONFIG_WITH_TOKEN, lastUsedId: 't-img' }, {
      uploadImage: async (request) => {
        world.services.calls.push({ name: 'uploadImage', payload: request });
        attempts += 1;
        return attempts === 1
          ? { ok: false, reason: '', status: 401, body: '' }
          : { ok: true, reason: '', status: 200, body: IMAGEHOST_OK_BODY };
      }
    });
    await world.shareFlow.enter(IMAGE_ACTION);
    await world.shareFlow.activate();
    expect(world.shareFlow.state.status.subtitle).toBe('图床认证失败：请检查 Token');
    expect(titles(world.shareFlow)).toEqual(['回车重试：上传到「示例图床」', '打开配置']);
    expect(called(world.services, 'discardShareSource')).toHaveLength(0);

    await world.shareFlow.activate();
    expect(attempts).toBe(2);
    expect(called(world.host, 'outPlugin')).toHaveLength(1);
  });

  it('网络失败：如实提示原因，回车重试', async () => {
    const world = setupWorld({ ...CONFIG_WITH_TOKEN, lastUsedId: 't-img' }, {
      uploadImage: async () => ({ ok: false, reason: 'network', status: null, body: '', message: 'connect ECONNREFUSED 127.0.0.1:1' })
    });
    await world.shareFlow.enter(IMAGE_ACTION);
    await world.shareFlow.activate();
    expect(world.shareFlow.state.status.subtitle).toBe('连接被拒绝，请检查 API 地址和端口');
    // 重试通道与 scp 相同：失败后回车再次上传
    world.services.uploadImage = async (request) => {
      world.services.calls.push({ name: 'uploadImage', payload: request });
      return { ok: true, reason: '', status: 200, body: IMAGEHOST_OK_BODY };
    };
    await world.shareFlow.activate();
    expect(called(world.host, 'outPlugin')).toHaveLength(1);
  });
});
