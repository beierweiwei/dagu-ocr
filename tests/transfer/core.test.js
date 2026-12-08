import { describe, expect, it } from 'vitest';
import { joinLocalPath, remoteBaseName, splitLocalPath } from '../../transfer/src/core/paths.js';
import { filterTargets, moveHighlight, orderTargets } from '../../transfer/src/core/list-model.js';
import { normalizeConfig, normalizeTarget, targetDestination, validateTarget } from '../../transfer/src/core/targets.js';
import {
  authMode,
  buildDownloadArgs,
  buildUploadArgs,
  describeScpFailure,
  joinRemotePath,
  remotePathProblem,
  scpRequest
} from '../../transfer/src/core/scp-args.js';
import { TARGETS } from './fakes.js';

const SSH_OPTIONS = ['-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new'];
// 密码登录实测得出的选项：允许询问密码（由 askpass 回答）、不试公钥、只试一次。
const PASSWORD_OPTIONS = [
  '-o', 'StrictHostKeyChecking=accept-new',
  '-o', 'PubkeyAuthentication=no',
  '-o', 'PreferredAuthentications=password,keyboard-interactive',
  '-o', 'NumberOfPasswordPrompts=1'
];

describe('scp 参数拼装', () => {
  it('上传：-s、免交互选项、端口；本地只传文件名；远端路径原样拼接、不加引号', () => {
    expect(buildUploadArgs({
      target: 'wjj@10.0.0.5',
      port: '2222',
      localName: 'a b.png',
      remoteDir: '/srv/files/',
      remoteName: 'a b-20261124-090507-aaaaaa.png'
    })).toEqual([
      '-s', ...SSH_OPTIONS, '-P', '2222', 'a b.png', 'wjj@10.0.0.5:/srv/files/a b-20261124-090507-aaaaaa.png'
    ]);
  });

  it('端口留空时不传 -P，交给 ~/.ssh/config 或默认端口决定', () => {
    const args = buildUploadArgs({ target: 'nas', port: '', localName: 'a.png', remoteDir: '/srv', remoteName: 'a.png' });
    expect(args).not.toContain('-P');
  });

  it('下载：远端路径在前，本地只传文件名', () => {
    expect(buildDownloadArgs({ target: 'nas', port: '', remotePath: '/home/wjj/my file.zip', localName: 'my file-1.zip' }))
      .toEqual(['-s', ...SSH_OPTIONS, 'nas:/home/wjj/my file.zip', 'my file-1.zip']);
  });

  it('保存了密码时换成密码登录的选项：去掉免交互，只试密码一次；密码本身不出现在参数里', () => {
    const base = { target: 'root@10.0.0.5', port: '', localName: 'a.png', remoteDir: '/srv', remoteName: 'a.png' };
    const upload = buildUploadArgs({ ...base, password: 'p@ss word&%' });
    expect(upload).toEqual(['-s', ...PASSWORD_OPTIONS, 'a.png', 'root@10.0.0.5:/srv/a.png']);
    expect(upload.join(' ')).not.toContain('BatchMode');
    expect(upload.join(' ')).not.toContain('p@ss');
    expect(buildDownloadArgs({ target: 'root@10.0.0.5', port: '', remotePath: '/srv/a.png', localName: 'a.png', password: 'pw' }))
      .toEqual(['-s', ...PASSWORD_OPTIONS, 'root@10.0.0.5:/srv/a.png', 'a.png']);
    // 空密码等于没填，照旧免密登录
    expect(buildUploadArgs({ ...base, password: '' })).toEqual(buildUploadArgs(base));
  });

  it('交给 runScp 的请求：有密码才带 password 字段，免密登录的请求与以前完全一样', () => {
    const args = ['-s'];
    expect(scpRequest({ args, cwd: 'C:\\Temp', password: 'pw' })).toEqual({ args, cwd: 'C:\\Temp', password: 'pw' });
    expect(scpRequest({ args, cwd: 'C:\\Temp', password: '' })).toEqual({ args, cwd: 'C:\\Temp' });
    expect(scpRequest({ args, cwd: 'C:\\Temp' })).toEqual({ args, cwd: 'C:\\Temp' });
    expect([authMode('pw'), authMode(''), authMode(undefined)]).toEqual(['password', 'key', 'key']);
  });

  it('远端路径必须是绝对路径，不能含控制字符；空格等普通字符放行', () => {
    expect(remotePathProblem('/srv/a b.zip')).toBe('');
    expect(remotePathProblem('  /srv/a.zip  ')).toBe('');
    expect(remotePathProblem('')).toBe('路径不能为空');
    expect(remotePathProblem('srv/a.zip')).toBe('必须是绝对路径（以 / 开头）');
    expect(remotePathProblem('~/a.zip')).toBe('必须是绝对路径（以 / 开头）');
    expect(remotePathProblem('/srv/a\nzip')).toBe('路径不能包含换行或控制字符');
  });

  it('拼接远端路径时去掉目录末尾多余的斜杠', () => {
    expect(joinRemotePath('/srv/files///', 'a.png')).toBe('/srv/files/a.png');
    expect(joinRemotePath('/', 'a.png')).toBe('/a.png');
  });
});

