/**
 * 单机 / 桌面版数据库层 — PGlite（WASM PostgreSQL）
 * 提供与 node-postgres 的 Pool 兼容的 PGlitePool，业务代码零改动。
 *
 * 启用条件（满足其一）：
 *   - MANDAY_STANDALONE=1（Electron 桌面版主进程注入）
 *   - DATABASE_URL 以 pglite:// 开头（本地开发免云库调试）
 * 数据目录：MANDAY_DATA_DIR > pglite://URL 路径 > ./manday-data
 */
import { PGlite } from '@electric-sql/pglite';
import * as fs from 'fs';
import * as path from 'path';

let instance: PGlite | null = null;
let initPromise: Promise<PGlite> | null = null;

export function usePGlite(): boolean {
  return (
    process.env.MANDAY_STANDALONE === '1' ||
    (process.env.DATABASE_URL || '').startsWith('pglite://')
  );
}

export function dataDir(): string {
  if (process.env.MANDAY_DATA_DIR) return process.env.MANDAY_DATA_DIR;
  const url = process.env.DATABASE_URL || '';
  if (url.startsWith('pglite://')) return url.slice('pglite://'.length);
  return path.join(process.cwd(), 'manday-data');
}

/** 进程级单例：main.ts 的 bootstrap 与 NestJS DI 共用同一个 PGlite 实例 */
export function getPGlite(): Promise<PGlite> {
  if (instance) return Promise.resolve(instance);
  if (!initPromise) {
    initPromise = (async () => {
      const dir = dataDir();
      fs.mkdirSync(dir, { recursive: true });
      instance = new PGlite(dir);
      return instance;
    })();
  }
  return initPromise;
}

/**
 * node-postgres Pool 的兼容适配。
 * 业务代码仅用到 query / connect（client.query / client.release），
 * PGlite 底层是单连接，事务（BEGIN/COMMIT/ROLLBACK）跨 query 生效，故可直接复用。
 */
export class PGlitePool {
  constructor(private readonly db: PGlite) {}

  async query(text: string, params?: unknown[]) {
    return this.db.query(text, params as any);
  }

  async connect() {
    return {
      query: (text: string, params?: unknown[]) => this.db.query(text, params as any),
      release: () => {},
    };
  }

  // 单例不真正关闭；进程退出时由 PGlite 自身 flush 到磁盘
  async end() {}

  on(_event: string, _handler: (...args: any[]) => void) {}
}
