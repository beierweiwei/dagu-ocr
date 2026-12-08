// 两个插件共用的源文件清单。ZTools 发布要求每个插件目录自包含，所以共用文件以
// 「一处源文件 + 各插件目录内的副本」存在，不在运行时跨插件目录引用。
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

// 每一项是 [源文件, 副本]，路径相对仓库根目录。
export const SHARED_FILES = Object.freeze([
  ['shared/dagu-transfer-shared.cjs', 'plugin/dagu-transfer-shared.cjs'],
  ['shared/dagu-transfer-shared.cjs', 'transfer/dagu-transfer-shared.cjs'],
  ['plugin/src/theme.css', 'transfer/src/shared/theme.css'],
  ['plugin/src/theme.js', 'transfer/src/shared/theme.js'],
  ['plugin/src/controls.css', 'transfer/src/shared/controls.css'],
  ['plugin/src/core/kv.js', 'transfer/src/shared/kv.js'],
  ['plugin/src/core/synced-secrets.js', 'transfer/src/shared/synced-secrets.js']
]);

const resolve = (relative) => path.join(root, relative);

// 返回内容与源文件不一致或缺失的副本路径。
export function findSharedDrift() {
  const stale = [];
  for (const [source, target] of SHARED_FILES) {
    const copy = resolve(target);
    if (!existsSync(copy) || !readFileSync(copy).equals(readFileSync(resolve(source)))) stale.push(target);
  }
  return stale;
}

export function syncSharedFiles() {
  for (const [source, target] of SHARED_FILES) {
    const copy = resolve(target);
    mkdirSync(path.dirname(copy), { recursive: true });
    copyFileSync(resolve(source), copy);
  }
}
