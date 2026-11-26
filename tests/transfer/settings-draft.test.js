import { describe, expect, it } from 'vitest';
import { createDraft, isDirty, moveTarget, newTargetForm, removeTarget, upsertTarget } from '../../transfer/src/setup/settings-draft.js';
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
