/**
 * 数据库备份脚本（应用层，不依赖 pg_dump）
 * 用法：node scripts/backup-db.js [输出目录]
 * 说明：导出 public schema 全部表到 JSON；Neon 云端另有 point-in-time recovery 兜底。
 *       建议用 cron / 定时任务每日跑一次，保留最近 N 份。
 */
const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const { Pool } = require('pg');

const outRoot = process.argv[2] || path.join(__dirname, '..', 'backup');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 15000 });

(async () => {
  const { rows: tables } = await pool.query(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`);
  const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
  const dir = path.join(outRoot, stamp);
  fs.mkdirSync(dir, { recursive: true });

  const manifest = {};
  for (const { tablename } of tables) {
    try {
      const { rows } = await pool.query(`SELECT * FROM "${tablename}"`);
      fs.writeFileSync(path.join(dir, tablename + '.json'), JSON.stringify(rows, null, 2));
      manifest[tablename] = rows.length;
      console.log(`  ✓ ${tablename}: ${rows.length} 行`);
    } catch (e) {
      console.log(`  ✗ ${tablename}: ${e.message}`);
    }
  }
  fs.writeFileSync(path.join(dir, '_manifest.json'), JSON.stringify({ stamp, tables: manifest }, null, 2));
  console.log(`\n备份完成 → ${dir}（共 ${tables.length} 表）`);
  await pool.end();
})().catch((e) => { console.error('备份失败:', e.message); process.exit(1); });
