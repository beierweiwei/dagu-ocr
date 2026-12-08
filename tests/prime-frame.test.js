import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createPrimeKey,
  primeCaptureFrame,
  publishPrimedFrame,
  readPrimedFrame,
  readPrimedFrameViaFetch
} from '../plugin/src/capture/prime-frame.js';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function fakeWin({ capture } = {}) {
  const store = new Map();
  const win = {
    localStorage: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, String(value)),
      removeItem: (key) => store.delete(key)
    },
    ztools: {
      desktopCaptureSources: capture || (async (options) => [{
        id: 'screen:0:0',
        display_id: 1,
        thumbnail: {
          getSize: () => ({ width: 100, height: 50 }),
          toDataURL: () => 'data:image/png;base64,FRAME'
        }
      }])
    },
    entries: () => [...store.entries()]
  };
  return win;
}

const DISPLAY = { id: 1, bounds: { x: 0, y: 0, width: 100, height: 50 }, scaleFactor: 1 };
// 与宿主返回的显示器对象字段一致：Windows 开启 HDR 时 Chromium 报 10 位色深、scRGB 色彩空间。
const HDR_DISPLAY = {
  ...DISPLAY,
  colorDepth: 30,
  depthPerComponent: 10,
  colorSpace: '{primaries:BT2020, transfer:scRGB linear (80 nit white), matrix:RGB, range:FULL}'
};

describe('createPrimeKey', () => {
  it('每次生成不同的预抓帧键', () => {
    const first = createPrimeKey();
    const second = createPrimeKey();

    expect(first).toMatch(/^dagu-ocr-capture-\d+-[a-z0-9]+$/);
    expect(second).not.toBe(first);
  });
});

describe('primeCaptureFrame', () => {
  it('抓帧成功后写入预抓帧数据', async () => {
    const win = fakeWin();
    const key = createPrimeKey();

    const capture = await primeCaptureFrame({ win, display: DISPLAY, key, delayMs: 0 });

    expect(capture.dataUrl).toBe('data:image/png;base64,FRAME');
    expect(win.entries()).toHaveLength(1);
    expect(JSON.parse(win.localStorage.getItem(key))).toMatchObject({
      dataUrl: 'data:image/png;base64,FRAME',
      pixelSize: { width: 100, height: 50 }
    });
  });

  it('等待指定延时后才开始采集', async () => {
    vi.useFakeTimers();
    const win = fakeWin();
    const key = createPrimeKey();
    primeCaptureFrame({ win, display: DISPLAY, key, delayMs: 60 });

    await vi.advanceTimersByTimeAsync(59);
    expect(win.localStorage.getItem(key)).toBeNull();

    await vi.advanceTimersByTimeAsync(1);
    expect(JSON.parse(win.localStorage.getItem(key)).dataUrl).toBe('data:image/png;base64,FRAME');
  });

  it('抓帧失败时写入失败标记，让覆盖层自行采集', async () => {
    const win = fakeWin({ capture: async () => { throw new Error('宿主不支持'); } });
    const key = createPrimeKey();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(primeCaptureFrame({ win, display: DISPLAY, key, delayMs: 0 })).resolves.toBeNull();

    expect(JSON.parse(win.localStorage.getItem(key))).toEqual({ failed: true });
    expect(warn).toHaveBeenCalled();
  });

  it('HDR 显示器不抓桌面帧，写入失败标记交给系统截图', async () => {
    const win = fakeWin();
    win.navigator = { platform: 'Win32' };
    win.ztools.desktopCaptureSources = vi.fn();
    const key = createPrimeKey();
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(primeCaptureFrame({ win, display: HDR_DISPLAY, key, delayMs: 0 })).resolves.toBeNull();

    expect(win.ztools.desktopCaptureSources).not.toHaveBeenCalled();
    expect(JSON.parse(win.localStorage.getItem(key))).toEqual({ failed: true });
  });

  it('写入超限时通知覆盖层自行采集', async () => {
    const win = fakeWin();
    const key = createPrimeKey();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(win.localStorage, 'setItem').mockImplementation(() => { throw new Error('超出配额'); });
    win.localStorage.removeItem = vi.fn();

    await expect(primeCaptureFrame({ win, display: DISPLAY, key, delayMs: 0 }))
      .resolves.toMatchObject({ dataUrl: 'data:image/png;base64,FRAME' });
    expect(win.localStorage.removeItem).toHaveBeenCalledWith(key);
    expect(win.localStorage.getItem(key)).toBeNull();
  });

  it('没有 key 或没有存储时直接返回空', async () => {
    const win = fakeWin();

    await expect(primeCaptureFrame({ win, display: DISPLAY, key: '', delayMs: 0 })).resolves.toBeNull();
    await expect(primeCaptureFrame({ win: {}, display: DISPLAY, key: 'k', delayMs: 0 })).resolves.toBeNull();
  });
});

