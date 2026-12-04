/**
 * Manday 后端入口 — NestJS 模块化单体
 * 运行: npm i && npm run start:dev  (需本地 PG + Redis，或 docker compose)
 * 云部署(Render/单容器): 同时托管前端静态文件（同源，免 CORS）
 */
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module';
import { DomainExceptionFilter } from './common/http-exception.filter';
import * as path from 'path';
import * as express from 'express';
import compressionFn from 'compression';
import * as fs from 'fs';
import { getPGlite, usePGlite } from './pglite.pool';

async function ensureSchema() {
  try {
    // 单机/桌面版：PGlite 空库首启自动建表（exec 支持多语句）
    if (usePGlite()) {
      const db = await getPGlite();
      const { rows } = await db.query(`SELECT to_regclass('public.users') AS t`);
      if (!(rows as any[])[0]?.t) {
        const schema = fs.readFileSync(path.join(__dirname, '../db/schema.sql'), 'utf8');
        await db.exec(schema);
        console.log('[bootstrap] schema.sql 已执行（PGlite 首启初始化）');
        if (process.env.SEED_DEMO === 'true') {
          const seed = fs.readFileSync(path.join(__dirname, '../db/seed.sql'), 'utf8');
          await db.exec(seed);
          console.log('[bootstrap] seed.sql 演示数据已写入');
        }
      }
      return;
    }
    // 云端首次启动：PG 空库时自动执行 schema（+ 可选演示数据），免手工 migrate
    const { Pool } = require('pg');
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    try {
      const { rows } = await pool.query(`SELECT to_regclass('public.users') AS t`);
      if (!rows[0].t) {
        const schema = fs.readFileSync(path.join(__dirname, '../db/schema.sql'), 'utf8');
        await pool.query(schema);
        console.log('[bootstrap] schema.sql 已执行（首次启动初始化）');
        if (process.env.SEED_DEMO === 'true') {
          const seed = fs.readFileSync(path.join(__dirname, '../db/seed.sql'), 'utf8');
          await pool.query(seed);
          console.log('[bootstrap] seed.sql 演示数据已写入');
        }
      }
    } catch (e) {
      console.warn('[bootstrap] 初始化 schema 跳过/失败（无 PG 时忽略）:', (e as Error).message);
    } finally {
      await pool.end();
    }
  } catch (e) {
    console.warn('[bootstrap] 初始化 schema 跳过/失败:', (e as Error).message);
  }
}

