import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import transferServices from '../../transfer/node/transfer-services.cjs';
import handoff from '../../shared/dagu-transfer-shared.cjs';

const { createTransferServices, resolveScpBinary } = transferServices;
const FAKE_SCP = fileURLToPath(new URL('../fixtures/fake-scp.cjs', import.meta.url));
const FAKE_SCP_WITH_CHILD = fileURLToPath(new URL('../fixtures/fake-scp-with-child.cjs', import.meta.url));
const PNG_BYTES = Buffer.from('png-bytes');
const DATA_URL = `data:image/png;base64,${PNG_BYTES.toString('base64')}`;

let root;
let tmpdir;
let work;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dagu-services-test-'));
  tmpdir = path.join(root, 'tmp');
  work = path.join(root, 'work');
  fs.mkdirSync(tmpdir);
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const create = (options = {}) => createTransferServices({ tmpdir, ...options });

// 用真实的子进程扮演 scp：由 node 运行 fake-scp.cjs，scp 的参数原样转交给它。
function withFakeScp(env = {}, options = {}, script = FAKE_SCP) {
  const argsFile = path.join(root, 'scp-args.json');
  const services = create({
    scpBinary: 'fake-scp',
    spawnImpl: (binary, args, spawnOptions) => spawn(process.execPath, [script, ...args], {
      ...spawnOptions,
      env: { ...process.env, FAKE_SCP_ARGS_FILE: argsFile, ...env }
    }),
    ...options
  });
  return { services, readArgs: () => JSON.parse(fs.readFileSync(argsFile, 'utf8')) };
}

describe('定位系统自带的 scp', () => {
  const env = { WINDIR: 'C:\\Windows', ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)' };

  it('Windows 上按 System32、Program Files 的顺序定位', () => {
    const programFiles = 'C:\\Program Files\\OpenSSH\\scp.exe';
    expect(resolveScpBinary({ platform: 'win32', env, exists: (candidate) => candidate === programFiles })).toBe(programFiles);
    const system32 = 'C:\\Windows\\System32\\OpenSSH\\scp.exe';
    expect(resolveScpBinary({ platform: 'win32', env, exists: () => true })).toBe(system32);
  });

  it('常见位置都没有时退回 PATH 里的 scp', () => {
    expect(resolveScpBinary({ platform: 'win32', env, exists: () => false })).toBe('scp');
    expect(resolveScpBinary({ platform: 'linux', env: {} })).toBe('scp');
  });

  it('本机真实环境：定位到的是一个存在的文件', () => {
    const binary = resolveScpBinary();
    if (path.isAbsolute(binary)) expect(fs.existsSync(binary)).toBe(true);
    expect(create().scpBinary()).toBe(binary);
  });
});