describe('readPrimedFrame', () => {
  it('读取成功后立即删除预抓帧', async () => {
    const win = fakeWin();
    const key = createPrimeKey();
    win.localStorage.setItem(key, JSON.stringify({ dataUrl: 'data:image/png;base64,FRAME', pixelSize: { width: 1, height: 1 } }));

    await expect(readPrimedFrame({ win, key })).resolves.toMatchObject({ dataUrl: 'data:image/png;base64,FRAME' });
    expect(win.localStorage.getItem(key)).toBeNull();
  });

  it('主窗口标记失败时立即返回，不等待超时', async () => {
    const win = fakeWin();
    const key = createPrimeKey();
    win.localStorage.setItem(key, JSON.stringify({ failed: true }));
    const startedAt = Date.now();

    await expect(readPrimedFrame({ win, key, timeoutMs: 60000 })).resolves.toBeNull();

    expect(Date.now() - startedAt).toBeLessThan(200);
    expect(win.localStorage.getItem(key)).toBeNull();
  });

  it('等待超时后返回空', async () => {
    const win = fakeWin();

    await expect(readPrimedFrame({ win, key: createPrimeKey(), timeoutMs: 60, intervalMs: 10 })).resolves.toBeNull();
  });

  it('等到预抓帧出现后返回画面', async () => {
    const win = fakeWin();
    const key = createPrimeKey();
    const pending = readPrimedFrame({ win, key, timeoutMs: 500, intervalMs: 5 });

    setTimeout(() => {
      win.localStorage.setItem(key, JSON.stringify({ dataUrl: 'data:image/png;base64,LATE' }));
    }, 20);

    await expect(pending).resolves.toMatchObject({ dataUrl: 'data:image/png;base64,LATE' });
  });

  it('没有 key 或没有存储时返回空', async () => {
    const win = fakeWin();

    await expect(readPrimedFrame({ win, key: '' })).resolves.toBeNull();
    await expect(readPrimedFrame({ win: {}, key: 'k' })).resolves.toBeNull();
  });
});