/** 幂等小迁移：已有库也能补上后加的表（schema.sql 仅空库首启时执行） */
async function ensureMinorSchema() {
  const minorSQL = `
      CREATE TABLE IF NOT EXISTS board_views (
        id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        board_id    UUID NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
        name        TEXT NOT NULL,
        view_type   TEXT NOT NULL DEFAULT 'table',
        config      JSONB DEFAULT '{}'::jsonb,
        locked      BOOLEAN DEFAULT false,
        locked_by   UUID REFERENCES users(id),
        position    INT DEFAULT 0,
        created_by  UUID REFERENCES users(id),
        created_at  TIMESTAMPTZ DEFAULT now(),
        UNIQUE(board_id, name)
      );
      CREATE TABLE IF NOT EXISTS user_board_prefs (
        user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        board_id     UUID NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
        default_view TEXT DEFAULT 'table',
        view_id      UUID REFERENCES board_views(id) ON DELETE SET NULL,
        prefs        JSONB DEFAULT '{}'::jsonb,
        updated_at   TIMESTAMPTZ DEFAULT now(),
        PRIMARY KEY (user_id, board_id)
      );
      CREATE TABLE IF NOT EXISTS board_connects (
        id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        board_id           UUID NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
        column_id          UUID NOT NULL REFERENCES board_columns(id) ON DELETE CASCADE,
        connected_board_id UUID NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
        created_by         UUID REFERENCES users(id),
        created_at         TIMESTAMPTZ DEFAULT now(),
        UNIQUE(column_id)
      );
      CREATE TABLE IF NOT EXISTS item_attachments (
        id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        item_id     UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
        board_id    UUID NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
        column_id   UUID NOT NULL REFERENCES board_columns(id) ON DELETE CASCADE,
        file_name   TEXT NOT NULL,
        mime_type   TEXT,
        size        INT,
        stored_name TEXT NOT NULL,
        created_by  UUID REFERENCES users(id),
        created_at  TIMESTAMPTZ DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS idx_item_attachments_item ON item_attachments(item_id);
      CREATE INDEX IF NOT EXISTS idx_items_board_live ON items(board_id, deleted_at, parent_item_id, position);
      CREATE INDEX IF NOT EXISTS idx_board_columns_board ON board_columns(board_id, position);
      CREATE INDEX IF NOT EXISTS idx_board_groups_board ON board_groups(board_id, position);
      CREATE INDEX IF NOT EXISTS idx_board_views_board ON board_views(board_id, position);
      CREATE TABLE IF NOT EXISTS board_folders (
        id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name       TEXT NOT NULL,
        position   INT DEFAULT 0,
        created_at TIMESTAMPTZ DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS board_folder_items (
        folder_id UUID NOT NULL REFERENCES board_folders(id) ON DELETE CASCADE,
        board_id  UUID NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
        position  INT DEFAULT 0,
        PRIMARY KEY (folder_id, board_id)
      );
      CREATE INDEX IF NOT EXISTS idx_board_folder_items_folder ON board_folder_items(folder_id, position);
      ALTER TABLE widgets ADD COLUMN IF NOT EXISTS title TEXT NOT NULL DEFAULT '';
      ALTER TABLE widgets ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT now();
      ALTER TABLE boards ADD COLUMN IF NOT EXISTS position DOUBLE PRECISION NOT NULL DEFAULT 0;
      -- 初始化已有 board 的 position（按创建时间排序），保证排序稳定
      UPDATE boards b SET position = t.rn FROM (
        SELECT id, row_number() OVER (ORDER BY created_at) AS rn FROM boards
      ) t WHERE b.id = t.id AND b.position = 0;
      ALTER TABLE dashboards ADD COLUMN IF NOT EXISTS position DOUBLE PRECISION NOT NULL DEFAULT 0;
      UPDATE dashboards d SET position = t.rn FROM (
        SELECT id, row_number() OVER (ORDER BY created_at) AS rn FROM dashboards
      ) t WHERE d.id = t.id AND d.position = 0;
      ALTER TABLE dashboards ADD COLUMN IF NOT EXISTS board_id UUID REFERENCES boards(id) ON DELETE CASCADE;
      CREATE TABLE IF NOT EXISTS dashboard_folder_items (
        folder_id    UUID NOT NULL REFERENCES board_folders(id) ON DELETE CASCADE,
        dashboard_id UUID NOT NULL REFERENCES dashboards(id) ON DELETE CASCADE,
        position     INT DEFAULT 0,
        PRIMARY KEY (folder_id, dashboard_id)
      );`;
  try {
    if (usePGlite()) {
      const db = await getPGlite();
      await db.exec(minorSQL);
      console.log('[bootstrap] minor schema OK (PGlite)');
      return;
    }
    const { Pool } = require('pg');
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    try {
      await pool.query(minorSQL);
      console.log('[bootstrap] minor schema OK');
    } catch (e) {
      console.warn('[bootstrap] minor schema 跳过/失败:', (e as Error).message);
    } finally {
      await pool.end();
    }
  } catch (e) {
    console.warn('[bootstrap] minor schema 跳过/失败:', (e as Error).message);
  }
}

async function bootstrap() {
  await ensureSchema();
  await ensureMinorSchema();
  // P3-2 附件存储目录
  fs.mkdirSync(path.resolve(process.cwd(), 'uploads'), { recursive: true });
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.use(compressionFn({ threshold: 16 * 1024 })); // 大板 JSON（MB 级）gzip 后传输量降 ~90%
  app.useGlobalFilters(new DomainExceptionFilter());
  app.enableCors({ origin: process.env.CORS_ORIGIN ?? true, credentials: true });

  // 前端调用带 /api 前缀 → 剥掉后转发给后端路由（同源部署，零 CORS 配置）
  // 标记 req.__api 供 SPA 兜底判断，避免 /api/xxx 被重写成 /xxx 后又被兜底吞掉
  app.use((req: any, _res: any, next: any) => {
    req.__api = false;
    if (req.url === '/api') { req.url = '/'; req.__api = true; }
    else if (req.url.startsWith('/api/')) { req.url = req.url.slice(4); req.__api = true; }
    next();
  });

  // 单容器部署：托管前端构建产物（本地开发无此目录时跳过）
  // 关键：SPA 兜底必须挂在 Nest 路由之前注册（init 后加路由会被 Nest 的 404 处理器挡住），
  // 因此用排除清单防止吞掉 API：__api 标记、/health、/ai、/socket.io、/auth
  const publicDir = path.join(__dirname, '../public');
  if (fs.existsSync(publicDir)) {
    // index:false 让 express.static 不自动 serve index.html，改由下方 SPA 兜底统一处理（加 no-cache）
    app.use(express.static(publicDir, { index: false }));
    app.use((req: any, res: any, next: any) => {
      if (
        req.method === 'GET' &&
        !req.__api &&
        !/^\/(health|ai|socket\.io)(\/|$)/.test(req.url) &&
        !req.url.startsWith('/auth')
      ) {
        // SPA 入口禁用缓存：前端构建后 JS/CSS 文件名带 hash，若浏览器缓存旧 index.html
        // 会引用已被替换删除的旧资源导致白屏，故强制每次拉最新入口
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
        return res.sendFile(path.join(publicDir, 'index.html'));
      }
      next();
    });
  }

  await app.listen(process.env.PORT ?? 3000);
}
bootstrap();
