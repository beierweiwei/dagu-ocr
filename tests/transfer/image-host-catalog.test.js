import { describe, expect, it } from 'vitest';
import { IMAGE_HOST_CATALOG } from '../../transfer/src/setup/image-host-catalog.js';
import { normalizeTarget, validateTarget } from '../../transfer/src/core/targets.js';

describe('内置图床目录的数据完整性', () => {
  it('每个条目字段齐全，验证日期是 YYYY-MM 格式', () => {
    expect(IMAGE_HOST_CATALOG.length).toBeGreaterThan(0);
    for (const entry of IMAGE_HOST_CATALOG) {
      expect(entry.id, entry.id).toMatch(/^[a-z0-9-]+$/);
      expect(entry.name, entry.id).toBeTruthy();
      expect(entry.api, entry.id).toMatch(/^https?:\/\//);
      expect(entry.fileNameField, entry.id).toEqual(expect.any(String));
      expect(entry.responsePath, entry.id).toEqual(expect.any(String));
      expect(entry.urlPrefix, entry.id).toEqual(expect.any(String));
      expect(entry.needsToken, entry.id).toEqual(expect.any(Boolean));
      expect(entry.note, entry.id).toBeTruthy();
      expect(entry.verified, entry.id).toMatch(/^\d{4}-\d{2}$/);
    }
  });

  it('免 Token 的条目排在前面（默认选择热门免 token 的优先）', () => {
    const firstNeedsToken = IMAGE_HOST_CATALOG.findIndex((entry) => entry.needsToken);
    expect(firstNeedsToken).toBeGreaterThanOrEqual(0);
    expect(IMAGE_HOST_CATALOG.slice(firstNeedsToken).every((entry) => entry.needsToken)).toBe(true);
    expect(IMAGE_HOST_CATALOG.slice(0, firstNeedsToken).every((entry) => !entry.needsToken)).toBe(true);
  });

  it('没有重复的 id、名称或地址', () => {
    const ids = IMAGE_HOST_CATALOG.map((entry) => entry.id);
    const names = IMAGE_HOST_CATALOG.map((entry) => entry.name.toLowerCase());
    const apis = IMAGE_HOST_CATALOG.map((entry) => entry.api);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(names).size).toBe(names.length);
    expect(new Set(apis).size).toBe(apis.length);
  });

  it('每个条目的已知值都能通过目标校验（预填进表单后用户直接可保存，需 Token 的空 Token 也不阻断）', () => {
    for (const entry of IMAGE_HOST_CATALOG) {
      // ImgBB / FreeImage 的 key 预填在地址「?key=」后面，key 留空也必须能通过校验（提醒不阻断）
      const target = normalizeTarget({ type: 'imagehost', name: entry.name, ...entry, token: '' });
      expect(validateTarget(target), entry.id).toEqual({});
    }
  });
});
