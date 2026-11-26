import { describe, expect, it, vi } from 'vitest';
import { ACK_KEY, PENDING_KEY, acknowledgeHandoff, handoffToTransfer } from '../plugin/src/share/handoff.js';

const DATA_URL = 'data:image/png;base64,iVBORw0KGgo=';
const SHARE = {
  fileName: '截图-20261124-090507-abc123.png',
  token: 'dagu-transfer-share:%E6%88%AA%E5%9B%BE-20261124-090507-abc123.png',
  label: ['大古快传', '接收分享']
};

const createStorage = () => {
  const values = new Map();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key)
  };
};

// 宿主的跳转接口无论找没找到目标都返回成功，成功与否只能看确认信号。
const createHost = ({ onRedirect } = {}) => ({
  redirect: vi.fn((label, payload) => {
    onRedirect?.(label, payload);
    return true;
  })
});

const fast = { timeoutMs: 60, pollMs: 5 };

describe('大古截图把图片交给大古快传', () => {
  it('跳转成功：主窗口因视图退出写入确认，覆盖层据此判定交接成功', async () => {
    const storage = createStorage();
    // 跳转会让宿主把本插件视图切出，主窗口的 onPluginOut 把待确认编号写成确认标记
    const host = createHost({ onRedirect: () => acknowledgeHandoff(storage) });
    const discard = vi.fn();
    const result = await handoffToTransfer({ host, prepare: () => SHARE, discard, storage, dataUrl: DATA_URL, ...fast });

    expect(result).toEqual({ ok: true });
    expect(host.redirect).toHaveBeenCalledWith(['大古快传', '接收分享'], SHARE.token);
    expect(discard).not.toHaveBeenCalled();
    expect(storage.values.has(PENDING_KEY)).toBe(false);
    expect(storage.values.has(ACK_KEY)).toBe(false);
  });

  it('跳转接口返回成功但没有任何确认：判定为没找到大古快传，删除交接文件', async () => {
    const storage = createStorage();
    const host = createHost();
    const discard = vi.fn();
    const result = await handoffToTransfer({ host, prepare: () => SHARE, discard, storage, dataUrl: DATA_URL, ...fast });

    expect(host.redirect).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ ok: false, message: '没有找到「大古快传」：在 ZTools 插件中心安装后，可把截图分享到本地目录或 SSH 服务器' });
    expect(discard).toHaveBeenCalledWith(SHARE.fileName);
    expect(storage.values.has(PENDING_KEY)).toBe(false);
  });

  it('主窗口没有送来确认、但大古快传留下了确认文件：同样算交接成功', async () => {
    const storage = createStorage();
    const host = createHost();
    let acked = false;
    const result = await handoffToTransfer({
      host,
      prepare: () => SHARE,
      acked: () => acked,
      storage,
      dataUrl: DATA_URL,
      ...fast,
      pollMs: 5
    });
    expect(result.ok).toBe(false);

    acked = false;
    setTimeout(() => { acked = true; }, 15);
    const later = await handoffToTransfer({
      host,
      prepare: () => SHARE,
      acked: () => acked,
      storage,
      dataUrl: DATA_URL,
      ...fast
    });
    expect(later).toEqual({ ok: true });
  });

  it('跳转时宿主抛错：同样按失败处理，不把异常抛给界面', async () => {
    const storage = createStorage();
    const discard = vi.fn();
    const host = { redirect: vi.fn(() => { throw new Error('boom'); }) };
    const result = await handoffToTransfer({ host, prepare: () => SHARE, discard, storage, dataUrl: DATA_URL, ...fast });
    expect(result.ok).toBe(false);
    expect(discard).toHaveBeenCalledWith(SHARE.fileName);
  });

  it('本地存储不可用：无法确认，只能按跳转接口有没有抛错来判断', async () => {
    const host = createHost();
    const ok = await handoffToTransfer({ host, prepare: () => SHARE, discard: () => {}, dataUrl: DATA_URL });
    expect(ok).toEqual({ ok: true });
    const broken = { redirect: () => { throw new Error('boom'); } };
    const failed = await handoffToTransfer({ host: broken, prepare: () => SHARE, discard: () => {}, dataUrl: DATA_URL });
    expect(failed.ok).toBe(false);
  });

  it('跳转前先登记交接编号，并清掉上一次残留的确认', async () => {
    const storage = createStorage();
    storage.setItem(ACK_KEY, 'stale-ack');
    const host = createHost();
    await handoffToTransfer({ host, prepare: () => SHARE, discard: () => {}, storage, dataUrl: DATA_URL, ...fast });
    expect(storage.getItem(PENDING_KEY)).toBeNull();
  });

  it('普通浏览器里没有 preload：提示需要大古快传，不写文件也不跳转', async () => {
    const host = createHost();
    const result = await handoffToTransfer({ host, dataUrl: DATA_URL });
    expect(result).toEqual({ ok: false, message: '分享需要在 ZTools 中安装「大古快传」后使用' });
    expect(host.redirect).not.toHaveBeenCalled();
  });

  it('写交接文件失败或没有拿到 token：提示失败，不跳转', async () => {
    const host = createHost();
    const broken = await handoffToTransfer({ host, prepare: () => { throw new Error('disk full'); }, dataUrl: DATA_URL });
    expect(broken).toEqual({ ok: false, message: '准备分享文件失败' });
    const empty = await handoffToTransfer({ host, prepare: () => ({ fileName: 'a.png' }), dataUrl: DATA_URL });
    expect(empty).toEqual({ ok: false, message: '准备分享文件失败' });
    expect(host.redirect).not.toHaveBeenCalled();
  });
});

describe('主窗口确认交接', () => {
  it('有待确认的交接编号时，把它写成确认标记', () => {
    const storage = createStorage();
    storage.setItem(PENDING_KEY, 'nonce-1');
    expect(acknowledgeHandoff(storage)).toBe(true);
    expect(storage.getItem(ACK_KEY)).toBe('nonce-1');
  });

  it('没有待确认的交接（普通的插件退出）时什么都不写', () => {
    const storage = createStorage();
    expect(acknowledgeHandoff(storage)).toBe(false);
    expect(storage.getItem(ACK_KEY)).toBeNull();
    expect(acknowledgeHandoff(null)).toBe(false);
  });
});