describe('scp 失败翻译', () => {
  const cases = [
    [{ reason: 'scp-not-found' }, '未找到系统自带的 OpenSSH scp，无法传输'],
    [{ reason: 'timeout' }, '传输超时'],
    [{ reason: 'spawn-failed' }, '无法启动 scp'],
    [{ reason: 'askpass-failed' }, '无法准备密码登录，请改用密钥免密登录'],
    [{ reason: 'password-unsupported' }, '密码登录目前只支持 Windows，请改用密钥免密登录'],
    [{ code: 1, stderr: 'scp: invalid option -- s\nusage: scp' }, '系统自带的 OpenSSH 版本过旧，传输需要 9.0 及以上'],
    [{ code: 255, stderr: 'admin@10.0.0.5: Permission denied (publickey).' }, '认证失败：请确认 SSH 密钥或 ~/.ssh/config 可用，或在配置里填写登录密码'],
    [{ code: 255, stderr: 'root@10.0.0.5: Permission denied (publickey,password).', auth: 'password' }, '密码登录失败：请检查账号和密码'],
    [{ code: 255, stderr: 'root@10.0.0.5: Permission denied (keyboard-interactive,password).', auth: 'password' }, '密码登录失败：请检查账号和密码'],
    [{ code: 255, stderr: 'root@10.0.0.5: Permission denied (publickey).', auth: 'password' }, '服务器不允许密码登录（只接受密钥），请清空密码或改用密钥'],
    [{ code: 255, stderr: 'root@10.0.0.5: Permission denied (publickey,gssapi-keyex,gssapi-with-mic).', auth: 'password' }, '服务器不允许密码登录（只接受密钥），请清空密码或改用密钥'],
    [{ code: 255, stderr: 'ssh: Could not resolve hostname no-such.invalid: nomatch' }, '无法解析主机名'],
    [{ code: 255, stderr: 'ssh: connect to host 10.0.0.5 port 2222: Connection refused' }, '连接被拒绝，请检查地址和端口'],
    [{ code: 255, stderr: 'ssh: connect to host 10.0.0.5 port 22: Connection timed out' }, '连接超时'],
    [{ code: 255, stderr: 'Host key verification failed.' }, '主机密钥校验失败，请先用 ssh 确认该主机'],
    [{ code: 1, stderr: 'scp: dest open "/no/such/dir/a.png": No such file or directory', direction: 'upload' }, '远端目录不存在'],
    [{ code: 1, stderr: 'scp: /no/such/a.png: No such file or directory', direction: 'download' }, '远端文件不存在'],
    [{ code: 1, stderr: 'scp: dest open "/srv/a.png": Permission denied', direction: 'upload' }, '远端目录没有写入权限'],
    [{ code: 1, stderr: 'scp: /srv/secret: Permission denied', direction: 'download' }, '远端文件没有读取权限'],
    [{ code: 1, stderr: 'scp: disk quota exceeded' }, '远端空间不足'],
    [{ code: 255, stderr: 'ssh:交换身份时出错' }, '连接失败：ssh:交换身份时出错'],
    [{ code: 1, stderr: 'something odd\nscp: 写入失败' }, '传输失败：scp: 写入失败'],
    [{ code: 1, stderr: '' }, '传输失败']
  ];

  it.each(cases)('把 %j 翻译成「%s」', (result, message) => {
    expect(describeScpFailure(result)).toBe(message);
  });
});

