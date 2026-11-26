// 配置页的草稿：所有改动先留在草稿里，点「保存设置」才写入存储。这里都是纯函数，不碰存储和界面。

import { CONTROL_CHARS } from '../core/scp-args.js';
import { normalizeTarget, validateTarget } from '../core/targets.js';

export function createDraft(config) {
  return {
    targets: (config?.targets || []).map((target) => ({ ...target })),
    downloadDir: config?.downloadDir || '',
    syncSecrets: config?.syncSecrets === true
  };
}

// 新建目标的表单初值。
export function newTargetForm(type) {
  return { ...normalizeTarget({ type }), password: '' };
}

// 只比较用户能改的内容；目标的先后顺序不同也算有改动。
const fingerprint = (draft) => JSON.stringify([draft.targets, draft.downloadDir, draft.syncSecrets]);

export function isDirty(draft, saved) {
  return fingerprint(draft) !== fingerprint(createDraft(saved));
}

// 把表单里的目标加进草稿（已有同一个 id 时原地替换）。返回 { draft, errors }，errors 为空对象表示成功。
export function upsertTarget(draft, form) {
  const errors = validateTarget(form, draft.targets.filter((item) => item.id !== form.id));
  const password = form.type === 'ssh' ? String(form.password ?? '') : '';
  // askpass 辅助脚本按行输出密码，所以密码里不能有换行或其它控制字符。
  if (!errors.password && CONTROL_CHARS.test(password)) errors.password = '密码不能包含换行或控制字符';
  if (Object.keys(errors).length) return { draft, errors };

  const target = { ...normalizeTarget(form), ...(password ? { password } : {}) };
  const index = draft.targets.findIndex((item) => item.id === target.id);
  const targets = index < 0 ? [...draft.targets, target] : draft.targets.map((item) => (item.id === target.id ? target : item));
  return { draft: { ...draft, targets }, errors: {} };
}

export function removeTarget(draft, id) {
  return { ...draft, targets: draft.targets.filter((item) => item.id !== id) };
}

// 上下移动目标；移出列表边界时原样返回。
export function moveTarget(draft, id, offset) {
  const from = draft.targets.findIndex((item) => item.id === id);
  const to = from + offset;
  if (from < 0 || to < 0 || to >= draft.targets.length) return draft;
  const targets = [...draft.targets];
  [targets[from], targets[to]] = [targets[to], targets[from]];
  return { ...draft, targets };
}
