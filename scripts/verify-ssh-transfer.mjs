// 用真实的 scp 与 SSH 服务端验证传输链路。只连参数指定的目标，不涉及任何外部服务器。
//
// 免密登录（必填参数）：
//   DAGU_SSH_TARGET=user@127.0.0.1 DAGU_SSH_PORT=2222 \
//   DAGU_SSH_KEY=<私钥> DAGU_SSH_KNOWN_HOSTS=<known_hosts> DAGU_SSH_REMOTE_DIR=<远端可写目录> \
//   node scripts/verify-ssh-transfer.mjs
// 前置：准备一个可用的 SSH 目标（本机自测时起一个只监听回环地址的临时 sshd 即可，做法见
// docs/requirements-transfer.md 的「测试要求」）。
//
// 密码登录（可选，给齐下面四个参数才会跑）：
//   DAGU_SSH_PASSWORD_TARGET=dagu_sftp_test@127.0.0.1 DAGU_SSH_PASSWORD_PORT=22 \
//   DAGU_SSH_PASSWORD_FILE=<存有密码的文件> DAGU_SSH_PASSWORD_KNOWN_HOSTS=<单独的 known_hosts> \
//   DAGU_SSH_PASSWORD_REMOTE_DIR=/C:/ProgramData/dagu-sshd-test/remote \
// 前置：node scripts/temp-sshd-password.mjs setup（建一个临时本地账户；验证完执行 teardown）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { buildDownloadArgs, buildUploadArgs, describeScpFailure, joinRemotePath } from '../transfer/src/core/scp-args.js';

const require = createRequire(import.meta.url);
const { createTransferServices } = require('../transfer/node/transfer-services.cjs');
const services = createTransferServices();

const REQUIRED = ['DAGU_SSH_TARGET', 'DAGU_SSH_PORT', 'DAGU_SSH_KEY', 'DAGU_SSH_KNOWN_HOSTS', 'DAGU_SSH_REMOTE_DIR'];
const missing = REQUIRED.filter((name) => !process.env[name]);
if (missing.length) {
  console.error(`缺少参数：${missing.join('、')}`);
  process.exit(2);
}

const target = {
  target: process.env.DAGU_SSH_TARGET,
  port: process.env.DAGU_SSH_PORT,
  remoteDir: process.env.DAGU_SSH_REMOTE_DIR
};

const PASSWORD_PARAMS = ['DAGU_SSH_PASSWORD_TARGET', 'DAGU_SSH_PASSWORD_FILE', 'DAGU_SSH_PASSWORD_KNOWN_HOSTS', 'DAGU_SSH_PASSWORD_REMOTE_DIR'];
const passwordTarget = PASSWORD_PARAMS.every((name) => process.env[name])
  ? {
      target: process.env.DAGU_SSH_PASSWORD_TARGET,
      port: process.env.DAGU_SSH_PASSWORD_PORT || '22',
      remoteDir: process.env.DAGU_SSH_PASSWORD_REMOTE_DIR,
      password: fs.readFileSync(process.env.DAGU_SSH_PASSWORD_FILE, 'utf8').trim(),
      knownHosts: process.env.DAGU_SSH_PASSWORD_KNOWN_HOSTS
    }
  : null;

// 测试用的 known_hosts（和免密登录用的私钥）不走 ~/.ssh，通过额外参数传给 scp。
const withKey = (args) => [
  args[0],
  '-i', process.env.DAGU_SSH_KEY,
  '-o', 'IdentitiesOnly=yes',
  '-o', `UserKnownHostsFile=${process.env.DAGU_SSH_KNOWN_HOSTS}`,
  ...args.slice(1)
];
const withKnownHosts = (file) => (args) => [args[0], '-o', `UserKnownHostsFile=${file}`, ...args.slice(1)];

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dagu-ssh-verify-'));
const scpBinary = services.scpBinary();
const results = [];

const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
};

// 跑一次 scp；expectMessage 为空表示应当成功，否则失败提示应当正好是这句话。
async function transfer(direction, args, cwd, expectMessage = '', { password } = {}) {
  const request = password ? { args, cwd, password } : { args, cwd };
  const result = await services.runScp(request);
  const message = result.ok ? '' : describeScpFailure({
    ...result,
    direction,
    auth: password ? 'password' : 'key'
  });
  const ok = expectMessage ? message === expectMessage : result.ok;
  check(`${direction}：${expectMessage || '传输成功'}`, ok, ok ? '' : `实际提示「${message}」，退出码 ${result.code}`);
  return result;
}

const askpassDir = path.join(os.tmpdir(), 'dagu-transfer-askpass');
const askpassLeftovers = () => (fs.existsSync(askpassDir) ? fs.readdirSync(askpassDir) : []);

