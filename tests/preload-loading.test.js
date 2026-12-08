import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Electron 按离 preload 最近的 package.json 的 type 字段决定 .js 是 CommonJS 还是 ES 模块。
// 两个插件的根目录都是 "type": "module"（为了 vite.config.js），开发模式下插件目录就是项目目录，
// 名为 preload.js 的文件会被当成 ES 模块加载，报「require is not defined」，页面上拿不到任何 preload 接口。
// 正式安装包里没有 package.json，所以这个问题只在开发模式出现，浏览器里的 E2E 也发现不了。
const root = fileURLToPath(new URL('..', import.meta.url));

function moduleTypeOf(file) {
  const extension = path.extname(file);
  if (extension === '.cjs') return 'commonjs';
  if (extension === '.mjs') return 'module';
  let dir = path.dirname(file);
  while (true) {
    const manifest = path.join(dir, 'package.json');
    if (fs.existsSync(manifest)) {
      const type = JSON.parse(fs.readFileSync(manifest, 'utf8')).type;
      if (type) return type;
    }
    const parent = path.dirname(dir);
    if (parent === dir) return 'commonjs';
    dir = parent;
  }
}

for (const plugin of ['plugin', 'transfer']) {
  describe(`${plugin} 的 preload`, () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, plugin, 'plugin.json'), 'utf8'));
    const preload = path.join(root, plugin, manifest.preload);

    it('文件存在，并且在开发模式下也会被当作 CommonJS 加载', () => {
      expect(fs.existsSync(preload)).toBe(true);
      expect(moduleTypeOf(preload)).toBe('commonjs');
    });

    it('构建时会被复制进插件包', () => {
      const copyScript = fs.readFileSync(path.join(root, plugin, 'scripts/copy-plugin-files.mjs'), 'utf8');
      expect(copyScript).toContain(path.basename(preload));
    });

    it('子窗口声明的 preload 与清单里是同一个文件', () => {
      const main = fs.readFileSync(path.join(root, plugin, 'src/main.js'), 'utf8');
      const declared = [...main.matchAll(/preload:\s*'([^']+)'/g)].map((match) => match[1]);
      // 大古截图有截图覆盖层和固定图两个子窗口；大古快传没有子窗口
      expect(declared).toEqual(declared.map(() => manifest.preload));
      expect(declared.length).toBe(plugin === 'plugin' ? 2 : 0);
    });
  });
}
