// 用真实的 Electron 验证插件的 preload 能否加载，加载参数与 ZTools 插件视图一致。
// 浏览器里的 E2E 不经过 preload，这一层只能这样验证。
//
// 用法（需要本机有 Electron，不随仓库依赖安装）：
//   <electron.exe> scripts/probe-preload.cjs <preload 路径>...
//   路径可以是开发目录里的文件，也可以是 asar 包内的文件（<包>.asar/preload.cjs）。
// 每个路径输出一行 JSON：error 是 Electron 报出的 preload 错误，globals 是页面里看到的全局接口。
const { app, BrowserWindow } = require('electron');

// 与 ZTools 3.2.0 创建插件视图时的 webPreferences 相同（见宿主 PluginManager.createPluginWebContentsView）。
const WEB_PREFERENCES = {
  nodeIntegration: false,
  contextIsolation: false,
  webSecurity: false,
  sandbox: false,
  backgroundThrottling: false
};

function probe(preloadPath) {
  return new Promise((resolve) => {
    let error = null;
    const win = new BrowserWindow({ show: false, webPreferences: { ...WEB_PREFERENCES, preload: preloadPath } });
    win.webContents.on('preload-error', (_event, _path, failure) => {
      error = String((failure && failure.message) || failure);
    });
    win.webContents.on('did-finish-load', async () => {
      let globals = null;
      try {
        globals = await win.webContents.executeJavaScript(`({
          transfer: typeof window.__daguTransfer,
          transferKeys: Object.keys(window.__daguTransfer || {}),
          ocrPrepareShare: typeof window.__daguOcrPrepareShare,
          ocrDiscardShare: typeof window.__daguOcrDiscardShare,
          ocrShareAcked: typeof window.__daguOcrShareAcked,
          ocrWriteFile: typeof window.__daguOcrWriteFile
        })`);
      } catch (failure) {
        error = `${error || ''} executeJavaScript: ${failure && failure.message}`;
      }
      resolve({ preloadPath, error, globals });
      win.destroy();
    });
    win.loadURL('data:text/html,<html><body>preload probe</body></html>');
  });
}

app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  for (const preloadPath of process.argv.slice(2)) {
    try {
      console.log('PROBE ' + JSON.stringify(await probe(preloadPath)));
    } catch (failure) {
      console.log('PROBE ' + JSON.stringify({ preloadPath, error: String(failure && failure.message) }));
    }
  }
  app.exit(0);
});
