/**
 * Infrastructure: Migration runner — supports PostgreSQL and SQLite.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { query, queryOne, queryAll, getDbType } from './database.js';
import { logger } from '../lib/logger.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const MIGRATIONS = {
  postgresql: [{ id: '001_init', file: 'migrations/001_init.sql' }],
  sqlite: [{ id: '001_init', file: 'migrations/001_init_sqlite.sql' }],
};

export async function runMigrations() {
  const dbType = getDbType();

  // Create migration tracking table
  if (dbType === 'postgresql') {
    await query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
  } else {
    await query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id TEXT PRIMARY KEY,
        applied_at TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `);
  }

  const applied = new Set(
    (await queryAll('SELECT id FROM schema_migrations')).map(r => r.id)
  );

  for (const migration of MIGRATIONS[dbType] || []) {
    if (applied.has(migration.id)) continue;

    const sqlPath = path.join(__dirname, migration.file);
    const sql = fs.readFileSync(sqlPath, 'utf-8');

    if (dbType === 'postgresql') {
      const { getPool } = await import('./database.js');
      const pool = getPool();
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (id) VALUES ($1)', [migration.id]);
        await client.query('COMMIT');
        logger.info(`Migration applied: ${migration.id}`);
      } catch (err) {
        await client.query('ROLLBACK');
        logger.error(`Migration failed: ${migration.id}`, { msg: err.message });
        throw err;
      } finally {
        client.release();
      }
    } else {
      // SQLite: execute each statement separately
      const statements = sql.split(';').filter(s => s.trim());
      await query('BEGIN');
      try {
        for (const stmt of statements) {
          if (stmt.trim()) {
            await query(stmt);
          }
        }
        await query('INSERT INTO schema_migrations (id) VALUES (?)', [migration.id]);
        await query('COMMIT');
        logger.info(`Migration applied: ${migration.id}`);
      } catch (err) {
        await query('ROLLBACK');
        logger.error(`Migration failed: ${migration.id}`, { msg: err.message });
        throw err;
      }
    }
  }

  logger.info('All migrations applied');
}
