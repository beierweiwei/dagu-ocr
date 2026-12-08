import { describe, expect, it } from 'vitest';
import { composeTargetInput, createDraft, isDirty, moveTarget, newTargetForm, removeTarget, splitTargetForForm, upsertTarget } from '../../transfer/src/setup/settings-draft.js';
import { CONFIG_WITH_PASSWORD, TARGETS } from './fakes.js';

const OFFICE = TARGETS.find((target) => target.id === 't-office');

describe('配置页的草稿', () => {
  it('草稿是保存内容的副本，改动草稿不影响保存的内容', () => {
    const saved = { ...CONFIG_WITH_PASSWORD, lastUsedId: 't-office' };
    const draft = createDraft(saved);
    draft.targets[0].name = '改名';
    expect(saved.targets[0].name).not.toBe('改名');
    expect(draft.targets.find((target) => target.id === 't-office').password).toBe('p@ss');
    expect(draft).not.toHaveProperty('lastUsedId');
  });

  it('有没有未保存的改动：改了目标、密码、下载目录、同步开关、目标顺序都算', () => {
    const saved = CONFIG_WITH_PASSWORD;
    expect(isDirty(createDraft(saved), saved)).toBe(false);

    const renamed = createDraft(saved);
    renamed.targets[0].name = '改名';
    expect(isDirty(renamed, saved)).toBe(true);

    const reworded = createDraft(saved);
    reworded.targets.find((target) => target.id === 't-office').password = 'new';
    expect(isDirty(reworded, saved)).toBe(true);
    reworded.targets.find((target) => target.id === 't-office').password = 'p@ss';
    expect(isDirty(reworded, saved)).toBe(false);

    expect(isDirty({ ...createDraft(saved), downloadDir: 'D:\\Down' }, saved)).toBe(true);
    expect(isDirty({ ...createDraft(saved), syncSecrets: true }, saved)).toBe(true);
    expect(isDirty(moveTarget(createDraft(saved), 't-office', -1), saved)).toBe(true);
    // 改了又改回去，等于没改
    expect(isDirty(moveTarget(moveTarget(createDraft(saved), 't-office', -1), 't-office', 1), saved)).toBe(false);
  });

  it('添加目标：通过校验才加进草稿，密码跟着目标走', () => {
    const { draft, errors } = upsertTarget(createDraft({ targets: [] }), {
      ...newTargetForm('ssh'),
      name: '实验室',
      target: 'root@10.0.0.5',
      remoteDir: '/srv/share',
      password: 'p@ss'
    });
    expect(errors).toEqual({});
    expect(draft.targets).toHaveLength(1);
    expect(draft.targets[0]).toMatchObject({ name: '实验室', type: 'ssh', target: 'root@10.0.0.5', remoteDir: '/srv/share', password: 'p@ss' });
  });

  it('添加目标：校验不通过时草稿原样不动，并指出是哪个字段', () => {
    const before = createDraft({ targets: [] });
    const result = upsertTarget(before, { ...newTargetForm('ssh'), name: '' });
    expect(result.draft).toBe(before);
    expect(result.errors.name).toBe('请填写名称');
  });

  it('编辑目标：同一个 id 原地替换，位置不变；密码清空就不再带 password', () => {
    const { draft } = upsertTarget(createDraft(CONFIG_WITH_PASSWORD), { ...OFFICE, name: '公司', password: '' });
    expect(draft.targets.map((target) => target.id)).toEqual(CONFIG_WITH_PASSWORD.targets.map((target) => target.id));
    expect(draft.targets[1]).toMatchObject({ id: 't-office', name: '公司' });
    expect(draft.targets[1]).not.toHaveProperty('password');
  });

  it('名称不能和草稿里的其它目标重复；本地目录目标不会带上密码', () => {
    const base = createDraft({ targets: [{ id: 't-1', name: '本机', type: 'local', dir: 'D:\\a' }] });
    expect(upsertTarget(base, { ...newTargetForm('local'), name: '本机', dir: 'D:\\b' }).errors.name).toBe('名称已被其它目标使用');
    const { draft } = upsertTarget(base, { ...newTargetForm('local'), name: '另一处', dir: 'D:\\b', password: '多余' });
    expect(draft.targets[1]).not.toHaveProperty('password');
  });

  it('密码里不能有换行或控制字符', () => {
    const form = { ...newTargetForm('ssh'), name: '服务器', target: 'root@h', remoteDir: '/srv' };
    expect(upsertTarget(createDraft({ targets: [] }), { ...form, password: 'a\nb' }).errors.password).toBe('密码不能包含换行或控制字符');
    expect(upsertTarget(createDraft({ targets: [] }), { ...form, password: ' p@ss word&% "引号" ' }).errors).toEqual({});
  });

  it('用户名与主机互拆：编辑带账号的目标时用户名回填输入框，别名与裸主机不动', () => {
    expect(splitTargetForForm('root@10.0.0.5')).toEqual({ username: 'root', host: '10.0.0.5' });
    expect(splitTargetForForm('my-alias')).toEqual({ username: '', host: 'my-alias' });
    expect(splitTargetForForm('10.0.0.5')).toEqual({ username: '', host: '10.0.0.5' });
    // 拆不出的畸形（@ 开头、尾随 @）原样交给主机框，由目标校验去报错
    expect(splitTargetForForm('@host')).toEqual({ username: '', host: '@host' });
    expect(splitTargetForForm('user@')).toEqual({ username: '', host: 'user@' });
    expect(splitTargetForForm('')).toEqual({ username: '', host: '' });
  });

  it('拼装最终目标：用户名填了以它为准并替换主机框里的账号前缀；留空时主机框原样', () => {
    expect(composeTargetInput('admin', '10.0.0.5')).toBe('admin@10.0.0.5');
    // 主机框里已带 user@ 前缀：以用户名框为准替换
    expect(composeTargetInput('admin', 'root@10.0.0.5')).toBe('admin@10.0.0.5');
    expect(composeTargetInput('', 'root@10.0.0.5')).toBe('root@10.0.0.5');
    expect(composeTargetInput('', 'my-alias')).toBe('my-alias');
    expect(composeTargetInput('  admin  ', ' 10.0.0.5 ')).toBe('admin@10.0.0.5');
  });

  it('添加目标：用户名单独填写时存进 target 的是拼好的 user@host，主机框只填主机', () => {
    const { draft, errors } = upsertTarget(createDraft({ targets: [] }), {
      ...newTargetForm('ssh'),
      name: '实验室',
      username: 'root',
      target: '10.0.0.5',
      remoteDir: '/srv/share'
    });
    expect(errors).toEqual({});
    expect(draft.targets[0]).toMatchObject({ name: '实验室', target: 'root@10.0.0.5', remoteDir: '/srv/share' });
    // 用户名是表单专用的输入位，不进存储
    expect(draft.targets[0]).not.toHaveProperty('username');
  });

  it('用户名填了才校验：不能有空白、@ 或冒号；留空不报错', () => {
    const form = { ...newTargetForm('ssh'), name: '服务器', target: '10.0.0.5', remoteDir: '/srv' };
    expect(upsertTarget(createDraft({ targets: [] }), { ...form, username: 'a b' }).errors.username).toBe('用户名不能包含空格、@ 或冒号');
    expect(upsertTarget(createDraft({ targets: [] }), { ...form, username: 'a@b' }).errors.username).toBe('用户名不能包含空格、@ 或冒号');
    expect(upsertTarget(createDraft({ targets: [] }), { ...form, username: 'a:b' }).errors.username).toBe('用户名不能包含空格、@ 或冒号');
    expect(upsertTarget(createDraft({ targets: [] }), { ...form, username: 'a\nb' }).errors.username).toBe('用户名不能包含空格、@ 或冒号');
    expect(upsertTarget(createDraft({ targets: [] }), { ...form, username: '' }).errors).toEqual({});
    // 校验不通过时草稿原样不动
    const before = createDraft({ targets: [] });
    expect(upsertTarget(before, { ...form, username: 'a b' }).draft).toBe(before);
  });

  it('用户名替换主机框里的账号前缀后，最终目标仍要过目标校验', () => {
    // 主机框以 @ 结尾（拆不出主机）：拼出来的 admin@ 不合法，报在 SSH 目标上
    const form = { ...newTargetForm('ssh'), name: '服务器', username: 'admin', target: 'user@', remoteDir: '/srv' };
    expect(upsertTarget(createDraft({ targets: [] }), form).errors.target).toBe('只能填 user@host 或 ~/.ssh/config 中的别名');
  });

  it('编辑带账号的目标：用户名回填输入框，改了用户名保存后 target 被替换', () => {
    const before = createDraft({ targets: [{ id: 't-1', name: '实验室', type: 'ssh', target: 'root@10.0.0.5', remoteDir: '/srv' }] });
    const original = before.targets[0];
    // 模拟表单回填：splitTargetForForm 给出输入框初值
    const { username, host } = splitTargetForForm(original.target);
    expect(username).toBe('root');
    const form = { ...original, username, target: host };
    const { draft, errors } = upsertTarget(before, { ...form, username: 'admin' });
    expect(errors).toEqual({});
    expect(draft.targets[0].target).toBe('admin@10.0.0.5');
    expect(draft.targets[0].id).toBe('t-1');
    // 清空用户名保存：主机框只剩主机，target 变成裸主机（照常可用，走 ~/.ssh/config 或默认账号）
    const cleared = upsertTarget(before, { ...form, username: '' });
    expect(cleared.errors).toEqual({});
    expect(cleared.draft.targets[0].target).toBe('10.0.0.5');
  });

  it('添加图床：名称、API 地址、Token 与高级选项进草稿，Token 清空就不再带 token', () => {
    const base = createDraft({ targets: [] });
    const added = upsertTarget(base, {
      ...newTargetForm('imagehost'),
      name: '示例图床',
      api: 'https://img.example.com/api/upload',
      token: 'img-token-123',
      fileNameField: 'image',
      customHeaders: '{"X-API-Key": "k1"}',
      responsePath: 'data.links.url',
      urlPrefix: 'https://cdn.example.com'
    });
    expect(added.errors).toEqual({});
    expect(added.draft.targets[0]).toMatchObject({
      type: 'imagehost', api: 'https://img.example.com/api/upload', token: 'img-token-123',
      fileNameField: 'image', customHeaders: '{"X-API-Key": "k1"}', responsePath: 'data.links.url', urlPrefix: 'https://cdn.example.com'
    });
    // 编辑清空 Token：目标保留，token 字段不再出现
    const cleared = upsertTarget(base, { ...added.draft.targets[0], token: '' });
    expect(cleared.errors).toEqual({});
    expect(cleared.draft.targets[0]).not.toHaveProperty('token');
    expect(cleared.draft.targets[0].api).toBe('https://img.example.com/api/upload');
  });

  it('图床表单逐项校验：API 地址、Token、高级选项各自指出问题', () => {
    const base = createDraft({ targets: [] });
    const newlineToken = `a${String.fromCharCode(10)}b`;
    const result = upsertTarget(base, { ...newTargetForm('imagehost'), name: '图床', api: 'img.example.com', token: newlineToken, customHeaders: 'not-json' });
    expect(result.draft).toBe(base);
    expect(result.errors).toEqual({
      api: '必须以 http:// 或 https:// 开头',
      token: 'Token 不能包含换行或控制字符',
      customHeaders: '必须是 JSON 对象，键和值都是字符串'
    });
  });

  it('删除目标、上下移动目标', () => {
    const ids = [TARGETS[0].id, TARGETS[1].id, TARGETS[2].id];
    const base = createDraft({ targets: TARGETS });
    expect(removeTarget(base, 't-office').targets.map((target) => target.id)).toEqual([ids[0], ids[2]]);
    expect(moveTarget(base, 't-office', -1).targets.map((target) => target.id)).toEqual([ids[1], ids[0], ids[2]]);
    // 移出边界时原样返回
    expect(moveTarget(base, TARGETS[0].id, -1)).toBe(base);
    expect(moveTarget(base, TARGETS[2].id, 1)).toBe(base);
    expect(moveTarget(base, '不存在', 1)).toBe(base);
  });
});
