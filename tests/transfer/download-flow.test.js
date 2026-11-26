import { describe, expect, it } from 'vitest';
import { createDownloadFlow } from '../../transfer/src/flows/download-flow.js';
import {
  AUTH_FAILED,
  CONFIG_BASE,
  CONFIG_WITH_PASSWORD,
  LOCAL_TARGET,
  PASSWORD_DENIED,
  PASSWORD_NOT_ALLOWED,
  PASSWORD_OPTIONS,
  called,
  flakyScp,
  setupWorld,
  titles,
  withClipboardText
} from './fakes.js';

const SSH_OPTIONS = ['-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new'];
const CONFIG = CONFIG_BASE;
const PATH_ACTION = { code: 'download', type: 'regex', payload: '/home/wjj/report.pdf' };
const PICK_PLACEHOLDER = '搜索服务器，回车继续';
const PATH_PLACEHOLDER = '粘贴或输入远端文件的绝对路径，回车下载';
const NO_PASTED = '没有读到粘贴的内容：请先复制远端路径，粘贴后回车，或直接输入';

function setup(config = CONFIG, servicesOverrides = {}, hostOverrides = {}) {
  const world = setupWorld(config, servicesOverrides, hostOverrides);
  world.opened.length = 0;
  return world;
}

// 关键字进入后的第二步：选服务器 → 回车 → 搜索框变成路径输入框
async function gotoPathStep(world, action = { code: 'download', type: 'text', payload: '下载文件' }) {
  await world.downloadFlow.enter(action);
  await world.downloadFlow.activate();
  return world.downloadFlow;
}