let exitCode = 1;
try {
  console.log(`scp: ${scpBinary}\n目标: ${target.target}:${target.port}\n`);

  const uploadDir = path.join(root, '待上传 目录');
  fs.mkdirSync(uploadDir);
  const sourceName = '截图-20261124-090507-abc123.png';
  const payload = Buffer.from(`真实 scp 传输内容 ${Date.now()}`);
  fs.writeFileSync(path.join(uploadDir, sourceName), payload);

  const remoteName = services.uniqueName(sourceName);
  check('已是唯一命名的文件不重复加后缀', remoteName === sourceName, remoteName);

  await transfer('upload', withKey(buildUploadArgs({ ...target, localName: sourceName, remoteName })), uploadDir);
  const remotePath = joinRemotePath(target.remoteDir, remoteName);
  check('远端文件存在且内容一致', fs.readFileSync(remotePath).equals(payload), remotePath);

  const downloadDir = path.join(root, '新下载 目录');
  const downloadName = services.uniqueName('下载回来的 文件.png');
  await transfer('download', withKey(buildDownloadArgs({ ...target, remotePath, localName: downloadName })), downloadDir);
  const localPath = path.join(downloadDir, downloadName);
  check('下载目录被创建，文件内容一致', fs.readFileSync(localPath).equals(payload), localPath);

  await transfer(
    'upload',
    withKey(buildUploadArgs({ ...target, localName: sourceName, remoteDir: path.join(target.remoteDir, '不存在的目录'), remoteName })),
    uploadDir,
    '远端目录不存在'
  );
  await transfer(
    'download',
    withKey(buildDownloadArgs({ ...target, remotePath: joinRemotePath(target.remoteDir, '不存在的文件.png'), localName: 'x.png' })),
    downloadDir,
    '远端文件不存在'
  );

  fs.rmSync(remotePath, { force: true });

  if (passwordTarget) {
    console.log(`\n密码登录目标: ${passwordTarget.target}:${passwordTarget.port}`);
    const decorated = withKnownHosts(passwordTarget.knownHosts);
    const base = { target: passwordTarget.target, port: passwordTarget.port, remoteDir: passwordTarget.remoteDir };
    const localPasswordDir = path.join(passwordTarget.remoteDir.replace(/^\/([A-Za-z]):/, '$1:'), '');
    const passwordSource = '密码上传-20261125-120000-abc123.txt';
    const secret = Buffer.from(`密码登录传输内容 ${Date.now()}`);
    fs.writeFileSync(path.join(uploadDir, passwordSource), secret);

    const uploaded = await transfer(
      'upload',
      decorated(buildUploadArgs({ ...base, localName: passwordSource, remoteName: passwordSource, password: passwordTarget.password })),
      uploadDir,
      '',
      { password: passwordTarget.password }
    );
    const passwordRemotePath = path.join(localPasswordDir, passwordSource);
    check('密码登录：远端文件存在且内容一致', uploaded.ok && fs.readFileSync(passwordRemotePath).equals(secret), passwordRemotePath);

    const passwordDownloadName = services.uniqueName('密码下载回来的 文件.txt');
    await transfer(
      'download',
      decorated(buildDownloadArgs({ ...base, remotePath: joinRemotePath(passwordTarget.remoteDir, passwordSource), localName: passwordDownloadName, password: passwordTarget.password })),
      downloadDir,
      '',
      { password: passwordTarget.password }
    );
    check('密码登录：下载回来的内容一致', fs.readFileSync(path.join(downloadDir, passwordDownloadName)).equals(secret), passwordDownloadName);
    fs.rmSync(passwordRemotePath, { force: true });

    const startedAt = Date.now();
    await transfer(
      'upload',
      decorated(buildUploadArgs({ ...base, localName: passwordSource, remoteName: passwordSource, password: 'definitely-wrong-1' })),
      uploadDir,
      '密码登录失败：请检查账号和密码',
      { password: 'definitely-wrong-1' }
    );
    // 只尝试一次：带着 NumberOfPasswordPrompts=1 时错密码立刻被拒。
    check('密码登录：错误密码只尝试一次，没有反复重试', Date.now() - startedAt < 10000, `${Date.now() - startedAt}ms`);

    check('密码登录：参数里没有密码', !JSON.stringify(buildUploadArgs({ ...base, localName: 'a', remoteName: 'a', password: passwordTarget.password })).includes(passwordTarget.password));
    check('密码登录：askpass 辅助脚本用完即删', askpassLeftovers().length === 0, askpassLeftovers().join('、'));
  }

  exitCode = results.every(Boolean) ? 0 : 1;
} catch (error) {
  console.error('验证脚本执行出错:', error);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} 项通过`);
  process.exit(exitCode);
}
