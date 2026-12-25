// 冻结屏幕采集：通过 ZTools 桌面捕获源拿到光标所在显示器的原始分辨率截图。

export function hostApi(win = globalThis.window) {
  return win?.ztools || win?.utools || null;
}

// 采集/加载等异步步骤的超时包装，避免宿主无响应时窗口悬挂。
export function withTimeout(promise, ms, message = '操作超时') {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

export function isDesktopCaptureSupported(win = globalThis.window) {
  const host = hostApi(win);
  return typeof host?.desktopCaptureSources === 'function'
    && typeof host?.getCursorScreenPoint === 'function';
}

export function displayUnderCursor(win = globalThis.window) {
  const host = hostApi(win);
  const fallback = {
    id: 0,
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    scaleFactor: 1
  };
  if (!host) return fallback;
  const safeCall = (callback) => {
    try {
      const result = callback();
      return result instanceof Error ? null : result;
    } catch (error) {
      console.warn('[capture] 显示器查询失败:', error);
      return null;
    }
  };
  try {
    const screenPoint = safeCall(() => host.getCursorScreenPoint?.()) || { x: 0, y: 0 };
    const dipPoint = safeCall(() => host.screenToDipPoint?.(screenPoint)) || screenPoint;
    const nearest = normalizeDisplay(safeCall(() => host.getDisplayNearestPoint?.(dipPoint)));
    if (nearest) return nearest;
    const primary = normalizeDisplay(safeCall(() => host.getPrimaryDisplay?.()));
    return primary || fallback;
  } catch (error) {
    console.warn('[capture] 获取显示器信息失败:', error);
    return fallback;
  }
}

function normalizeDisplay(display) {
  if (!display || typeof display !== 'object') return null;
  const bounds = display.bounds || {};
  if (!Number.isFinite(bounds.width) || !Number.isFinite(bounds.height)) return null;
  return display;
}

export function displayPixelSize(display) {
  const bounds = display?.bounds || {};
  const scaleFactor = display?.scaleFactor || 1;
  return {
    width: Math.max(1, Math.round((bounds.width || 0) * scaleFactor)),
    height: Math.max(1, Math.round((bounds.height || 0) * scaleFactor))
  };
}

// 截图覆盖所有显示器；宿主没有 getAllDisplays（旧版/测试替身）时退回光标所在显示器。
export function displaysForCapture(win = globalThis.window) {
  const host = hostApi(win);
  if (host && typeof host.getAllDisplays === 'function') {
    try {
      const result = host.getAllDisplays();
      const list = Array.isArray(result) ? result.map(normalizeDisplay).filter(Boolean) : [];
      if (list.length) return list;
    } catch (error) {
      console.warn('[capture] 获取全部显示器失败:', error);
    }
  }
  return [displayUnderCursor(win)];
}

export function virtualDesktopBounds(displays) {
  const list = (Array.isArray(displays) ? displays : []).map(normalizeDisplay).filter(Boolean);
  if (!list.length) return { x: 0, y: 0, width: 1920, height: 1080 };
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const display of list) {
    const bounds = display.bounds;
    const x = Number(bounds.x) || 0;
    const y = Number(bounds.y) || 0;
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + bounds.width);
    bottom = Math.max(bottom, y + bounds.height);
  }
  return {
    x: left,
    y: top,
    width: Math.max(1, right - left),
    height: Math.max(1, bottom - top)
  };
}

// 混合 DPI 时统一按最高缩放比合成，至少保留高分屏的原生物理像素。
export function desktopScaleFactor(displays) {
  const list = Array.isArray(displays) ? displays : [];
  return list.reduce((max, display) => Math.max(max, Number(display?.scaleFactor) || 1), 1);
}

