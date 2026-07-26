/**
 * Infrastructure: Database abstraction — PostgreSQL primary, SQLite fallback.
 * Auto-detects if PostgreSQL is available and falls back to SQLite.
 */

import { config } from '../config/index.js';
import { logger } from '../lib/logger.js';
import fs from 'node:fs';
import path from 'node:path';

let db = null;
let dbType = 'sqlite'; // will be set to 'postgresql' if available

/**
 * Initialize database connection.
 * Tries PostgreSQL first, falls back to SQLite.
 */
export async function initDatabase() {
  // Try PostgreSQL first
  try {
    const pg = await import('pg');
    const { Pool } = pg;
    const pool = new Pool({
      connectionString: config.databaseUrl,
      max: config.poolSize,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5000,
    });
    const result = await pool.query('SELECT 1 as ok');
    if (result.rows[0].ok === 1) {
      db = pool;
      dbType = 'postgresql';
      logger.info('Connected to PostgreSQL');
      return 'postgresql';
    }
  } catch (err) {
    logger.warn('PostgreSQL not available, using SQLite fallback', { msg: err.message });
  }

  // Fallback to SQLite
  try {
    const { DatabaseSync } = await import('node:sqlite');
    const dbPath = config.databasePath || './data/tradgod.db';
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    db = new DatabaseSync(dbPath);
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA foreign_keys = ON');
    db.exec('PRAGMA synchronous = NORMAL');
    db.exec('PRAGMA cache_size = -64000');
    db.exec('PRAGMA temp_store = MEMORY');
    dbType = 'sqlite';
    logger.info('Connected to SQLite', { path: dbPath });
    return 'sqlite';
  } catch (err) {
    logger.error('Could not connect to any database', { msg: err.message });
    throw err;
  }
}

/**
 * Execute a query.
 */
export async function query(text, params = []) {
  if (dbType === 'postgresql') {
    return db.query(text, params);
  } else {
    // SQLite: convert $1, $2 placeholders to ?
    const sql = text.replace(/\$(\d+)/g, '?');
    const stmt = db.prepare(sql);
    if (text.trim().toUpperCase().startsWith('SELECT') || text.trim().toUpperCase().startsWith('WITH')) {
      const result = stmt.all(...params);
      // node:sqlite in Node.js v24+ returns { value: [], ... } instead of plain array
      const rows = Array.isArray(result) ? result : (result?.value || []);
      return { rows };
    } else {
      const info = stmt.run(...params);
      return { rows: [], rowCount: info.changes, lastInsertRowid: info.lastInsertRowid };
    }
  }
}

/**
 * Get a single row.
 */
export async function queryOne(text, params = []) {
  const result = await query(text, params);
  if (dbType === 'postgresql') {
    return result.rows[0] || null;
  } else {
    return result.rows?.[0] || null;
  }
}

/**
 * Get all rows.
 */
export async function queryAll(text, params = []) {
  const result = await query(text, params);
  if (dbType === 'postgresql') {
    return result.rows;
  } else {
    return result.rows || [];
  }
}

/**
 * Run inside a transaction.
 */
export async function transaction(fn) {
  if (dbType === 'postgresql') {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } else {
    db.exec('BEGIN');
    try {
      const result = await fn(db);
      db.exec('COMMIT');
      return result;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
}

/**
 * Batch insert.
 */
export async function bulkInsert(table, columns, rows) {
  if (rows.length === 0) return;

  if (dbType === 'postgresql') {
    const client = await db.connect();
    try {
      const colList = columns.join(', ');
      const placeholders = columns.map((_, i) => `$${i + 1}`).join(', ');
      const sql = `INSERT INTO ${table} (${colList}) VALUES (${placeholders}) ON CONFLICT DO NOTHING`;
      await client.query('BEGIN');
      for (const row of rows) {
        await client.query(sql, row);
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } else {
    const colList = columns.join(', ');
    const placeholders = columns.map(() => '?').join(', ');
    const sql = `INSERT OR IGNORE INTO ${table} (${colList}) VALUES (${placeholders})`;
    const stmt = db.prepare(sql);
    db.exec('BEGIN');
    try {
      for (const row of rows) {
        stmt.run(...row);
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
}

/**
 * Close the database.
 */
export async function closeDatabase() {
  if (db) {
    if (dbType === 'postgresql') {
      await db.end();
    } else {
      db.close();
    }
    db = null;
    logger.info('Database closed');
  }
}

/**
 * Test the connection.
 */
export async function testConnection() {
  try {
    if (dbType === 'postgresql') {
      const result = await query('SELECT NOW() as time, current_database() as db');
      logger.info('PostgreSQL connected', { db: result.rows[0].db });
      return true;
    } else {
      await query('SELECT 1 as ok');
      logger.info('SQLite connected');
      return true;
    }
  } catch (err) {
    logger.error('Database connection failed', { msg: err.message });
    return false;
  }
}

/**
 * Get the database type.
 */
export function getDbType() {
  return dbType;
}

/**
 * Get current timestamp SQL expression.
 */
export function now() {
  return dbType === 'postgresql' ? 'NOW()' : "datetime('now')";
}

/**
 * Execute INSERT ... RETURNING and get the inserted row.
 */
export async function insertReturning(sql, params = [], returningCol = 'id') {
  if (dbType === 'postgresql') {
    const result = await query(sql + ` RETURNING ${returningCol}`, params);
    return result.rows?.[0]?.[returningCol] || null;
  } else {
    // SQLite: run INSERT, then get lastInsertRowid
    await query(sql, params);
    const result = await query(`SELECT last_insert_rowid() as id`);
    return result.rows?.[0]?.id || null;
  }
}

// Legacy compatibility
export const getPool = () => db;
export const closePool = closeDatabase;
