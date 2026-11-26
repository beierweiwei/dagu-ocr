import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { remotePathProblem } from '../../transfer/src/core/scp-args.js';
import handoff from '../../shared/dagu-transfer-shared.cjs';

const pluginRoot = fileURLToPath(new URL('../../transfer/', import.meta.url));
const manifest = JSON.parse(fs.readFileSync(path.join(pluginRoot, 'plugin.json'), 'utf8'));

// 宿主把 match 字段里 /正则/_flags 形式的字面量解析成 RegExp。
const toPattern = (literal) => {
  const [, body, flags] = /^\/(.+)\/([a-z]*)$/.exec(literal);
  return new RegExp(body, flags);
};

const regexCommand = (code, label) => {
  const feature = manifest.features.find((item) => item.code === code);
  return feature.cmds.find((item) => item.label === label);
};

describe('大古快传的正则指令', () => {
  it('「下载远端文件」只对远端绝对路径出现；它能匹配的文本，流程也都认作可用的路径', () => {
    const cmd = regexCommand('download', '下载远端文件');
    const pattern = toPattern(cmd.match);
    for (const path of ['/home/wjj/a.zip', '/C:/Users/x/a b.txt', '/var/log/nginx/error.log', '/报告.pdf']) {
      expect(pattern.test(path)).toBe(true);
      expect(remotePathProblem(path)).toBe('');
    }
    for (const text of ['下载文件', 'a/b.zip', '/', '相对路径', 'https://example.com/a.zip', ' /leading-space.zip']) {
      expect(pattern.test(text)).toBe(false);
    }
    expect(cmd.minLength).toBeLessThanOrEqual(2);
    expect(cmd.maxLength).toBeGreaterThanOrEqual(4096);
  });

  it('「分享本地文件」对本地 Windows 路径出现，「复制为路径」带的成对引号不影响，不成对的引号不算', () => {
    const cmd = regexCommand('share', '分享本地文件');
    const pattern = toPattern(cmd.match);
    const localPaths = [
      'C:\\Users\\wjj\\a b.txt',
      '"C:\\Users\\wjj\\a b.txt"',
      'D:/x/y.zip',
      "'C:/x/y.zip'",
      'C:\\下载\\报告-20261124-090507-abc123.pdf'
    ];
    for (const path of localPaths) {
      expect(pattern.test(path)).toBe(true);
      expect(handoff.unquotePath(path)).toMatch(/^[A-Za-z]:[\\/]/);
    }
    const notPaths = [
      '/home/wjj/a.zip',
      '下载文件',
      'C:',
      'relative\\a.txt',
      'C:rel\\a.txt',
      'abc',
      'https://example.com/C:/x',
      'dagu-transfer-share:x',
      // 引号不成对
      '"C:\\a.txt',
      'C:\\a.txt"',
      "C:/a.txt'"
    ];
    for (const text of notPaths) {
      expect(pattern.test(text)).toBe(false);
    }
  });

  it('本地路径只触发上传、远端路径只触发下载，两条指令不会同时出现', () => {
    const upload = toPattern(regexCommand('share', '分享本地文件').match);
    const download = toPattern(regexCommand('download', '下载远端文件').match);
    expect(upload.test('C:\\a.txt')).toBe(true);
    expect(download.test('C:\\a.txt')).toBe(false);
    expect(upload.test('/home/wjj/a.zip')).toBe(false);
    expect(download.test('/home/wjj/a.zip')).toBe(true);
  });

  it('「接收分享」只对大古截图的交接 token 出现，别的文本不会让它出现', () => {
    const pattern = toPattern(regexCommand('share', '接收分享').match);
    expect(pattern.test(handoff.encodeShareToken(handoff.buildShareFileName()))).toBe(true);
    for (const text of ['/home/wjj/截图-20261124-090507-abc123.png', '普通文本', 'dagu-transfer-share', 'dagu-transfer-share://x.png', 'C:\\截图-20261124-090507-abc123.png']) {
      expect(pattern.test(text)).toBe(false);
    }
    // 指令的正则只看外形；名字不合规的 token 外形上能匹配，由解码那一层拒绝
    expect(pattern.test('dagu-transfer-share:..%2Fsecret.png')).toBe(true);
    expect(handoff.decodeShareToken('dagu-transfer-share:..%2Fsecret.png')).toBe('');
  });
});

describe('大古快传清单里的图标', () => {
  const copyScript = fs.readFileSync(path.join(pluginRoot, 'scripts/copy-plugin-files.mjs'), 'utf8');
  const iconOf = (code) => manifest.features.find((feature) => feature.code === code).icon;

  it('logo 和每个功能的图标都是插件目录里真实存在的文件，并且会被打进插件包', () => {
    for (const icon of [manifest.logo, ...manifest.features.map((feature) => feature.icon)]) {
      expect(icon).toBeTruthy();
      expect(fs.existsSync(path.join(pluginRoot, icon))).toBe(true);
      expect(copyScript).toContain(path.basename(icon));
    }
  });

  it('下载功能的图标与上传不同：启动器的「最佳匹配」里靠图标区分上传和下载', () => {
    expect(iconOf('download')).not.toBe(iconOf('share'));
    expect(iconOf('share')).toBe(manifest.logo);
  });
});
