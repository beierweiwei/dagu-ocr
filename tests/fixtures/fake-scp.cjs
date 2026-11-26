// 假的 scp：把收到的参数原样写到 FAKE_SCP_ARGS_FILE，再按环境变量模拟退出码、报错输出与耗时。
const fs = require('node:fs');

const args = process.argv.slice(2);
if (process.env.FAKE_SCP_SLEEP) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.env.FAKE_SCP_SLEEP));
}
if (process.env.FAKE_SCP_STDERR) process.stderr.write(process.env.FAKE_SCP_STDERR);
if (process.env.FAKE_SCP_ARGS_FILE) fs.writeFileSync(process.env.FAKE_SCP_ARGS_FILE, JSON.stringify(args));
process.exit(Number(process.env.FAKE_SCP_EXIT || 0));