describe('路径工具', () => {
  it('本地路径兼容两种分隔符，拆出目录与文件名', () => {
    expect(splitLocalPath('C:\\Temp\\dagu-transfer\\a.png')).toEqual({ dir: 'C:\\Temp\\dagu-transfer', name: 'a.png' });
    expect(splitLocalPath('/tmp/x/a.png')).toEqual({ dir: '/tmp/x', name: 'a.png' });
    expect(splitLocalPath('a.png')).toEqual({ dir: '.', name: 'a.png' });
  });

  it('展示用的本地路径沿用目录已有的分隔符风格', () => {
    expect(joinLocalPath('D:\\Downloads', 'a.zip')).toBe('D:\\Downloads\\a.zip');
    expect(joinLocalPath('/home/wjj/', 'a.zip')).toBe('/home/wjj/a.zip');
    expect(joinLocalPath('', 'a.zip')).toBe('a.zip');
  });

  it('取出远端路径的文件名', () => {
    expect(remoteBaseName('/home/wjj/a b.zip')).toBe('a b.zip');
    expect(remoteBaseName('a.zip')).toBe('a.zip');
  });
});

describe('目标的归一化与校验', () => {
  it('去掉首尾空白，不属于该类型的字段清空，缺少 id 时生成一个', () => {
    expect(normalizeTarget({ type: 'ssh', name: '  公司  ', target: ' wjj@host ', dir: 'D:\\x', port: '', remoteDir: ' /srv ' }))
      .toMatchObject({ type: 'ssh', name: '公司', target: 'wjj@host', dir: '', port: '', remoteDir: '/srv' });
    expect(normalizeTarget({ id: 't-1', type: 'unknown', dir: ' D:\\x ' })).toMatchObject({ id: 't-1', type: 'local', dir: 'D:\\x' });
    expect(normalizeTarget({}).id).toMatch(/^t-[a-z0-9]{10}$/);
  });

  it('本地目录必填且必须是绝对路径', () => {
    expect(validateTarget(normalizeTarget({ name: 'a', type: 'local' }))).toEqual({ dir: '请选择本地目录' });
    expect(validateTarget(normalizeTarget({ name: 'a', type: 'local', dir: 'relative\\dir' }))).toEqual({ dir: '必须是绝对路径' });
    expect(validateTarget(normalizeTarget({ name: 'a', type: 'local', dir: 'D:\\Pictures' }))).toEqual({});
  });

  it('SSH 目标、端口、远端目录各自校验', () => {
    const base = { name: 'a', type: 'ssh' };
    expect(validateTarget(normalizeTarget(base))).toEqual({ target: '请填写 user@host 或 ~/.ssh/config 里的别名', remoteDir: '路径不能为空' });
    expect(validateTarget(normalizeTarget({ ...base, target: 'wjj@host;rm', remoteDir: '/srv' })).target).toContain('只能填');
    expect(validateTarget(normalizeTarget({ ...base, target: 'nas', port: '70000', remoteDir: '/srv' })).port).toBe('端口须是 1 到 65535 的整数');
    expect(validateTarget(normalizeTarget({ ...base, target: 'nas', port: 'abc', remoteDir: '/srv' })).port).toBe('端口须是 1 到 65535 的整数');
    expect(validateTarget(normalizeTarget({ ...base, target: 'nas', remoteDir: 'srv' })).remoteDir).toBe('必须是绝对路径（以 / 开头）');
    expect(validateTarget(normalizeTarget({ ...base, target: 'user@nas', port: '2222', remoteDir: '/srv' }))).toEqual({});
  });

  it('名称必填且不能和其它目标重复（不区分大小写）', () => {
    const existing = normalizeTarget({ id: 't-1', name: '公司', dir: 'D:\\a' });
    expect(validateTarget(normalizeTarget({ type: 'local' }), [existing]).name).toBe('请填写名称');
    expect(validateTarget(normalizeTarget({ id: 't-2', name: ' 公司 ', dir: 'D:\\b' }), [existing]).name).toBe('名称已被其它目标使用');
    expect(validateTarget({ ...existing, dir: 'D:\\c' }, [existing])).toEqual({});
  });

  it('读出来的配置丢弃不合法的目标与失效的「上次使用」', () => {
    const config = normalizeConfig({
      targets: [
        { id: 't-1', name: '好的', type: 'local', dir: 'D:\\a' },
        { id: 't-2', name: '坏的', type: 'ssh' },
        { id: 't-3', name: '好的', type: 'local', dir: 'D:\\b' }
      ],
      downloadDir: ' D:\\Downloads ',
      lastUsedId: 't-gone'
    });
    expect(config).toEqual({
      targets: [
        { id: 't-1', name: '好的', type: 'local', dir: 'D:\\a', target: '', port: '', remoteDir: '' }
      ],
      downloadDir: 'D:\\Downloads',
      lastUsedId: '',
      syncSecrets: false
    });
  });

  it('「同步密钥」开关随配置保存；目标上的密码不会混进偏好', () => {
    expect(normalizeConfig({ syncSecrets: true }).syncSecrets).toBe(true);
    expect(normalizeConfig({ syncSecrets: 'yes' }).syncSecrets).toBe(false);
    const config = normalizeConfig({
      targets: [{ id: 't-ssh', name: '服务器', type: 'ssh', target: 'root@10.0.0.5', remoteDir: '/srv', password: 'secret' }]
    });
    expect(config.targets[0]).not.toHaveProperty('password');
    expect(JSON.stringify(config)).not.toContain('secret');
  });

  it('展示目标位置：本地显示目录，SSH 显示 主机:目录（含端口时标注）', () => {
    expect(targetDestination(TARGETS[0])).toBe('D:\\Pictures\\截图');
    expect(targetDestination(TARGETS[1])).toBe('wjj@office.example.com:/srv/share（端口 2222）');
    expect(targetDestination(TARGETS[2])).toBe('nas:/home/wjj/share');
  });
});

