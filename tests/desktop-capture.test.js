import { describe, expect, it, vi } from 'vitest';
import {
  captureDesktop,
  captureDisplay,
  composeLayout,
  displayPixelSize,
  displaysForCapture,
  isHdrDisplay,
  isWindowsHost,
  virtualDesktopBounds
} from '../plugin/src/capture/desktop-capture.js';

const BOUNDS = { x: 0, y: 0, width: 1280, height: 720 };

// 与宿主返回的显示器对象字段一致（Electron 的 Display：colorDepth / depthPerComponent / colorSpace）。
const SDR_DISPLAY = {
  id: 1,
  bounds: BOUNDS,
  scaleFactor: 1,
  colorDepth: 24,
  depthPerComponent: 8,
  colorSpace: '{primaries:BT709, transfer:SRGB, matrix:RGB, range:FULL}'
};
const HDR_DISPLAY = {
  id: 1,
  bounds: BOUNDS,
  scaleFactor: 1,
  colorDepth: 30,
  depthPerComponent: 10,
  colorSpace: '{primaries:BT2020, transfer:scRGB linear (80 nit white), matrix:RGB, range:FULL}'
};

const WIN = { platform: 'Win32' };
const MAC = { platform: 'MacIntel' };

function desktopSource() {
  return [{
    id: 'screen:0:0',
    display_id: 1,
    thumbnail: {
      getSize: () => ({ width: 1280, height: 720 }),
      toDataURL: () => 'data:image/png;base64,FRAME'
    }
  }];
}

describe('isWindowsHost', () => {
  it('按客户端提示或平台标识判断 Windows', () => {
    expect(isWindowsHost({ platform: 'Win32' })).toBe(true);
    expect(isWindowsHost({ platform: 'Linux x86_64', userAgentData: { platform: 'Windows' } })).toBe(true);
    expect(isWindowsHost({ platform: 'MacIntel' })).toBe(false);
    expect(isWindowsHost({ platform: 'Linux x86_64' })).toBe(false);
  });

  it('拿不到平台信息时不当作 Windows', () => {
    expect(isWindowsHost(undefined)).toBe(false);
    expect(isWindowsHost({})).toBe(false);
  });
});

describe('isHdrDisplay', () => {
  it('Windows 上宿主报 10 位色深的显示器是 HDR', () => {
    expect(isHdrDisplay(HDR_DISPLAY, WIN)).toBe(true);
  });

  it('Windows 上普通 8 位 sRGB 显示器不是 HDR', () => {
    expect(isHdrDisplay(SDR_DISPLAY, WIN)).toBe(false);
  });

  it('显示器信息里没有色深字段时按非 HDR 处理', () => {
    expect(isHdrDisplay({ id: 1, bounds: BOUNDS, scaleFactor: 1 }, WIN)).toBe(false);
    expect(isHdrDisplay(null, WIN)).toBe(false);
    expect(isHdrDisplay('screen', WIN)).toBe(false);
  });

  it('色深没报上来时，HDR 色彩空间也能判定', () => {
    expect(isHdrDisplay({ colorSpace: 'HDR10 (PQ (white: 203 nits))' }, WIN)).toBe(true);
    expect(isHdrDisplay({ colorSpace: '{primaries:BT2020, transfer:LINEAR_HDR (slope 1), matrix:RGB, range:FULL}' }, WIN)).toBe(true);
    expect(isHdrDisplay({}, WIN)).toBe(false);
  });

  it('macOS 的广色域屏也报 10 位色深，但不算 HDR 问题显示器', () => {
    expect(isHdrDisplay(HDR_DISPLAY, MAC)).toBe(false);
    expect(isHdrDisplay(HDR_DISPLAY, { platform: 'MacIntel', userAgentData: { platform: 'macOS' } })).toBe(false);
    expect(isHdrDisplay(HDR_DISPLAY, undefined)).toBe(false);
  });
});

describe('captureDisplay 在 HDR 显示器上的兜底', () => {
  it('HDR 显示器不向宿主要桌面帧，直接报错交给系统截图', async () => {
    const capture = vi.fn();
    const win = { navigator: WIN, ztools: { desktopCaptureSources: capture } };

    await expect(captureDisplay(win, HDR_DISPLAY)).rejects.toThrow('HDR 显示器的桌面捕获画面异常');
    expect(capture).not.toHaveBeenCalled();
  });

  it('普通显示器照常采集', async () => {
    const capture = vi.fn(async () => desktopSource());
    const win = { navigator: WIN, ztools: { desktopCaptureSources: capture } };

    await expect(captureDisplay(win, SDR_DISPLAY)).resolves.toMatchObject({
      dataUrl: 'data:image/png;base64,FRAME',
      pixelSize: { width: 1280, height: 720 }
    });
    expect(capture).toHaveBeenCalledWith({ types: ['screen'], thumbnailSize: { width: 1280, height: 720 } });
  });
});