// 计算虚拟桌面合成图尺寸与每台显示器在合成图中的位置（均为图像像素）。
export function composeLayout(displays) {
  const list = (Array.isArray(displays) ? displays : []).map(normalizeDisplay).filter(Boolean);
  const fallback = [{
    id: 0,
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    scaleFactor: 1
  }];
  const source = list.length ? list : fallback;
  const bounds = virtualDesktopBounds(source);
  const scaleFactor = desktopScaleFactor(source);
  const width = Math.max(1, Math.round(bounds.width * scaleFactor));
  const height = Math.max(1, Math.round(bounds.height * scaleFactor));
  const entries = source.map((display) => {
    const displayBounds = display.bounds;
    const x = Number(displayBounds.x) || 0;
    const y = Number(displayBounds.y) || 0;
    const left = Math.round((x - bounds.x) * scaleFactor);
    const top = Math.round((y - bounds.y) * scaleFactor);
    const right = Math.round((x + displayBounds.width - bounds.x) * scaleFactor);
    const bottom = Math.round((y + displayBounds.height - bounds.y) * scaleFactor);
    return {
      display,
      left,
      top,
      width: Math.max(1, right - left),
      height: Math.max(1, bottom - top)
    };
  });
  return { bounds, scaleFactor, width, height, displays: entries };
}

// 传给覆盖层窗口与文字工具的虚拟桌面信息（边界覆盖所有显示器）。
export function desktopDisplay(displays) {
  const layout = composeLayout(displays);
  return {
    id: 0,
    bounds: layout.bounds,
    scaleFactor: layout.scaleFactor
  };
}

export function isWindowsHost(nav) {
  const platform = String(nav?.userAgentData?.platform || nav?.platform || '');
  return /win/i.test(platform);
}

// HDR 显示器（只在 Windows 判断）：ZTools 给插件的桌面捕获源走 DXGI 桌面复制，HDR 下交出来的是
// 没做色调映射的画面；宿主自带的截图走 GDI，由系统映射成 SDR。插件接口里拿不到映射后的整帧，
// 所以这类显示器不抓桌面帧，直接用宿主截图。宿主返回的显示器对象里，Chromium 在 HDR 开启时
// 报 10 位色深、scRGB 色彩空间。macOS / Linux 的采集链路没有这个问题，且 macOS 的广色域屏也报 10 位。
export function isHdrDisplay(display, nav) {
  if (!display || typeof display !== 'object' || !isWindowsHost(nav)) return false;
  if (Number(display.depthPerComponent) > 8) return true;
  return /scrgb|\bpq\b|hdr/i.test(String(display.colorSpace || ''));
}

export function pickSourceForDisplay(sources, display) {
  const list = Array.isArray(sources) ? sources.filter(Boolean) : [];
  if (!list.length) return null;
  const displayId = display?.id;
  if (displayId !== undefined && displayId !== null) {
    const matched = list.find((source) => String(source.display_id) === String(displayId));
    if (matched) return matched;
  }
  return list.find((source) => /^screen/i.test(String(source.id || ''))) || list[0];
}

async function isSolidWhiteFrame(dataUrl, win = globalThis.window) {
  if (!dataUrl.startsWith('data:image/') || !win?.Image || !win?.document?.createElement) return false;
  const image = new win.Image();
  const loaded = new Promise((resolve, reject) => {
    image.onload = resolve;
    image.onerror = () => reject(new Error('截图帧解码失败'));
  });
  image.src = dataUrl;
  await loaded;

  const canvas = win.document.createElement('canvas');
  canvas.width = 16;
  canvas.height = 16;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return false;
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  for (let index = 0; index < pixels.length; index += 4) {
    if (pixels[index] !== 255 || pixels[index + 1] !== 255 || pixels[index + 2] !== 255) return false;
  }
  return true;
}

async function captureDisplayFrame(win, display, host) {
  const requested = displayPixelSize(display);
  const sources = await host.desktopCaptureSources({ types: ['screen'], thumbnailSize: requested });
  const source = pickSourceForDisplay(sources, display);
  const thumbnail = source?.thumbnail;
  const dataUrl = typeof thumbnail?.toDataURL === 'function' ? thumbnail.toDataURL() : '';
  if (!dataUrl) throw new Error('未获取到屏幕截图');
  if (await isSolidWhiteFrame(dataUrl, win)) {
    throw new Error('HDR 环境截图输出全白，已回退系统截图');
  }
  const size = typeof thumbnail?.getSize === 'function' ? thumbnail.getSize() : requested;
  return {
    dataUrl,
    display,
    pixelSize: {
      width: size?.width || requested.width,
      height: size?.height || requested.height
    }
  };
}

// 返回原始分辨率截图（image 像素与显示器物理像素一致）。
export async function captureDisplay(win, display) {
  const host = hostApi(win);
  if (typeof host?.desktopCaptureSources !== 'function') {
    throw new Error('当前环境不支持屏幕捕获');
  }
  if (isHdrDisplay(display, win?.navigator)) {
    throw new Error('HDR 显示器的桌面捕获画面异常，已改用系统截图');
  }
  return captureDisplayFrame(win, display, host);
}

