/**
 * 第六十五批 e2e：待完善项（错误码国际化 / WS 删除同步 / 通知已读+跳转 / 通知中心）
 * S1  错误码：调错误 API → 返回英文错误码（后端已错误码化）
 * S2  WS item.delete：socket 连 board 房间，软删除条目 → 收到 item.delete 广播
 * S3  通知跳转：pg 插 assign 通知 → 点铃铛通知 → 跳转打开条目详情
 * S4  通知中心：打开通知中心 → 展示全部通知（含已读）
 * S5  标记已读：打开铃铛 → 红点消失（markRead）
 */
const puppeteer = require('puppeteer-core');
const { Client } = require('pg');
const { io } = require('socket.io-client');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../backend/.env') });

const EDGE = 'C:/Users/RSU06X/Scania WorkBuddy/2026-11-12-10-43-38/frontend/.browsers/chromium/win64-1742554/chrome-win/chrome.exe';
const BASE = 'http://localhost:3003';
const API = BASE + '/api';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let errors = [];
const assert = (c, m) => { if (!c) { errors.push(m); console.log('  ❌ ' + m); } else console.log('  ✅ ' + m); };
const req = async (auth, method, path_, body) => {
  const r = await fetch(API + path_, { method, headers: { Authorization: auth, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch {}
  return { status: r.status, body: j };
};
const pg = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

(async () => {
  require('./e2e-profile-cleanup')('manday-batch65');
  await pg.connect();
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'new',
    userDataDir: 'C:/Users/RSU06X/AppData/Local/Temp/manday-batch65-' + Date.now(),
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
  const auth = 'Bearer ' + await page.evaluate(() => localStorage.getItem('manday_token'));
  const userId = await page.evaluate(() => localStorage.getItem('userId'));

  // 造 board + 条目
  const NAME = 'B65-' + new Date().toISOString().slice(5, 16).replace(/[T:]/g, '-');
  const b = await req(auth, 'POST', '/boards', { name: NAME, visibility: 'company' });
  const bid = b.body.id;
  const it = (await req(auth, 'POST', `/boards/${bid}/items`, { name: '通知跳转目标' })).body;
  const itDel = (await req(auth, 'POST', `/boards/${bid}/items`, { name: '待删除条目' })).body;

  // S1 错误码国际化
  const s1 = await req(auth, 'POST', '/boards/00000000-0000-0000-0000-000000000000/columns', { name: 'x', type: 'text' });
  assert(s1.status === 403 && s1.body?.message === 'NO_ADD_COLUMN', `S1 错误 API 返回英文错误码（=${s1.body?.message}）`);

  // S2 WS item.delete
  const events = [];
  const sock = io(BASE, { auth: { userId }, transports: ['websocket'], forceNew: true });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('socket 连接超时')), 5000);
    sock.on('connect', () => { clearTimeout(t); resolve(); });
    sock.on('connect_error', (e) => { clearTimeout(t); reject(e); });
  });
  sock.on('item:changed', (p) => events.push(p));
  sock.emit('board:join', bid);
  await sleep(400);
  const del = await req(auth, 'POST', '/items/soft-delete', { itemIds: [itDel.id] });
  assert(del.status === 200 || del.status === 201, `S2a soft-delete 成功（${del.status}）`);
  await sleep(600);
  const delEvt = events.find((e) => e.type === 'item.delete' && e.itemId === itDel.id);
  assert(!!delEvt, `S2b 收到 item.delete 广播（itemId=${itDel.id.slice(0, 8)}…）`);
  sock.close();

  // S3/S4/S5 通知：pg 插一条 assign 通知（指向刚才的条目）
  await pg.query(
    `INSERT INTO notifications (user_id, type, payload) VALUES ($1, 'assign', $2::jsonb)`,
    [userId, JSON.stringify({ itemId: it.id, boardId: bid, itemName: '通知跳转目标', column: '负责人', by: userId })],
  );
  await page.reload({ waitUntil: 'networkidle2' });
  await sleep(2000);

  // S5 标记已读：打开铃铛 → 红点消失
  const dotBefore = await page.evaluate(() => !!document.querySelector('[data-bell-dot]'));
  assert(dotBefore, 'S5a 未读通知时铃铛有红点');
  await page.evaluate(() => document.querySelector('[data-bell]')?.click());
  await sleep(800);
  const dotAfter = await page.evaluate(() => !!document.querySelector('[data-bell-dot]'));
  assert(!dotAfter, 'S5b 打开铃铛后红点消失（已读）');

  // S3 通知跳转：点铃铛里的通知 → 打开详情
  await page.evaluate(() => { document.querySelector('[data-notif-item]')?.click(); });
  await sleep(1500);
  const s3 = await page.evaluate(() => ({
    detail: !!document.querySelector('[data-item-detail]'),
    detailText: document.querySelector('[data-item-detail]')?.textContent ?? '',
  }));
  assert(s3.detail && s3.detailText.includes('通知跳转目标'), `S3 点通知跳转打开条目详情（${s3.detailText.slice(0, 30)}）`);

  // S4 通知中心：打开铃铛 → 查看全部 → 通知中心展示
  await page.evaluate(() => document.querySelector('[data-bell]')?.click());
  await sleep(500);
  await page.evaluate(() => document.querySelector('[data-notif-view-all]')?.click());
  await sleep(800);
  const s4 = await page.evaluate(() => ({
    center: !!document.querySelector('[data-notif-center]'),
    items: document.querySelectorAll('[data-notif-center-item]').length,
  }));
  assert(s4.center && s4.items >= 1, `S4 通知中心展示通知（${s4.items} 条）`);

  // 清理
  await pg.query(`DELETE FROM notifications WHERE user_id = $1`, [userId]);
  await req(auth, 'DELETE', `/boards/${bid}`);

  console.log('\n===== 第六十五批 待完善项：' + (errors.length ? `${errors.length} 项失败` : '全部通过 ====='));
  await browser.close();
  await pg.end();
  process.exit(errors.length ? 1 : 0);
})().catch(async (e) => { console.error('FATAL', e); try { await pg.end(); } catch {} process.exit(1); });
