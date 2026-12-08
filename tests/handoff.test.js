import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import handoff from '../shared/dagu-transfer-shared.cjs';
import { findSharedDrift } from '../scripts/shared-files.mjs';

// 2026-11-24 09:05:07
const fixedNow = () => new Date(2026, 10, 24, 9, 5, 7);
const zero = () => 0;

describe('共用约定的唯一文件名', () => {
  it('追加日期、时间与 6 位小写字母数字后缀', () => {
    expect(handoff.uniqueFileName('报告.pdf', { now: fixedNow(), random: zero })).toBe('报告-20261124-090507-aaaaaa.pdf');
    // 36^6 - 1 的最大值映射成全 9，随机数不会越界
    const largest = 2176782335 / 2176782336;
    expect(handoff.uniqueFileName('a', { now: fixedNow(), random: () => largest })).toBe('a-20261124-090507-999999');
  });

  it('已经是唯一命名的文件名原样保留，不会叠两层后缀', () => {
    const name = '截图-20261124-090507-abc123.png';
    expect(handoff.uniqueFileName(name, { now: fixedNow(), random: zero })).toBe(name);
  });

  it('force 时去掉旧后缀换一个新的', () => {
    expect(handoff.uniqueFileName('截图-20261124-090507-abc123.png', { now: fixedNow(), random: zero, force: true }))
      .toBe('截图-20261124-090507-aaaaaa.png');
  });

  it('丢掉目录部分，并替换 Windows 与 POSIX 都不允许的字符', () => {
    expect(handoff.uniqueFileName('C:\\dir\\sub/a:b*c.txt', { now: fixedNow(), random: zero }))
      .toBe('a_b_c-20261124-090507-aaaaaa.txt');
  });

  it('没有可用名称时用「文件」代替', () => {
    expect(handoff.uniqueFileName('', { now: fixedNow(), random: zero })).toBe('文件-20261124-090507-aaaaaa');
  });
});

describe('共用约定的跳转 token', () => {
  it('编码后再解码得到原文件名', () => {
    const fileName = handoff.buildShareFileName('截图', { now: fixedNow(), random: zero });
    expect(fileName).toBe('截图-20261124-090507-aaaaaa.png');
    expect(handoff.decodeShareToken(handoff.encodeShareToken(fileName))).toBe(fileName);
    expect(handoff.encodeShareToken(fileName)).toMatch(/^dagu-transfer-share:[A-Za-z0-9._~%+-]+$/);
  });

  it('拒绝约定之外的文件名，读取范围无法逃出交接目录', () => {
    const encode = handoff.encodeShareToken;
    expect(handoff.decodeShareToken('dagu-transfer-share:..%2Fsecret.png')).toBe('');
    expect(handoff.decodeShareToken(encode('截图-20261124-090507-abc123.txt'))).toBe('');
    expect(handoff.decodeShareToken(encode('../截图-20261124-090507-abc123.png'))).toBe('');
    expect(handoff.decodeShareToken('dagu-transfer-share:%ZZ')).toBe('');
    expect(handoff.decodeShareToken('https://example.com/x.png')).toBe('');
    expect(handoff.decodeShareToken('')).toBe('');
    expect(handoff.decodeShareToken(undefined)).toBe('');
  });

  it('只为合法的交接文件名拼路径', () => {
    expect(handoff.shareFilePath('C:\\Temp', '图片-20261124-090507-abc123.png'))
      .toBe(path.join('C:\\Temp', 'dagu-transfer', '图片-20261124-090507-abc123.png'));
    expect(handoff.shareFilePath('C:\\Temp', '..\\other.png')).toBe('');
  });
});

describe('共用约定的路径文本清理', () => {
  it('去掉首尾空白与成对引号（「复制为路径」会带引号）', () => {
    expect(handoff.unquotePath('  "C:\\a b\\c.txt"  ')).toBe('C:\\a b\\c.txt');
    expect(handoff.unquotePath("'C:/x.txt'")).toBe('C:/x.txt');
    expect(handoff.unquotePath('  /home/wjj/a.zip ')).toBe('/home/wjj/a.zip');
  });

  it('只有一侧引号、或引号不成对时原样保留', () => {
    expect(handoff.unquotePath('"C:\\a.txt')).toBe('"C:\\a.txt');
    expect(handoff.unquotePath('"')).toBe('"');
    expect(handoff.unquotePath('"\'')).toBe('"\'');
  });

  it('不是字符串时按空处理', () => {
    expect(handoff.unquotePath(undefined)).toBe('');
    expect(handoff.unquotePath(null)).toBe('');
    expect(handoff.unquotePath(42)).toBe('42');
  });
});