function loadFrameImage(dataUrl, win) {
  return new Promise((resolve, reject) => {
    const ImageCtor = win?.Image;
    if (typeof ImageCtor !== 'function') {
      reject(new Error('当前环境不支持合成多屏截图'));
      return;
    }
    const image = new ImageCtor();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('截图帧解码失败'));
    image.src = dataUrl;
  });
}

async function composeFrames({ win, layout, frames }) {
  const doc = win?.document;
  if (!doc || typeof doc.createElement !== 'function') {
    throw new Error('当前环境不支持合成多屏截图');
  }
  const canvas = doc.createElement('canvas');
  canvas.width = layout.width;
  canvas.height = layout.height;
  const context = canvas.getContext?.('2d');
  if (!context) throw new Error('当前环境不支持合成多屏截图');
  context.fillStyle = '#000000';
  context.fillRect(0, 0, layout.width, layout.height);

  const byDisplayId = new Map();
  for (const frame of frames) {
    byDisplayId.set(String(frame.display?.id), frame);
  }
  for (let index = 0; index < layout.displays.length; index += 1) {
    const entry = layout.displays[index];
    const frame = byDisplayId.get(String(entry.display?.id)) || frames[index];
    if (!frame) throw new Error('缺少显示器画面');
    const image = await loadFrameImage(frame.dataUrl, win);
    context.drawImage(image, entry.left, entry.top, entry.width, entry.height);
  }
  const dataUrl = typeof canvas.toDataURL === 'function' ? canvas.toDataURL('image/png') : '';
  if (!dataUrl) throw new Error('合成多屏截图失败');
  return dataUrl;
}

// 采集所有显示器并拼成一张虚拟桌面截图。单显示器直接返回原始画面。
export async function captureDesktop(win, displays) {
  const list = (Array.isArray(displays) && displays.length ? displays : displaysForCapture(win))
    .map(normalizeDisplay)
    .filter(Boolean);
  if (!list.length) throw new Error('未获取到显示器信息');
  const host = hostApi(win);
  if (typeof host?.desktopCaptureSources !== 'function') {
    throw new Error('当前环境不支持屏幕捕获');
  }
  if (list.some((display) => isHdrDisplay(display, win?.navigator))) {
    throw new Error('HDR 显示器的桌面捕获画面异常，已改用系统截图');
  }
  if (list.length === 1) {
    const capture = await captureDisplay(win, list[0]);
    return { ...capture, displays: list, bounds: list[0].bounds };
  }

  // 分辨率相同的显示器共用一次捕获请求，按 display_id 取各自的原始 thumbnail。
  const sourceRequests = new Map();
  const sourcesFor = (size) => {
    const key = `${size.width}x${size.height}`;
    if (!sourceRequests.has(key)) {
      sourceRequests.set(key, host.desktopCaptureSources({ types: ['screen'], thumbnailSize: size }));
    }
    return sourceRequests.get(key);
  };
  const frames = await Promise.all(list.map(async (display) => {
    const requested = displayPixelSize(display);
    const sources = await sourcesFor(requested);
    const source = pickSourceForDisplay(sources, display);
    const thumbnail = source?.thumbnail;
    const dataUrl = typeof thumbnail?.toDataURL === 'function' ? thumbnail.toDataURL() : '';
    if (!dataUrl) throw new Error('未获取到屏幕截图');
    if (await isSolidWhiteFrame(dataUrl, win)) {
      throw new Error('HDR 环境截图输出全白，已回退系统截图');
    }
    const size = typeof thumbnail?.getSize === 'function' ? thumbnail.getSize() : requested;
    return {
      display,
      dataUrl,
      pixelSize: {
        width: size?.width || requested.width,
        height: size?.height || requested.height
      }
    };
  }));

  const layout = composeLayout(list);
  const dataUrl = await composeFrames({ win, layout, frames });
  return {
    dataUrl,
    pixelSize: { width: layout.width, height: layout.height },
    display: { id: 0, bounds: layout.bounds, scaleFactor: layout.scaleFactor },
    displays: list,
    bounds: layout.bounds
  };
}