describe('调用 scp', () => {
  it('参数数组原样传给 scp，含空格和中文也不会被拆开；成功时如实返回', async () => {
    const { services, readArgs } = withFakeScp();
    const result = await services.runScp({ args: ['-s', 'a b.png', 'wjj@h:/tmp/截图 a.png'], cwd: work });
    expect(result).toEqual({ ok: true, reason: '', code: 0, stderr: '' });
    expect(readArgs()).toEqual(['-s', 'a b.png', 'wjj@h:/tmp/截图 a.png']);
  });

  it('工作目录不存在时先创建（下载目录属于这种情况）', async () => {
    const { services } = withFakeScp();
    const downloadDir = path.join(root, 'not-yet', 'downloads');
    await services.runScp({ args: [], cwd: downloadDir });
    expect(fs.statSync(downloadDir).isDirectory()).toBe(true);
  });

  it('带回报错输出与退出码', async () => {
    const { services } = withFakeScp({ FAKE_SCP_EXIT: '255', FAKE_SCP_STDERR: 'admin@10.0.0.5: Permission denied (publickey).\n' });
    const result = await services.runScp({ args: [], cwd: work });
    expect(result).toMatchObject({ ok: false, reason: 'exit', code: 255 });
    expect(result.stderr).toBe('admin@10.0.0.5: Permission denied (publickey).');
  });

  it('超时后终止进程并如实报告', async () => {
    const { services } = withFakeScp({ FAKE_SCP_SLEEP: '5000' }, { timeoutMs: 300 });
    const startedAt = Date.now();
    const result = await services.runScp({ args: [], cwd: work });
    expect(result).toMatchObject({ ok: false, reason: 'timeout' });
    expect(Date.now() - startedAt).toBeLessThan(4000);
  });

  it('scp 不存在时如实报告，不抛异常', async () => {
    const missing = create({ scpBinary: path.join(root, 'missing', 'scp.exe') });
    expect(await missing.runScp({ args: [], cwd: work })).toMatchObject({ ok: false, reason: 'scp-not-found' });
    const none = create({ scpBinary: '' });
    expect(await none.runScp({ args: [], cwd: work })).toEqual({ ok: false, reason: 'scp-not-found', code: null, stderr: '' });
  });

  it('超时后连 scp 启动的子进程（相当于 ssh）一起结束，不会一直等下去', async () => {
    const { services } = withFakeScp({}, { timeoutMs: 400 }, FAKE_SCP_WITH_CHILD);
    const startedAt = Date.now();
    const result = await services.runScp({ args: [], cwd: work });
    expect(result).toMatchObject({ ok: false, reason: 'timeout' });
    expect(Date.now() - startedAt).toBeLessThan(4000);
  });

  it('scp 已经退出、却还有子进程占着管道时，稍等片刻后按退出结果收尾', async () => {
    const { services } = withFakeScp({ FAKE_SCP_ORPHAN: '1', FAKE_SCP_CHILD_LIFETIME: '2500' }, {}, FAKE_SCP_WITH_CHILD);
    const startedAt = Date.now();
    const result = await services.runScp({ args: [], cwd: work });
    expect(result).toEqual({ ok: true, reason: '', code: 0, stderr: '' });
    expect(Date.now() - startedAt).toBeLessThan(2400);
  });
});