describe('两个插件之间的跳转契约', () => {
  const manifestUrl = new URL('../transfer/plugin.json', import.meta.url);

  it('共用约定里的标题与指令名和大古快传的 plugin.json 一致，正则能匹配真实 token', () => {
    const manifest = JSON.parse(fs.readFileSync(manifestUrl, 'utf8'));
    const [title, command] = handoff.redirectLabel();
    expect(manifest.title).toBe(title);
    const feature = manifest.features.find((item) => item.code === 'share');
    const cmd = feature.cmds.find((item) => item.type === 'regex');
    expect(cmd.label).toBe(command);
    const literal = /^\/(.+)\/([a-z]*)$/.exec(cmd.match);
    const pattern = new RegExp(literal[1], literal[2]);
    const token = handoff.encodeShareToken(handoff.buildShareFileName());
    expect(pattern.test(token)).toBe(true);
    expect(pattern.test('普通文本')).toBe(false);
    expect(cmd.minLength).toBeLessThanOrEqual(token.length);
    expect(cmd.maxLength).toBeGreaterThanOrEqual(token.length);
  });

  it('两个插件目录内的副本都和源文件一致', () => {
    expect(findSharedDrift()).toEqual([]);
  });
});

describe('共用约定的交接文件写入', () => {
  const tmpRoots = [];

  const makeWriter = (options = {}) => {
    const tmpdir = fs.mkdtempSync(path.join(os.tmpdir(), 'dagu-handoff-test-'));
    tmpRoots.push(tmpdir);
    return handoff.createShareWriter({ fs, tmpdir, ...options });
  };

  afterEach(() => {
    tmpRoots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true }));
  });

  it('写入交接目录并返回文件名、token 与跳转标签', () => {
    const writer = makeWriter({ now: fixedNow, random: zero });
    const share = writer.write(Buffer.from('png-bytes').toString('base64'));
    expect(share).toEqual({
      fileName: '截图-20261124-090507-aaaaaa.png',
      token: 'dagu-transfer-share:%E6%88%AA%E5%9B%BE-20261124-090507-aaaaaa.png',
      label: ['大古快传', '接收分享']
    });
    expect(fs.readFileSync(path.join(writer.dir, share.fileName), 'utf8')).toBe('png-bytes');
  });

  it('写入时清理超过 24 小时的旧交接文件，其它文件不动', () => {
    let clock = new Date(2026, 10, 24, 12, 0, 0).getTime();
    const writer = makeWriter({ now: () => new Date(clock), random: zero });
    const at = (hoursAgo) => new Date(clock - hoursAgo * 3600 * 1000);
    const stale = handoff.buildShareFileName('截图', { now: at(25), random: zero });
    const recent = handoff.buildShareFileName('图片', { now: at(1), random: zero });
    fs.mkdirSync(writer.dir, { recursive: true });
    for (const [name, date] of [[stale, at(25)], [`${stale}.ack`, at(25)], [recent, at(1)], ['notes.txt', at(48)]]) {
      fs.writeFileSync(path.join(writer.dir, name), 'x');
      fs.utimesSync(path.join(writer.dir, name), date, date);
    }
    clock += 1000;
    writer.write('');
    expect(fs.readdirSync(writer.dir).sort())
      .toEqual([recent, 'notes.txt', '截图-20261124-120001-aaaaaa.png'].sort());
  });

  it('discard 只删除交接目录里名字合法的文件', () => {
    const writer = makeWriter();
    const share = writer.write('');
    fs.writeFileSync(path.join(writer.dir, 'notes.txt'), 'keep');
    expect(writer.discard(share.fileName)).toBe(true);
    expect(fs.existsSync(path.join(writer.dir, share.fileName))).toBe(false);
    expect(writer.discard('notes.txt')).toBe(false);
    expect(writer.discard('../../escape.png')).toBe(false);
    expect(fs.readFileSync(path.join(writer.dir, 'notes.txt'), 'utf8')).toBe('keep');
  });

  it('快传确认接手后留下确认文件；discard 连同确认文件一起删除', () => {
    const writer = makeWriter();
    const share = writer.write('');
    const ackPath = path.join(writer.dir, `${share.fileName}.ack`);
    expect(writer.isAcked(share.fileName)).toBe(false);

    expect(writer.ack(share.fileName)).toBe(true);
    expect(fs.existsSync(ackPath)).toBe(true);
    expect(writer.isAcked(share.fileName)).toBe(true);

    expect(writer.clearAck(share.fileName)).toBe(true);
    expect(writer.isAcked(share.fileName)).toBe(false);

    writer.ack(share.fileName);
    writer.discard(share.fileName);
    expect(fs.existsSync(ackPath)).toBe(false);
  });

  it('对约定之外的名字拒绝留下或查询确认文件', () => {
    const writer = makeWriter();
    fs.mkdirSync(writer.dir, { recursive: true });
    fs.writeFileSync(path.join(writer.dir, 'notes.txt'), 'x');
    expect(writer.ack('notes.txt')).toBe(false);
    expect(writer.isAcked('notes.txt')).toBe(false);
    expect(writer.isAcked('../../escape.png')).toBe(false);
    expect(fs.existsSync(path.join(writer.dir, 'notes.txt.ack'))).toBe(false);
  });
});
