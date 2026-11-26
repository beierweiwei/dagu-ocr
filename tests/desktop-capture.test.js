import { describe, expect, it, vi } from 'vitest';
import { captureDisplay, isHdrDisplay, isWindowsHost } from '../plugin/src/capture/desktop-capture.js';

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
