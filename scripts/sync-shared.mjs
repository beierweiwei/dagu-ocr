// 把两个插件共用的源文件同步成各插件目录内的副本。
// 用法：node scripts/sync-shared.mjs [--check]
//   --check  只比对不写入，有副本不一致时以非零状态退出。
import { findSharedDrift, syncSharedFiles } from './shared-files.mjs';

if (process.argv.includes('--check')) {
  const stale = findSharedDrift();
  if (stale.length) {
    console.error(`共用文件副本与源文件不一致，请运行 npm run sync:shared：\n  ${stale.join('\n  ')}`);
    process.exit(1);
  }
  console.log('共用文件副本一致');
} else {
  syncSharedFiles();
  console.log('已同步共用文件副本');
}