describe('列表的排序、过滤与高亮', () => {
  it('上次使用的目标排到第一位，其余保持配置顺序', () => {
    expect(orderTargets(TARGETS, 't-home').map((target) => target.id)).toEqual(['t-home', 't-local', 't-office']);
    expect(orderTargets(TARGETS, 't-gone').map((target) => target.id)).toEqual(['t-local', 't-office', 't-home']);
  });

  it('按名称或目标位置过滤，不区分大小写；清空关键字恢复全部', () => {
    const ids = (query) => filterTargets(TARGETS, query).map((target) => target.id);
    expect(ids('')).toEqual(['t-local', 't-office', 't-home']);
    expect(ids('  NAS  ')).toEqual(['t-home']);
    expect(ids('srv/share')).toEqual(['t-office']);
    expect(ids('没有')).toEqual([]);
  });

  it('高亮在首尾之间移动，到头停住；空列表回到 0', () => {
    expect(moveHighlight(0, 1, 3)).toBe(1);
    expect(moveHighlight(2, 1, 3)).toBe(2);
    expect(moveHighlight(0, -1, 3)).toBe(0);
    expect(moveHighlight(1, -5, 3)).toBe(0);
    expect(moveHighlight(2, 5, 3)).toBe(2);
    expect(moveHighlight(1, 1, 0)).toBe(0);
  });
});
