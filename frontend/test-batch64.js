/**
 * 第六十四批 e2e：英文界面（i18n 语言切换）
 * S1  默认中文：header 显示「工作台」
 * S2  打开人员菜单 → 功能设置 → 切 English
 * S3  英文界面：header/侧边栏显示 Workspace / Ungrouped
 * S4  切回中文：恢复「工作台」
 * S5  localStorage 持久化 manday_lang=en
 */
const puppeteer = require('puppeteer-core');

const EDGE = 'C:/Users/RSU06X/Scania WorkBuddy/2026-11-12-10-43-38/frontend/.browsers/chromium/win64-1742554/chrome-win/chrome.exe';
const BASE = 'http://localhost:3003';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let errors = [];
const assert = (c, m) => { if (!c) { errors.push(m); console.log('  ❌ ' + m); } else console.log('  ✅ ' + m); };

(async () => {
  require('./e2e-profile-cleanup')('manday-batch64');
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new',
    userDataDir: 'C:/Users/RSU06X/AppData/Local/Temp/manday-batch64-' + Date.now(),
    args: ['--no-sandbox', '--disable-gpu'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 1000 });
  page.on('pageerror', (e) => errors.push('[pageerror] ' + e.message));
  page.on('dialog', (d) => d.accept().catch(() => {}));

  await page.goto(BASE, { waitUntil: 'networkidle2', timeout: 20000 });
  await sleep(800);
  await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('一键登录')); if (b) b.click(); });
  await sleep(2500);

  // S1 默认中文
  const zh1 = await page.evaluate(() => document.body.textContent);
  assert(zh1.includes('工作台'), 'S1 默认中文显示「工作台」');

  // S2 切英文（菜单打开后点设置面板里的 English，面板保持打开）
  await page.evaluate(() => document.querySelector('[data-user-menu-btn]')?.click());
  await sleep(500);
  await page.evaluate(() => document.querySelector('[data-menu-item="settings"]')?.click());
  await sleep(500);
  await page.evaluate(() => document.querySelector('[data-lang="en"]')?.click());
  await sleep(800);

  // S3 英文界面（登录后自动打开第一个 board，视图切换栏可见）
  const en = await page.evaluate(() => ({
    text: document.body.textContent,
    sideNav: document.querySelector('[data-workspace-dashboard]')?.textContent ?? '',
    lang: localStorage.getItem('manday_lang'),
  }));
  assert(en.lang === 'en', `S3a localStorage manday_lang=en（=${en.lang}）`);
  assert(en.sideNav.includes('Workspace'), `S3b 侧边栏工作台入口变 Workspace（=${en.sideNav.trim()}）`);
  assert(en.text.includes('Ungrouped'), 'S3c 侧边栏显示 Ungrouped');
  assert(en.text.includes('Table') && en.text.includes('Board'), 'S3d 视图栏显示 Table / Board（英文）');
  assert(!en.text.includes('表格') && !en.text.includes('看板'), 'S3e 中文视图名「表格/看板」已消失');

  // S4 切回中文（S3 已 reload，菜单关闭，需重新打开）
  await page.evaluate(() => document.querySelector('[data-user-menu-btn]')?.click());
  await sleep(500);
  await page.evaluate(() => document.querySelector('[data-menu-item="settings"]')?.click());
  await sleep(500);
  await page.evaluate(() => document.querySelector('[data-lang="zh"]')?.click());
  await sleep(3500);
  const zh2 = await page.evaluate(() => document.body.textContent);
  assert(zh2.includes('工作台') && zh2.includes('表格'), 'S4 切回中文恢复「工作台/表格」');

  console.log('\n===== 第六十四批 英文界面（i18n）：' + (errors.length ? `${errors.length} 项失败` : '全部通过 ====='));
  await browser.close();
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
