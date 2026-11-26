// 为「密码登录」的本机验证准备一个临时本地账户，验证完删除。
//   node scripts/temp-sshd-password.mjs setup     创建账户、准备目录和临时文件
//   node scripts/temp-sshd-password.mjs teardown  删除账户、授权和临时文件
//
// 验证直接连本机已经装好的 OpenSSH 服务器（Windows 可选功能，默认 22 端口，以服务身份运行），不改动它的任何配置：
// Windows 的 sshd 只有以 SYSTEM 身份运行才能给别的用户建立会话，用管理员身份临时起的 sshd 登录别的账户会卡在会话阶段。
// 需要管理员权限（创建本地账户）。账户的随机密码只写进 %TEMP%\dagu-sshd\.test-password，teardown 时删除。
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const USER = 'dagu_sftp_test';
const PORT = Number(process.env.DAGU_SSH_PORT || 22);
const stateDir = process.env.DAGU_SSHD_DIR || path.join(os.tmpdir(), 'dagu-sshd');
const passwordFile = path.join(stateDir, '.test-password');
const knownHostsFile = path.join(stateDir, 'known_hosts.password');
const remoteRoot = process.env.DAGU_TEST_REMOTE_ROOT || 'C:\\ProgramData\\dagu-sshd-test';
const remoteDir = path.join(remoteRoot, 'remote');
const profileDir = path.join('C:\\Users', USER);

const run = (command, args) => execFileSync(command, args, { stdio: 'pipe', windowsHide: true }).toString();

// 随机密码：大小写字母、数字和符号都有，满足 Windows 的复杂度要求。
// 不超过 14 个字符（net user 对更长的密码会在控制台里追问，无法自动应答）；
// 也不能含账户名（dagu_sftp_test）里连续三个字母，否则会被复杂度检查拒绝。
const FORBIDDEN = /dag|agu|sft|ftp|tes|est/i;
function randomPassword() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const body = Array.from(crypto.randomBytes(8), (byte) => alphabet[byte % alphabet.length]).join('');
    const password = `A1!${body}#x`;
    if (!FORBIDDEN.test(password)) return password;
  }
  throw new Error('没能生成合格的随机密码');
}

function createUser(password) {
  try {
    run('net', ['user', USER, password, '/add', '/expires:never', '/comment:temporary account for dagu-transfer password verification']);
  } catch {
    // 不把命令行原样带进错误信息，里面有密码。
    throw new Error(`创建临时账户 ${USER} 失败（net user 返回错误）`);
  }
}

function userExists() {
  try {
    return run('net', ['user', USER]).includes(USER);
  } catch {
    return false;
  }
}

function removeUser() {
  if (!userExists()) return true;
  try {
    run('net', ['user', USER, '/delete']);
    return true;
  } catch {
    return false;
  }
}

function grant(directory, rights) {
  fs.mkdirSync(directory, { recursive: true });
  run('icacls', [directory, '/grant', `${USER}:(OI)(CI)${rights}`]);
}

function serverReachable() {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port: PORT });
    socket.setTimeout(3000);
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('timeout', () => { socket.destroy(); resolve(false); });
    socket.once('error', () => resolve(false));
  });
}

function setup() {
  if (userExists()) throw new Error(`${USER} 已存在，请先执行 teardown`);
  const password = randomPassword();
  createUser(password);
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(passwordFile, password, 'utf8');
  // known_hosts 用单独的文件，验证过程不往用户的 ~/.ssh/known_hosts 里写东西。
  fs.writeFileSync(knownHostsFile, '', 'utf8');
  // 账户的主目录要存在；测试用的远端目录放在所有用户都能进入的 ProgramData 下（别的用户的配置目录进不去）。
  grant(profileDir, 'F');
  grant(remoteDir, 'M');
  return serverReachable().then((reachable) => {
    if (!reachable) throw new Error(`本机 ${PORT} 端口没有 SSH 服务。密码登录的验证需要本机已安装并启动 OpenSSH 服务器`);
    console.log([
      `临时账户：${USER}（密码在 ${passwordFile}）`,
      `SSH 服务：127.0.0.1:${PORT}（本机已有的 OpenSSH 服务器，未改动）`,
      `远端目录：${remoteDir}（scp 里写成 /C:/ProgramData/dagu-sshd-test/remote）`,
      `known_hosts：${knownHostsFile}`,
      '',
      '验证完成后务必执行：node scripts/temp-sshd-password.mjs teardown'
    ].join('\n'));
  });
}

function teardown() {
  const problems = [];
  if (!removeUser()) problems.push(`删除账户 ${USER} 失败，请手动执行：net user ${USER} /delete`);
  for (const target of [profileDir, remoteRoot, passwordFile, knownHostsFile]) {
    try {
      fs.rmSync(target, { recursive: true, force: true });
    } catch (error) {
      problems.push(`删除 ${target} 失败：${error.message}`);
    }
  }
  console.log(problems.length ? `清理未完成：\n- ${problems.join('\n- ')}` : `已清理：账户 ${USER}、它的目录和授权、临时文件`);
  return problems.length ? 1 : 0;
}

const action = process.argv[2];
const outcome = action === 'setup'
  ? await setup().then(() => 0, (error) => {
      console.error(`准备失败：${error.message}\n正在回滚…`);
      teardown();
      return 1;
    })
  : action === 'teardown'
    ? teardown()
    : (console.error('用法：node scripts/temp-sshd-password.mjs setup|teardown'), 2);
process.exit(outcome);