describe('多显示器虚拟桌面', () => {
  const RIGHT = { id: 2, bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 };
  const FIRST = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 };

  class FakeImage {
    constructor() {
      this.onload = null;
      this.onerror = null;
      this._src = '';
    }

    get src() {
      return this._src;
    }

    set src(value) {
      this._src = value;
      this.onload?.();
    }
  }

  function fakeCanvasWin(displays, navigator = MAC) {
    const draws = [];
    const doc = {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({
          fillStyle: '',
          fillRect: () => {},
          drawImage: (image, x, y, width, height) => {
            draws.push({ src: image?.src, x, y, width, height });
          },
          getImageData: () => ({ data: new Uint8ClampedArray([0, 0, 0, 255]) })
        }),
        toDataURL: () => 'data:image/png;base64,COMPOSITE'
      })
    };
    const capture = vi.fn(async ({ thumbnailSize }) => displays.map((display) => ({
      id: `screen:${display.id}:0`,
      display_id: String(display.id),
      thumbnail: {
        getSize: () => displayPixelSize(display),
        toDataURL: () => `data:image/png;base64,D${display.id}-${thumbnailSize.width}x${thumbnailSize.height}`
      }
    })));
    return {
      draws,
      win: {
        navigator,
        Image: FakeImage,
        document: doc,
        ztools: {
          getAllDisplays: () => displays,
          desktopCaptureSources: capture
        }
      },
      capture
    };
  }

  it('宿主提供 getAllDisplays 时返回全部显示器', () => {
    const displays = [SDR_DISPLAY, RIGHT];
    const win = { ztools: { getAllDisplays: () => displays } };
    expect(displaysForCapture(win)).toEqual(displays);
  });

  it('宿主没有 getAllDisplays 时退回光标所在显示器', () => {
    const win = {
      ztools: {
        getCursorScreenPoint: () => ({ x: 10, y: 20 }),
        getDisplayNearestPoint: () => SDR_DISPLAY
      }
    };
    expect(displaysForCapture(win)).toEqual([SDR_DISPLAY]);
  });

  it('虚拟桌面边界取所有显示器的并集（支持负坐标）', () => {
    const displays = [
      { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 },
      { id: 2, bounds: { x: -1280, y: -200, width: 1280, height: 720 }, scaleFactor: 1 }
    ];
    expect(virtualDesktopBounds(displays)).toEqual({ x: -1280, y: -200, width: 3200, height: 1280 });
  });

  it('混合 DPI 按最高缩放比合成，每台显示器落在虚拟桌面内的正确位置', () => {
    const displays = [
      { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 2 },
      { id: 2, bounds: { x: -1280, y: 0, width: 1280, height: 720 }, scaleFactor: 1 }
    ];
    const layout = composeLayout(displays);
    expect(layout.bounds).toEqual({ x: -1280, y: 0, width: 3200, height: 1080 });
    expect(layout.scaleFactor).toBe(2);
    expect({ width: layout.width, height: layout.height }).toEqual({ width: 6400, height: 2160 });
    expect(layout.displays.map((entry) => ({
      id: entry.display.id,
      left: entry.left,
      top: entry.top,
      width: entry.width,
      height: entry.height
    }))).toEqual([
      { id: 1, left: 2560, top: 0, width: 3840, height: 2160 },
      { id: 2, left: 0, top: 0, width: 2560, height: 1440 }
    ]);
  });

  it('并排的两台显示器按各自画面拼成一张整桌截图', async () => {
    const displays = [FIRST, RIGHT];
    const { win, capture, draws } = fakeCanvasWin(displays);

    const result = await captureDesktop(win, displays);

    expect(result.dataUrl).toBe('data:image/png;base64,COMPOSITE');
    expect(result.pixelSize).toEqual({ width: 3840, height: 1080 });
    expect(result.bounds).toEqual({ x: 0, y: 0, width: 3840, height: 1080 });
    // 两台分辨率相同，只向宿主要一次捕获源。
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledWith({ types: ['screen'], thumbnailSize: { width: 1920, height: 1080 } });
    // 过滤掉纯白兜底检测用的 16×16 采样。
    const composited = draws.filter((draw) => draw.width !== 16 || draw.height !== 16);
    expect(composited).toEqual([
      { src: 'data:image/png;base64,D1-1920x1080', x: 0, y: 0, width: 1920, height: 1080 },
      { src: 'data:image/png;base64,D2-1920x1080', x: 1920, y: 0, width: 1920, height: 1080 }
    ]);
  });

  it('任一显示器开启 HDR 时整体回退，不向宿主要桌面帧', async () => {
    const displays = [SDR_DISPLAY, { ...RIGHT, depthPerComponent: 10 }];
    const { win, capture } = fakeCanvasWin(displays, WIN);

    await expect(captureDesktop(win, displays)).rejects.toThrow('HDR 显示器的桌面捕获画面异常');
    expect(capture).not.toHaveBeenCalled();
  });
});
