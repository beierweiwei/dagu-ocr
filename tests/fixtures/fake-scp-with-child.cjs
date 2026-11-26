// 假的 scp：像真的 scp 那样再启动一个子进程（相当于 ssh），并把标准输出继承给它。
// FAKE_SCP_ORPHAN 为 1 时自己立刻退出，留下子进程继续占着管道。
const { spawn } = require('node:child_process');

const lifetime = Number(process.env.FAKE_SCP_CHILD_LIFETIME || 10000);
spawn(process.execPath, ['-e', `setTimeout(() => {}, ${lifetime})`], { stdio: 'inherit', windowsHide: true });
if (process.env.FAKE_SCP_ORPHAN === '1') process.exit(0);
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, lifetime);
process.exit(0);