describe('密码登录（askpass 辅助脚本）', () => {
  const askpassDir = () => path.join(tmpdir, 'dagu-transfer-askpass');

  // 在启动 scp 的那一刻记下启动选项和辅助脚本的内容：脚本在 scp 结束后就会被删除。
  function withCapturingScp(env = {}) {
    const seen = [];
    const services = create({
      scpBinary: 'fake-scp',
      spawnImpl: (binary, args, spawnOptions) => {
        const helper = spawnOptions.env?.SSH_ASKPASS;
        seen.push({
          binary,
          args,
          options: spawnOptions,
          script: helper ? fs.readFileSync(helper, 'utf8') : ''
        });
        return spawn(process.execPath, [FAKE_SCP, ...args], { ...spawnOptions, env: { ...process.env, FAKE_SCP_SLEEP: '300', ...env } });
      }
    });
    return { services, seen };
  }

  it('带密码时：密码只放在环境变量里，辅助脚本不含密码，参数里也没有；结束后脚本被删除', async () => {
    const { services, seen } = withCapturingScp();
    const password = 'p@ss word&%^!"中文';
    const result = await services.runScp({ args: ['-s', 'a b.txt', 'root@h:/tmp/a b.txt'], cwd: work, password });

    expect(result).toMatchObject({ ok: true });
    const [{ args, options, script }] = seen;
    expect(JSON.stringify(args)).not.toContain('p@ss');
    expect(path.dirname(options.env.SSH_ASKPASS)).toBe(askpassDir());
    expect(options.env.SSH_ASKPASS_REQUIRE).toBe('force');
    expect(options.env.DAGU_SSH_ASKPASS).toBe(password);
    expect(options.windowsHide).toBe(true);
    expect(script).toBe(transferServices.ASKPASS_SCRIPT);
    expect(script).toContain('$env:DAGU_SSH_ASKPASS');
    expect(script).not.toContain('p@ss');
    expect(fs.existsSync(options.env.SSH_ASKPASS)).toBe(false);
    expect(fs.readdirSync(askpassDir())).toEqual([]);
  });

  it('传输失败时同样删除辅助脚本', async () => {
    const { services, seen } = withCapturingScp({ FAKE_SCP_EXIT: '255', FAKE_SCP_STDERR: 'root@h: Permission denied (publickey,password).' });
    const result = await services.runScp({ args: [], cwd: work, password: 'wrong' });
    expect(result).toMatchObject({ ok: false, reason: 'exit', code: 255 });
    expect(fs.existsSync(seen[0].options.env.SSH_ASKPASS)).toBe(false);
  });

  it('不带密码时子进程直接继承环境，不生成辅助脚本', async () => {
    const { services, seen } = withCapturingScp();
    await services.runScp({ args: [], cwd: work });
    expect(seen[0].options).not.toHaveProperty('env');
    expect(fs.existsSync(askpassDir())).toBe(false);
  });

  it('顺手清掉上次异常退出留下的旧脚本，其它文件和刚生成的脚本不动', () => {
    fs.mkdirSync(askpassDir(), { recursive: true });
    const stale = path.join(askpassDir(), 'askpass-1000-abc123.cmd');
    const fresh = path.join(askpassDir(), `askpass-${Date.now()}-zzzzzz.cmd`);
    const other = path.join(askpassDir(), 'notes.txt');
    fs.writeFileSync(stale, 'old');
    fs.writeFileSync(fresh, 'fresh');
    fs.writeFileSync(other, 'keep');
    // 旧脚本的时间戳是一小时以前，新脚本就是「现在」；时间由注入的 now 决定，结果不受执行耗时影响
    const clock = Date.now() + 1000;
    const twoHoursAgo = new Date(clock - 2 * 60 * 60 * 1000);
    fs.utimesSync(stale, twoHoursAgo, twoHoursAgo);
    fs.utimesSync(fresh, new Date(clock), new Date(clock));

    const helper = transferServices.createAskpassHelper({ fsImpl: fs, tmpdir, now: () => clock, random: () => 0 });

    expect(path.basename(helper)).toBe(`askpass-${clock}-000000.cmd`);
    expect(fs.existsSync(stale)).toBe(false);
    expect(fs.existsSync(fresh)).toBe(true);
    expect(fs.existsSync(other)).toBe(true);
    expect(fs.readFileSync(helper, 'utf8')).toBe(transferServices.ASKPASS_SCRIPT);
  });

  it('非 Windows 平台带密码时如实报告不支持，不去启动 scp', async () => {
    const spawns = [];
    const services = create({ platform: 'linux', spawnImpl: (...args) => spawns.push(args) });
    expect(await services.runScp({ args: [], cwd: work, password: 'pw' })).toEqual({ ok: false, reason: 'password-unsupported', code: null, stderr: '' });
    expect(spawns).toHaveLength(0);
  });

  it('辅助脚本写不出来时如实报告，不去启动 scp', async () => {
    const spawns = [];
    // 在 tmpdir 的位置放一个同名文件，让脚本目录建不出来
    fs.writeFileSync(path.join(root, 'blocked'), 'x');
    const services = create({
      tmpdir: path.join(root, 'blocked', 'nested'),
      spawnImpl: (...args) => spawns.push(args)
    });
    expect(await services.runScp({ args: [], cwd: work, password: 'pw' })).toMatchObject({ ok: false, reason: 'askpass-failed' });
    expect(spawns).toHaveLength(0);
  });
});

