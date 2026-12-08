import { describe, expect, it } from 'vitest';
import { resolveChildWindowBase } from '../plugin/src/child-window-url.js';

// 背景:宿主 createBrowserWindow 只接受 file:// 地址。开发模式主页面由 vite(http://)
// 服务,相对解析出的子窗口地址会被宿主拒绝,截图/编辑窗口创建失败、页面退化进主窗口。
// 修复:开发模式改用 preload 暴露的插件安装目录(dist)基址。
describe('resolveChildWindowBase', () => {
  const FILE_PAGE = 'file:///C:/app/dagu-ocr/index.html';
  const HTTP_PAGE = 'http://127.0.0.1:5173/index.html';
  const DIST_BASE = 'file:///D:/project/dagu-ocr/plugin/dist/';

  it('正式版(file:// 页面)沿用页面地址作基址', () => {
    expect(resolveChildWindowBase({
      protocol: 'file:',
      pageHref: FILE_PAGE,
      pluginDirUrl: DIST_BASE
    })).toBe(FILE_PAGE);
  });

  it('开发模式(http:// 页面)改用插件安装目录基址', () => {
    expect(resolveChildWindowBase({
      protocol: 'http:',
      pageHref: HTTP_PAGE,
      pluginDirUrl: DIST_BASE
    })).toBe(DIST_BASE);
  });

  it('开发模式但 preload 未暴露基址时,退化为页面地址(与旧行为一致)', () => {
    expect(resolveChildWindowBase({
      protocol: 'http:',
      pageHref: HTTP_PAGE,
      pluginDirUrl: undefined
    })).toBe(HTTP_PAGE);
  });

  it('开发模式下拼出的覆盖层地址必须是宿主可接受的 file://', () => {
    const base = resolveChildWindowBase({
      protocol: 'http:',
      pageHref: HTTP_PAGE,
      pluginDirUrl: DIST_BASE
    });
    const url = new URL('overlay.html', base);
    url.searchParams.set('mode', 'screen');
    url.searchParams.set('primeKey', 'k1');

    expect(url.protocol).toBe('file:');
    expect(url.pathname.endsWith('/overlay.html')).toBe(true);
    expect(url.searchParams.get('mode')).toBe('screen');
  });

  it('贴图页面地址同样按基址解析', () => {
    const base = resolveChildWindowBase({
      protocol: 'http:',
      pageHref: HTTP_PAGE,
      pluginDirUrl: DIST_BASE
    });
    const url = new URL('pin.html', base);

    expect(url.protocol).toBe('file:');
    expect(url.pathname.endsWith('/pin.html')).toBe(true);
  });
});
