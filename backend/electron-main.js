/**
 * Manday 桌面版 — Electron 主进程
 * 单机模式：内嵌启动 NestJS 后端（PGlite 本地数据库），窗口加载本地服务。
 * 数据/附件均落在 Electron userData 目录，每人一份、互不影响。
 */
const { app, BrowserWindow, shell } = require('electron');
const path = require('path');
const http = require('http');
const fs = require('fs');

const PORT = 3003;

// 应用名固定为 Manday（userData 目录名也随之规范，而非 package.json 的 name）
app.setName('Manday');

// —— 必须在 require 后端之前设置（后端 bootstrap 读取这些环境变量） ——
const userData = app.getPath('userData');
process.env.MANDAY_STANDALONE = '1';                       // 启用 PGlite 单机数据库
process.env.MANDAY_DATA_DIR = path.join(userData, 'data'); // 本地数据目录
process.env.DEV_LOGIN = 'true';                            // 单机版保留一键登录
process.env.PORT = String(PORT);

// 确保 userData 目录存在（chdir 到不存在的目录会抛异常）
fs.mkdirSync(userData, { recursive: true });
// 让 backend 里 process.cwd() 相关路径（如 uploads 附件目录）落在 userData，而非只读的安装目录
process.chdir(userData);

// 后端启动错误捕获（写入 userData 日志，便于排查）
const logPath = path.join(userData, 'manday.log');
function log(...args) {
  try { fs.appendFileSync(logPath, args.map(String).join(' ') + '\n'); } catch (_) {}
}
process.on('uncaughtException', (e) => log('[uncaughtException]', e && e.stack || e));
process.on('unhandledRejection', (e) => log('[unhandledRejection]', e && e.stack || e));

log('[manday] 启动，userData=', userData, 'node=', process.version);

// 启动后端（NestJS bootstrap 自包含，异步 app.listen；PGlite 首启自动建表）
require(path.join(__dirname, 'dist/main.js'));

/** 轮询后端 health，直到 200 或超时 */
function waitForHealth(retries = 80) {
  return new Promise((resolve, reject) => {
    const tryOnce = (n) => {
      if (n <= 0) return reject(new Error('后端启动超时'));
      const req = http.get(`http://127.0.0.1:${PORT}/api/health`, (res) => {
        res.resume();
        if (res.statusCode === 200) return resolve();
        setTimeout(() => tryOnce(n - 1), 500);
      });
      req.on('error', () => setTimeout(() => tryOnce(n - 1), 500));
      req.setTimeout(2000, () => { req.destroy(); setTimeout(() => tryOnce(n - 1), 500); });
    };
    tryOnce(retries);
  });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    title: 'Manday',
    backgroundColor: '#f6f7fb',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.loadURL(`http://127.0.0.1:${PORT}`);

  // 拦截新窗口（target=_blank 等），改用系统浏览器打开 http(s) 链接
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

app.whenReady().then(async () => {
  try {
    await waitForHealth();
    createWindow();
  } catch (e) {
    console.error('[manday] 后端启动失败:', e.message);
    app.quit();
  }
});

app.on('window-all-closed', () => {
  app.quit();
});