describe('复制到本地目录', () => {
  const writeSource = () => {
    const source = path.join(root, '源文件.png');
    fs.writeFileSync(source, PNG_BYTES);
    return source;
  };

  it('按给定文件名复制，目标目录不存在时创建', () => {
    const targetDir = path.join(root, 'new', 'dir');
    const result = create().copyFile({ sourcePath: writeSource(), targetDir, fileName: 'a.png' });
    expect(result).toEqual({ ok: true, path: path.join(targetDir, 'a.png'), name: 'a.png' });
    expect(fs.readFileSync(result.path).equals(PNG_BYTES)).toBe(true);
  });

  it('绝不覆盖：撞名时换一个后缀，并在结果里给出实际文件名', () => {
    const targetDir = path.join(root, 'dir');
    fs.mkdirSync(targetDir);
    fs.writeFileSync(path.join(targetDir, 'a.png'), 'old');
    const result = create().copyFile({ sourcePath: writeSource(), targetDir, fileName: 'a.png' });
    expect(result.ok).toBe(true);
    expect(result.name).toMatch(/^a-\d{8}-\d{6}-[a-z0-9]{6}\.png$/);
    expect(fs.readFileSync(path.join(targetDir, 'a.png'), 'utf8')).toBe('old');
    expect(fs.readFileSync(result.path).equals(PNG_BYTES)).toBe(true);
  });

  it('文件名里的目录部分被丢弃，不能借此写到目标目录之外', () => {
    const result = create().copyFile({ sourcePath: writeSource(), targetDir: path.join(root, 'dir'), fileName: '..\\escape.png' });
    expect(result.name).toBe('escape.png');
    expect(path.dirname(result.path)).toBe(path.join(root, 'dir'));
  });

  it('源文件不存在时如实报告', () => {
    const result = create().copyFile({ sourcePath: path.join(root, 'nope.png'), targetDir: path.join(root, 'dir'), fileName: 'a.png' });
    expect(result).toEqual({ ok: false, reason: 'source-missing', path: '' });
  });
});

describe('解析待分享的文件', () => {
  it('大古截图跳转带来的 token：解析成交接目录里的文件', () => {
    const writer = handoff.createShareWriter({ fs, tmpdir });
    const share = writer.write(PNG_BYTES.toString('base64'));
    const result = create().prepareShareSource({ type: 'regex', payload: share.token });
    expect(result).toEqual({ ok: true, path: path.join(writer.dir, share.fileName), name: share.fileName, temporary: true });
    // 接手后留下确认文件，截图侧据此得知跳转确实成功了
    expect(writer.isAcked(share.fileName)).toBe(true);
  });

  it('不是分享 token：报告没有可分享的文件', () => {
    const services = create();
    expect(services.prepareShareSource({ type: 'text', payload: '分享图片' })).toEqual({ ok: false, reason: 'no-input' });
    expect(services.prepareShareSource({ type: 'regex', payload: 'dagu-transfer-share:..%2Fsecret.png' })).toEqual({ ok: false, reason: 'no-input' });
    expect(services.prepareShareSource({})).toEqual({ ok: false, reason: 'no-input' });
  });

  it('交接文件已经不在：报告文件不可用，也不留下确认', () => {
    const token = handoff.encodeShareToken(handoff.buildShareFileName());
    expect(create().prepareShareSource({ type: 'regex', payload: token })).toEqual({ ok: false, reason: 'source-missing' });
    const shareDir = path.join(tmpdir, 'dagu-transfer');
    expect(fs.existsSync(shareDir) && fs.readdirSync(shareDir).some((name) => name.endsWith('.ack'))).toBe(false);
  });

  it('ZTools 图片输入：把 dataURL 写成图片交接文件，扩展名跟随图片格式', () => {
    const services = create();
    const result = services.prepareShareSource({ type: 'img', payload: DATA_URL });
    expect(result.ok).toBe(true);
    expect(result.temporary).toBe(true);
    expect(result.name).toMatch(/^图片-\d{8}-\d{6}-[a-z0-9]{6}\.png$/);
    expect(fs.readFileSync(result.path).equals(PNG_BYTES)).toBe(true);

    const jpeg = services.prepareShareSource({ type: 'img', payload: `data:image/jpeg;base64,${PNG_BYTES.toString('base64')}` });
    expect(jpeg.name).toMatch(/\.jpg$/);
  });

  it('不认识的图片数据：报告不可用', () => {
    const services = create();
    expect(services.prepareShareSource({ type: 'img', payload: 'data:text/plain;base64,aGk=' })).toEqual({ ok: false, reason: 'source-invalid' });
    expect(services.prepareShareSource({ type: 'img', payload: 'https://example.com/a.png' })).toEqual({ ok: false, reason: 'source-invalid' });
  });

  it('主搜索框里粘贴的本地文件路径文本：文件存在就当作待上传文件，引号会被去掉，类型标记不限', () => {
    const file = path.join(root, 'my report.txt');
    fs.writeFileSync(file, 'hi');
    const services = create();
    for (const payload of [file, `"${file}"`, `  ${file}  `]) {
      expect(services.prepareShareSource({ type: 'regex', payload })).toEqual({ ok: true, path: file, name: 'my report.txt', temporary: false });
      expect(services.prepareShareSource({ type: 'text', payload })).toEqual({ ok: true, path: file, name: 'my report.txt', temporary: false });
    }
  });

  it('路径文本指向的文件不存在、是目录、或不是绝对路径：不当成文件', () => {
    const services = create();
    expect(services.prepareShareSource({ type: 'regex', payload: path.join(root, 'gone.txt') })).toEqual({ ok: false, reason: 'no-input' });
    expect(services.prepareShareSource({ type: 'regex', payload: root })).toEqual({ ok: false, reason: 'no-input' });
    expect(services.prepareShareSource({ type: 'regex', payload: 'relative/file.txt' })).toEqual({ ok: false, reason: 'no-input' });
  });

  it('cleanPath 去掉路径文本首尾的空白与成对引号', () => {
    const services = create();
    expect(services.cleanPath('  "C:\\a b.txt" ')).toBe('C:\\a b.txt');
    expect(services.cleanPath('/home/wjj/a.zip')).toBe('/home/wjj/a.zip');
  });

  it('ZTools 文件输入：直接使用用户的文件，不产生临时文件', () => {
    const file = path.join(root, 'a b.txt');
    fs.writeFileSync(file, 'hi');
    expect(create().prepareShareSource({ type: 'files', payload: [{ path: file }] }))
      .toEqual({ ok: true, path: file, name: 'a b.txt', temporary: false });
  });

  it('文件输入缺少文件或文件已不存在：如实报告', () => {
    const services = create();
    expect(services.prepareShareSource({ type: 'files', payload: [] })).toEqual({ ok: false, reason: 'no-input' });
    expect(services.prepareShareSource({ type: 'files', payload: [{ path: path.join(root, 'gone.txt') }] }))
      .toEqual({ ok: false, reason: 'source-missing' });
  });
});