// 开发模式(localStorage 按 origin 隔离)下预抓帧经 vite 内存通道交接:
// 主页面 publishPrimedFrame POST、覆盖层 readPrimedFrameViaFetch 轮询。
describe('开发通道 publishPrimedFrame / readPrimedFrameViaFetch', () => {
  function fakeFetch(handlers) {
    const calls = [];
    const fetchMock = vi.fn(async (url, options) => {
      calls.push({ url, options });
      return handlers(url, options);
    });
    return { fetchMock, calls };
  }

  it('发布成功:POST 到通道端点并返回 true', async () => {
    const { fetchMock, calls } = fakeFetch(() => ({ ok: true }));

    await expect(publishPrimedFrame({
      key: 'k1',
      payload: { dataUrl: 'data:image/png;base64,F' },
      endpoint: 'http://127.0.0.1:5173/',
      fetch: fetchMock
    })).resolves.toBe(true);

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('http://127.0.0.1:5173/@dagu-prime/k1');
    expect(calls[0].options.method).toBe('POST');
    expect(JSON.parse(calls[0].options.body)).toMatchObject({ dataUrl: 'data:image/png;base64,F' });
  });

  it('发布失败(网络层异常)返回 false 不抛出', async () => {
    const { fetchMock } = fakeFetch(() => { throw new Error('down'); });

    await expect(publishPrimedFrame({ key: 'k1', payload: {}, endpoint: 'http://x', fetch: fetchMock })).resolves.toBe(false);
  });

  it('没有 key 或端点时不发请求', async () => {
    const { fetchMock, calls } = fakeFetch(() => ({ ok: true }));

    await publishPrimedFrame({ key: '', payload: {}, endpoint: 'http://x', fetch: fetchMock });
    await publishPrimedFrame({ key: 'k', payload: {}, endpoint: '', fetch: fetchMock });

    expect(calls).toHaveLength(0);
  });

  it('primeCaptureFrame 抓帧成功时把帧发布到开发通道', async () => {
    const win = fakeWin();
    const { fetchMock, calls } = fakeFetch(() => ({ ok: true }));
    const publish = { endpoint: 'http://127.0.0.1:5173', fetch: fetchMock };
    const key = createPrimeKey();

    await primeCaptureFrame({ win, display: DISPLAY, key, delayMs: 0, publish });

    expect(calls).toHaveLength(1);
    expect(JSON.parse(calls[0].options.body)).toMatchObject({ dataUrl: 'data:image/png;base64,FRAME' });
  });

  it('primeCaptureFrame 抓帧失败时向开发通道发布失败标记', async () => {
    const win = fakeWin({ capture: async () => [] });
    const { fetchMock, calls } = fakeFetch(() => ({ ok: true }));
    const key = createPrimeKey();

    await primeCaptureFrame({
      win, display: DISPLAY, key, delayMs: 0,
      publish: { endpoint: 'http://127.0.0.1:5173', fetch: fetchMock }
    });

    expect(calls).toHaveLength(1);
    expect(JSON.parse(calls[0].options.body)).toMatchObject({ failed: true });
  });

  it('覆盖层经通道轮询,帧就绪后取走', async () => {
    let attempts = 0;
    const { fetchMock } = fakeFetch((url) => {
      attempts += 1;
      if (attempts < 3) return { ok: false, status: 404 };
      return { ok: true, json: async () => ({ dataUrl: 'data:image/png;base64,VIA' }) };
    });

    await expect(readPrimedFrameViaFetch({
      key: 'k1', base: 'http://127.0.0.1:5173/', timeoutMs: 2000, intervalMs: 5, fetch: fetchMock
    })).resolves.toMatchObject({ dataUrl: 'data:image/png;base64,VIA' });
    expect(attempts).toBe(3);
  });

  it('通道标记失败时立即返回,不等待超时', async () => {
    const { fetchMock } = fakeFetch(() => ({ ok: true, json: async () => ({ failed: true }) }));
    const startedAt = Date.now();

    await expect(readPrimedFrameViaFetch({
      key: 'k1', base: 'http://127.0.0.1:5173', timeoutMs: 60000, intervalMs: 5, fetch: fetchMock
    })).resolves.toBeNull();

    expect(Date.now() - startedAt).toBeLessThan(200);
  });

  it('超时后返回空', async () => {
    const { fetchMock } = fakeFetch(() => ({ ok: false, status: 404 }));

    await expect(readPrimedFrameViaFetch({
      key: 'k1', base: 'http://127.0.0.1:5173', timeoutMs: 60, intervalMs: 10, fetch: fetchMock
    })).resolves.toBeNull();
  });

  it('没有 key 或 base 时返回空不发请求', async () => {
    const { fetchMock, calls } = fakeFetch(() => ({ ok: true, json: async () => ({}) }));

    await readPrimedFrameViaFetch({ key: '', base: 'http://x', fetch: fetchMock });
    await readPrimedFrameViaFetch({ key: 'k', base: '', fetch: fetchMock });

    expect(calls).toHaveLength(0);
  });
});