describe('下载流程', () => {
  it('只列出 SSH 服务器，上次使用的排第一', async () => {
    const { downloadFlow } = setup({ ...CONFIG, lastUsedId: 't-home' });
    await downloadFlow.enter();
    expect(titles(downloadFlow)).toEqual(['家里的NAS', '公司服务器']);
    expect(downloadFlow.state).toMatchObject({ phase: 'pick', placeholder: PICK_PLACEHOLDER, status: null });
  });

  it('在主搜索框里输入路径进来：带着路径直接选服务器，列表末尾可以更改路径', async () => {
    const { downloadFlow } = setup();
    await downloadFlow.enter(PATH_ACTION);
    expect(titles(downloadFlow)).toEqual(['公司服务器', '家里的NAS', '更改远端路径']);
    expect(downloadFlow.state.status).toEqual({ title: '下载 /home/wjj/report.pdf', subtitle: '选择服务器，回车开始' });
    expect(downloadFlow.state.placeholder).toBe(PICK_PLACEHOLDER);
  });

  it('带着路径时选中服务器即开始下载，路径两端的空白被去掉', async () => {
    const world = setup();
    await world.downloadFlow.enter({ ...PATH_ACTION, payload: ' /home/wjj/report final.pdf ' });
    await world.downloadFlow.activate();
    expect(called(world.services, 'runScp')[0].payload).toEqual({
      cwd: 'D:\\Downloads',
      args: ['-s', ...SSH_OPTIONS, '-P', '2222', 'wjj@office.example.com:/home/wjj/report final.pdf', 'report final-20261124-090507-aaaaaa.pdf']
    });
    expect(called(world.host, 'copyText')[0].args).toEqual(['D:\\Downloads\\report final-20261124-090507-aaaaaa.pdf']);
  });

  it('服务器保存了密码时按密码登录：换成密码登录的选项，密码单独交给 runScp', async () => {
    const world = setup(CONFIG_WITH_PASSWORD);
    await world.downloadFlow.enter(PATH_ACTION);
    await world.downloadFlow.activate();
    expect(called(world.services, 'runScp')[0].payload).toEqual({
      cwd: 'D:\\Downloads',
      args: [
        '-s', ...PASSWORD_OPTIONS, '-P', '2222',
        'wjj@office.example.com:/home/wjj/report.pdf', 'report-20261124-090507-aaaaaa.pdf'
      ],
      password: 'p@ss'
    });
    // 记住「上次使用的目标」时密码不会被带进偏好
    expect(world.configStore.current.lastUsedId).toBe('t-office');
  });

  it('下载时密码错误：提示检查账号和密码，回车重试', async () => {
    const world = setup(CONFIG_WITH_PASSWORD);
    const attempts = flakyScp(world.services, PASSWORD_DENIED);
    await world.downloadFlow.enter(PATH_ACTION);
    await world.downloadFlow.activate();
    expect(world.downloadFlow.state.status).toMatchObject({ title: '下载失败', subtitle: '密码登录失败：请检查账号和密码' });
    await world.downloadFlow.activate();
    expect(attempts()).toBe(2);
    expect(world.downloadFlow.state.phase).toBe('done');
  });

  it('下载时服务器不允许密码登录：如实说明', async () => {
    const world = setup(CONFIG_WITH_PASSWORD);
    flakyScp(world.services, PASSWORD_NOT_ALLOWED);
    await world.downloadFlow.enter(PATH_ACTION);
    await world.downloadFlow.activate();
    expect(world.downloadFlow.state.status.subtitle).toContain('服务器不允许密码登录');
  });

  it('主搜索框里的文本不是路径时，按没有路径处理', async () => {
    const { downloadFlow } = setup();
    await downloadFlow.enter({ code: 'download', type: 'text', payload: '下载文件' });
    expect(titles(downloadFlow)).toEqual(['公司服务器', '家里的NAS']);
    expect(downloadFlow.state.status).toBeNull();
    await downloadFlow.enter({ code: 'download', type: 'regex', payload: 'relative/path.zip' });
    expect(titles(downloadFlow)).toEqual(['公司服务器', '家里的NAS']);
  });

  it('粘贴文本启动时宿主给的类型标记不是正则匹配，只看内容是不是路径；带引号的路径去掉引号', async () => {
    const { downloadFlow } = setup();
    await downloadFlow.enter({ code: 'download', type: 'text', payload: '"/home/wjj/my report.pdf"' });
    expect(downloadFlow.state.status.title).toBe('下载 /home/wjj/my report.pdf');
    expect(titles(downloadFlow)).toEqual(['公司服务器', '家里的NAS', '更改远端路径']);
  });

  it('关键字进入后选服务器：搜索框变成路径输入框，等待输入或粘贴', async () => {
    const world = setup();
    const flow = await gotoPathStep(world);
    expect(flow.state).toMatchObject({ phase: 'path', placeholder: PATH_PLACEHOLDER });
    expect(flow.state.status.title).toBe('从「公司服务器」下载');
    expect(titles(flow)).toEqual(['粘贴远端路径后回车下载', '返回选择服务器']);
    expect(flow.state.rows[0].subtitle).toBe('路径不能为空');
    expect(called(world.services, 'runScp')).toHaveLength(0);
  });

  it('在搜索框里输入路径后，下面一行随之更新，回车即下载', async () => {
    const world = setup();
    const flow = await gotoPathStep(world);
    flow.search('/home/wjj/my report.pdf');
    expect(flow.state.rows[0]).toMatchObject({
      kind: 'download',
      title: '下载 /home/wjj/my report.pdf',
      subtitle: '保存到 D:\\Downloads\\my report-20261124-090507-aaaaaa.pdf'
    });

    await flow.activate();
    expect(called(world.services, 'runScp')[0].payload).toEqual({
      cwd: 'D:\\Downloads',
      args: ['-s', ...SSH_OPTIONS, '-P', '2222', 'wjj@office.example.com:/home/wjj/my report.pdf', 'my report-20261124-090507-aaaaaa.pdf']
    });
    expect(called(world.host, 'copyText')[0].args).toEqual(['D:\\Downloads\\my report-20261124-090507-aaaaaa.pdf']);
    expect(called(world.host, 'showNotification')[0].args).toEqual(['已下载，本机路径已复制']);
    expect(flow.state).toMatchObject({ phase: 'done', highlight: 0 });
    expect(world.configStore.current.lastUsedId).toBe('t-office');

    await flow.activate();
    expect(called(world.host, 'shellShowItemInFolder')[0].args).toEqual(['D:\\Downloads\\my report-20261124-090507-aaaaaa.pdf']);
    expect(called(world.host, 'outPlugin')[0].args).toEqual([false]);
  });

  it('搜索框为空时粘贴：宿主不通知插件，回车时取剪贴板最近的一条文本当作路径并开始下载', async () => {
    const world = setup();
    const flow = await gotoPathStep(world);
    withClipboardText(world.host, '"/home/wjj/pasted file.zip"');
    expect(flow.state.rows[0].subtitle).toBe('路径不能为空');

    await flow.activate();

    expect(called(world.host, 'clipboard.getHistory')[0].payload).toEqual({ page: 1, pageSize: 1 });
    expect(called(world.services, 'runScp')[0].payload.args)
      .toEqual(['-s', ...SSH_OPTIONS, '-P', '2222', 'wjj@office.example.com:/home/wjj/pasted file.zip', 'pasted file-20261124-090507-aaaaaa.zip']);
    expect(called(world.host, 'copyText')[0].args).toEqual(['D:\\Downloads\\pasted file-20261124-090507-aaaaaa.zip']);
  });

  it('剪贴板最近一条不是文本、或者读不到剪贴板历史：留在当前步骤并说明怎么办', async () => {
    const world = setup();
    const flow = await gotoPathStep(world);
    world.host.clipboard.getHistory = async () => ({ items: [{ type: 'image', content: '' }], total: 1 });
    await flow.activate();
    expect(flow.state.phase).toBe('path');
    expect(flow.state.rows[0]).toMatchObject({ kind: 'download', subtitle: NO_PASTED });
    expect(called(world.services, 'runScp')).toHaveLength(0);

    world.host.clipboard.getHistory = async () => {
      throw new Error('clipboard history disabled');
    };
    await flow.activate();
    expect(flow.state.rows[0].subtitle).toBe(NO_PASTED);
    expect(called(world.services, 'runScp')).toHaveLength(0);
  });

  it('剪贴板里的文本不是合法路径：显示原因，不下载', async () => {
    const world = setup();
    const flow = await gotoPathStep(world);
    withClipboardText(world.host, 'relative/path.zip');
    await flow.activate();
    expect(flow.state.rows[0]).toMatchObject({ kind: 'download', title: '下载 relative/path.zip' });
    expect(flow.state.rows[0].subtitle).toBe('必须是绝对路径（以 / 开头）');
    expect(called(world.services, 'runScp')).toHaveLength(0);
  });

  it('已经在搜索框里输入了路径时，回车不会去读剪贴板', async () => {
    const world = setup();
    const flow = await gotoPathStep(world);
    withClipboardText(world.host, '/home/wjj/from-clipboard.zip');
    flow.search('/home/wjj/typed.zip');
    await flow.activate();
    expect(called(world.host, 'clipboard.getHistory')).toHaveLength(0);
    expect(called(world.services, 'runScp')[0].payload.args).toContain('wjj@office.example.com:/home/wjj/typed.zip');
  });

  it('路径不合法时显示原因，回车不会下载', async () => {
    const world = setup();
    const flow = await gotoPathStep(world);
    flow.search('report.pdf');
    expect(flow.state.rows[0].subtitle).toBe('必须是绝对路径（以 / 开头）');
    await flow.activate();
    flow.search('/a/b\nc.zip');
    expect(flow.state.rows[0].subtitle).toBe('路径不能包含换行或控制字符');
    await flow.activate();
    flow.search('   ');
    expect(flow.state.rows[0].subtitle).toBe('路径不能为空');
    expect(called(world.services, 'runScp')).toHaveLength(0);
    flow.search('/ok/a.zip');
    expect(flow.state.rows[0].subtitle).toBe('保存到 D:\\Downloads\\a-20261124-090507-aaaaaa.zip');
  });

  it('只在输入路径的步骤才把搜索框文字当路径：第一步里它是过滤词', async () => {
    const { downloadFlow } = setup();
    await downloadFlow.enter();
    downloadFlow.search('/a.zip');
    expect(titles(downloadFlow)).toEqual([]);
    expect(downloadFlow.state.status.title).toBe('没有匹配的服务器');
  });

  it('上下键在两行之间移动；在「返回选择服务器」上回车回到第一步，已输入的路径保留', async () => {
    const world = setup();
    const flow = await gotoPathStep(world);
    flow.search('/home/wjj/a.zip');
    flow.move(1);
    expect(flow.state.highlight).toBe(1);
    await flow.activate();
    expect(flow.state).toMatchObject({ phase: 'pick', placeholder: PICK_PLACEHOLDER, query: '' });
    expect(titles(flow)).toEqual(['公司服务器', '家里的NAS', '更改远端路径']);
    expect(called(world.services, 'runScp')).toHaveLength(0);

    // 换一台服务器直接下载
    await flow.select(1);
    expect(called(world.services, 'runScp')[0].payload.args)
      .toEqual(['-s', ...SSH_OPTIONS, 'nas:/home/wjj/a.zip', 'a-20261124-090507-aaaaaa.zip']);
  });

  it('每进入一个步骤都声明搜索框应有的内容：选服务器时清空，输入路径时从空开始', async () => {
    const world = setup();
    await world.downloadFlow.enter();
    expect(world.downloadFlow.state).toMatchObject({ phase: 'pick', stepTick: 1, boxValue: '' });
    world.downloadFlow.search('nas');
    expect(titles(world.downloadFlow)).toEqual(['家里的NAS']);
    // 输入过程中不会重复声明
    expect(world.downloadFlow.state.stepTick).toBe(1);

    await world.downloadFlow.activate();
    expect(world.downloadFlow.state).toMatchObject({ phase: 'path', stepTick: 2, boxValue: '' });
    // 宿主设置搜索框后把内容回传给流程
    world.downloadFlow.search('');
    expect(world.downloadFlow.state.rows[0].title).toBe('粘贴远端路径后回车下载');
    expect(world.downloadFlow.state.rows[0].subtitle).toBe('路径不能为空');
  });

  it('输入路径时每敲一个字都不重新声明搜索框内容，否则每输入一个字符搜索框就被重设一次', async () => {
    const flow = await gotoPathStep(setup());
    const tick = flow.state.stepTick;
    flow.search('/home/w');
    flow.search('/home/wjj/a.zip');
    expect(flow.state.stepTick).toBe(tick);
    expect(flow.state.rows[0].title).toBe('下载 /home/wjj/a.zip');
  });

  it('回到第一步时搜索框被清空，之前输入的路径保留', async () => {
    const world = setup();
    const flow = await gotoPathStep(world);
    flow.search('/home/wjj/a.zip');
    flow.move(1);
    await flow.activate();
    expect(flow.state).toMatchObject({ phase: 'pick', stepTick: 3, boxValue: '' });
    flow.search('');
    expect(flow.state).toMatchObject({ phase: 'pick', query: '' });
    expect(titles(flow)).toEqual(['公司服务器', '家里的NAS', '更改远端路径']);
    expect(flow.state.status.title).toBe('下载 /home/wjj/a.zip');
  });

  it('「更改远端路径」回到输入步骤并带着已有路径；此时还没选服务器，回车是回到选服务器', async () => {
    const world = setup();
    await world.downloadFlow.enter(PATH_ACTION);
    await world.downloadFlow.select(2);
    expect(world.downloadFlow.state).toMatchObject({ phase: 'path', status: null, boxValue: '/home/wjj/report.pdf' });
    expect(titles(world.downloadFlow)).toEqual(['下载 /home/wjj/report.pdf', '返回选择服务器']);

    world.downloadFlow.search('/home/wjj/another.zip');
    await world.downloadFlow.activate();
    expect(world.downloadFlow.state).toMatchObject({ phase: 'pick' });
    expect(world.downloadFlow.state.status.title).toBe('下载 /home/wjj/another.zip');
    expect(called(world.services, 'runScp')).toHaveLength(0);
  });

  it('输入了不合法的内容时按回车：只提示原因，不拿剪贴板内容覆盖', async () => {
    const world = setup();
    const flow = await gotoPathStep(world);
    withClipboardText(world.host, '/home/wjj/from-clipboard.zip');
    flow.search('x');
    await flow.activate();
    expect(flow.state.rows[0]).toMatchObject({ title: '下载 x', subtitle: '必须是绝对路径（以 / 开头）' });
    expect(called(world.host, 'clipboard.getHistory')).toHaveLength(0);
    expect(called(world.services, 'runScp')).toHaveLength(0);
  });

  it('从「更改远端路径」进来：搜索框带着已有路径；清空后按回车，读到剪贴板里的路径后回到选服务器', async () => {
    const world = setup();
    await world.downloadFlow.enter(PATH_ACTION);
    await world.downloadFlow.select(2);
    expect(world.downloadFlow.state).toMatchObject({ phase: 'path', boxValue: '/home/wjj/report.pdf' });
    expect(titles(world.downloadFlow)).toEqual(['下载 /home/wjj/report.pdf', '返回选择服务器']);

    withClipboardText(world.host, '/home/wjj/from-clipboard.zip');
    // 用户把搜索框清空了
    world.downloadFlow.search('');
    expect(titles(world.downloadFlow)).toEqual(['粘贴远端路径后回车继续', '返回选择服务器']);
    await world.downloadFlow.activate();
    expect(world.downloadFlow.state).toMatchObject({ phase: 'pick', boxValue: '' });
    expect(world.downloadFlow.state.status.title).toBe('下载 /home/wjj/from-clipboard.zip');
    expect(called(world.services, 'runScp')).toHaveLength(0);
  });

  it('在服务器列表里输入关键字过滤；带着路径时过滤结果再少也保留要下载的文件', async () => {
    const world = setup();
    await world.downloadFlow.enter(PATH_ACTION);
    world.downloadFlow.search('nas');
    expect(titles(world.downloadFlow)).toEqual(['家里的NAS', '更改远端路径']);
    world.downloadFlow.search('不存在');
    expect(titles(world.downloadFlow)).toEqual(['更改远端路径']);
    expect(world.downloadFlow.state.status.title).toBe('下载 /home/wjj/report.pdf');
  });

  it('没有匹配的服务器且没有路径：给出提示', async () => {
    const { downloadFlow } = setup();
    await downloadFlow.enter();
    downloadFlow.search('不存在');
    expect(downloadFlow.state).toMatchObject({ phase: 'pick', rows: [] });
    expect(downloadFlow.state.status.title).toBe('没有匹配的服务器');
  });

  it('下载目录优先用配置，其次宿主的下载目录', async () => {
    const configured = setup({ ...CONFIG, downloadDir: 'E:\\收文件' });
    const flow = await gotoPathStep(configured);
    flow.search('/a.zip');
    expect(flow.state.rows[0].subtitle).toBe('保存到 E:\\收文件\\a-20261124-090507-aaaaaa.zip');

    const fallback = setup(CONFIG, {}, { getPath: () => '' });
    const fallbackFlow = await gotoPathStep(fallback);
    fallbackFlow.search('/a.zip');
    expect(fallbackFlow.state.rows[0].subtitle).toBe('保存到 D:\\Downloads\\a-20261124-090507-aaaaaa.zip');
  });

  it('下载失败：说明原因，回车重试，也可以更改路径', async () => {
    const world = setup();
    const attempts = flakyScp(world.services, AUTH_FAILED);
    const flow = await gotoPathStep(world);
    flow.search('/home/wjj/a.zip');
    await flow.activate();
    expect(flow.state).toMatchObject({ phase: 'failed' });
    expect(flow.state.status.subtitle).toContain('认证失败');
    expect(titles(flow)).toEqual(['回车重试：下载 /home/wjj/a.zip', '更改远端路径', '打开配置']);
    expect(called(world.host, 'copyText')).toHaveLength(0);

    await flow.activate();
    expect(attempts()).toBe(2);
    expect(flow.state.phase).toBe('done');
  });

  it('失败后选择更改路径，回到输入步骤', async () => {
    const world = setup();
    flakyScp(world.services, AUTH_FAILED);
    const flow = await gotoPathStep(world);
    flow.search('/home/wjj/a.zip');
    await flow.activate();
    await flow.select(1);
    expect(flow.state).toMatchObject({ phase: 'path' });
    expect(flow.state.rows[0].title).toBe('下载 /home/wjj/a.zip');
  });

  it('下载过程中不响应重复触发', async () => {
    const started = [];
    let release = () => {};
    const world = setup(CONFIG, {
      runScp: (request) => {
        started.push(request);
        return new Promise((resolve) => {
          release = () => resolve({ ok: true, reason: '', code: 0, stderr: '' });
        });
      }
    });
    await world.downloadFlow.enter(PATH_ACTION);
    const running = world.downloadFlow.select(0);
    expect(world.downloadFlow.state).toMatchObject({ phase: 'downloading', rows: [] });
    await world.downloadFlow.activate();
    release();
    await running;
    expect(started).toHaveLength(1);
    expect(called(world.host, 'copyText')).toHaveLength(1);
  });

  it('没有 SSH 服务器：只有配置入口', async () => {
    const { downloadFlow, opened } = setup({ targets: [LOCAL_TARGET], downloadDir: '', lastUsedId: '' });
    await downloadFlow.enter();
    expect(downloadFlow.state).toMatchObject({ phase: 'no-targets' });
    expect(downloadFlow.state.status.title).toBe('还没有可用的 SSH 服务器');
    await downloadFlow.activate();
    expect(opened).toEqual(['setup']);
  });

  it('退出时清空路径、过滤词与所选服务器', async () => {
    const world = setup();
    const flow = await gotoPathStep(world);
    flow.search('/home/wjj/a.zip');
    flow.reset();
    expect(flow.state).toEqual({
      phase: 'idle', rows: [], highlight: 0, status: null, query: '', placeholder: '', stepTick: 0, boxValue: ''
    });
    await flow.enter();
    expect(titles(flow)).toEqual(['公司服务器', '家里的NAS']);
  });
});