describe('删除交接文件', () => {
  it('只删交接目录里名字合法的文件', () => {
    const services = create();
    const writer = handoff.createShareWriter({ fs, tmpdir });
    const share = writer.write('x');
    const note = path.join(writer.dir, 'notes.txt');
    fs.writeFileSync(note, 'keep');
    const outside = path.join(root, share.fileName);
    fs.writeFileSync(outside, 'keep');

    expect(services.discardShareSource({ path: outside })).toBe(false);
    expect(services.discardShareSource({ path: note })).toBe(false);
    expect(services.discardShareSource({ path: path.join(writer.dir, share.fileName) })).toBe(true);
    expect(fs.existsSync(path.join(writer.dir, share.fileName))).toBe(false);
    expect(fs.readFileSync(outside, 'utf8')).toBe('keep');
    expect(fs.readFileSync(note, 'utf8')).toBe('keep');
  });
});

describe('上传到图床（真实的回环 HTTP 服务）', () => {
  // 与真实插件一致的调用方式：只把端口换成临时服务的，其余参数原样。
  let server;
  let seen; // 服务端看到的这次请求
  let respond; // (req, res) => void，用例自己决定怎么响应

  const listen = () => new Promise((resolve) => {
    server = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        seen = { headers: req.headers, body: Buffer.concat(chunks) };
        respond(req, res);
      });
    });
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });

  const upload = async (overrides = {}) => {
    const port = await listen();
    const services = create({ tmpdir });
    const file = path.join(root, '图.png');
    fs.writeFileSync(file, Buffer.from('png-bytes'));
    return services.uploadImage({
      url: `http://127.0.0.1:${port}/api/upload`,
      headers: { Authorization: 'Bearer img-token-123' },
      fileField: 'file',
      filePath: file,
      fileName: '图-20261124-090507-abc123.png',
      timeoutMs: 2000,
      ...overrides
    });
  };

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('multipart POST：参数名、文件名、文件内容、自定义头都到达服务端；2xx 视为成功并带回响应', async () => {
    respond = (req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ code: 'success', data: { links: { url: 'https://img.example.com/i/abc.png' } } }));
    };
    const result = await upload();
    expect(result).toMatchObject({ ok: true, status: 200 });
    expect(seen.headers.authorization).toBe('Bearer img-token-123');
    expect(seen.headers['content-type']).toMatch(/^multipart\/form-data; boundary=dagu-transfer-/);
    const body = seen.body.toString('utf8');
    expect(body).toContain('Content-Disposition: form-data; name="file"; filename="图-20261124-090507-abc123.png"');
    expect(seen.body.includes(Buffer.from('png-bytes'))).toBe(true);
    expect(JSON.parse(result.body).data.links.url).toBe('https://img.example.com/i/abc.png');
  });

  it('401 与 500 照实带回状态码与响应正文，不抛异常', async () => {
    respond = (req, res) => { res.writeHead(401); res.end(JSON.stringify({ message: 'Unauthorized' })); };
    expect(await upload()).toMatchObject({ ok: false, status: 401 });
    respond = (req, res) => { res.writeHead(500); res.end('boom'); };
    expect(await upload()).toMatchObject({ ok: false, status: 500, body: 'boom' });
  });

  it('大响应只保留上限内的正文', async () => {
    respond = (req, res) => { res.writeHead(200); res.end('x'.repeat(3 * 1024 * 1024)); };
    const result = await upload();
    expect(result.ok).toBe(true);
    expect(result.body.length).toBeLessThanOrEqual(2 * 1024 * 1024);
  });

  it('服务端不响应时按超时结束，不无限等待', async () => {
    respond = () => {}; // 收到请求后什么都不做
    const startedAt = Date.now();
    const result = await upload({ timeoutMs: 300 });
    expect(result).toMatchObject({ ok: false, reason: 'timeout' });
    expect(Date.now() - startedAt).toBeLessThan(4000);
  });



  it('纯文本响应原样回传（catbox 形态），页面侧据此取地址', async () => {
    const port = await listen();
    respond = (req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('https://files.catbox.moe/abc.png');
    };
    const services = create({ tmpdir });
    const file = path.join(root, 'a.png');
    fs.writeFileSync(file, 'x');
    const result = await services.uploadImage({
      url: `http://127.0.0.1:${port}/api.php`, headers: {},
      fileField: 'fileToUpload', filePath: file, fileName: 'a.png', timeoutMs: 2000
    });
    expect(result).toMatchObject({ ok: true, status: 200 });
    expect(result.body).toBe('https://files.catbox.moe/abc.png');
  });
  it('imgloc 形态端到端：字段名 image、响应顶层 url 自动识别（2026-12-05 走查回归）', async () => {
    // imgloc.com 是自建 PHP 图床：POST /upload.php、文件字段 image、响应 { ok, url }、匿名上传。
    // 主人此前按 Chevereto 路径 /api/1/upload 配置被网关 405 拒绝——这里固化正确形态的全链路。
    const port = await listen();
    const url = (path = '/upload.php') => `http://127.0.0.1:${port}${path}`;
    respond = (req, res) => {
      const body = seen.body.toString('utf8');
      res.writeHead(body.includes('name="image"') ? 200 : 400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body.includes('name="image"')
        ? { ok: true, url: 'https://imgloc.com/i/202612/abc.png' }
        : { ok: false, code: 'no_file', message: '未接收到图片数据。' }));
    };
    const services = create({ tmpdir });
    const file = path.join(root, '图.png');
    fs.writeFileSync(file, Buffer.from('png-bytes'));

    // 字段名按 imgloc：成功，且顶层 url 被页面侧级联识别
    const good = await services.uploadImage({
      url: url('/upload.php'), headers: {},
      fileField: 'image', filePath: file, fileName: '图-20261205-aaaaaa.png', timeoutMs: 2000
    });
    expect(good).toMatchObject({ ok: true, status: 200 });
    expect(JSON.parse(good.body).url).toBe('https://imgloc.com/i/202612/abc.png');
    expect(seen.body.toString('utf8')).toContain('filename="图-20261205-aaaaaa.png"');

    // 字段名保持默认 file（主人没开高级选项的形态）：图床给出中文原因
    const wrong = await services.uploadImage({
      url: url('/upload.php'), headers: {},
      fileField: 'file', filePath: file, fileName: '图.png', timeoutMs: 2000
    });
    expect(wrong).toMatchObject({ ok: false, status: 400 });
  });

  it('重定向跟随：308 保留方法与请求体到达新地址（sm.ms → s.ee 迁移场景）', async () => {
    const port = await listen();
    const url = (path = '/v1/upload') => `http://127.0.0.1:${port}${path}`;
    const finalBodies = [];
    respond = (req, res) => {
      // 旧地址 308 到新路径；新路径收到的请求带完整 multipart 与自定义头
      if (req.url === '/v1/upload') {
        res.writeHead(308, { Location: '/v1/file/upload' });
        res.end();
        return;
      }
      finalBodies.push({ url: req.url, auth: req.headers.authorization, body: seen.body.toString('utf8') });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ code: 'success', data: { url: 'https://s.ee/i/a.png' } }));
    };
    const services = create({ tmpdir });
    const file = path.join(root, 'a.png');
    fs.writeFileSync(file, 'x');
    const result = await services.uploadImage({
      url: url('/v1/upload'),
      headers: { Authorization: 'Bearer img-token-123' },
      fileField: 'image', filePath: file, fileName: 'a.png', timeoutMs: 2000
    });
    expect(result).toMatchObject({ ok: true, status: 200 });
    expect(finalBodies).toHaveLength(1);
    expect(finalBodies[0].url).toBe('/v1/file/upload');
    // 自定义头（含 Token）跟随到新地址
    expect(finalBodies[0].auth).toBe('Bearer img-token-123');
    expect(finalBodies[0].body).toContain('name="image"');
  });

  it('重定向超过上限时按失败收尾，不无限跟随', async () => {
    const port = await listen();
    respond = (req, res) => {
      // 每一跳都再 308 到自己：永远跳不完
      res.writeHead(308, { Location: '/next' });
      res.end();
    };
    const services = create({ tmpdir });
    const file = path.join(root, 'a.png');
    fs.writeFileSync(file, 'x');
    const result = await services.uploadImage({
      url: `http://127.0.0.1:${port}/start`, headers: {},
      fileField: 'file', filePath: file, fileName: 'a.png', timeoutMs: 2000
    });
    expect(result.ok).toBe(false);
    expect(result.status).toBeGreaterThanOrEqual(300);
  });
  it('连接被拒绝与非法地址如实报告', async () => {
    const services = create({ tmpdir });
    const file = path.join(root, 'a.png');
    fs.writeFileSync(file, 'x');
    // 没有服务监听的端口
    const refused = await services.uploadImage({
      url: 'http://127.0.0.1:1/up', headers: {}, fileField: 'file', filePath: file, fileName: 'a.png', timeoutMs: 2000
    });
    expect(refused).toMatchObject({ ok: false, reason: 'network' });
    expect(JSON.stringify(refused)).not.toContain('Authorization');
    expect(await services.uploadImage({ url: 'not a url', headers: {}, fileField: 'file', filePath: file, fileName: 'a.png' }))
      .toMatchObject({ ok: false, reason: 'bad-url' });
    expect(await services.uploadImage({ url: 'ftp://x/up', headers: {}, fileField: 'file', filePath: file, fileName: 'a.png' }))
      .toMatchObject({ ok: false, reason: 'bad-url' });
    expect(await services.uploadImage({ url: 'http://127.0.0.1:1/up', headers: {}, fileField: 'file', filePath: path.join(root, 'gone.png'), fileName: 'a.png' }))
      .toMatchObject({ ok: false, reason: 'read-file' });
  });
});
