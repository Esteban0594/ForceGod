import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config/index.js';

let dbInstance = null;

export function getDb() {
  if (dbInstance) return dbInstance;
  const dbPath = config.databasePath;
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  dbInstance = new DatabaseSync(dbPath);
  dbInstance.exec('PRAGMA journal_mode = WAL');
  dbInstance.exec('PRAGMA foreign_keys = ON');
  dbInstance.exec('PRAGMA synchronous = NORMAL');
  dbInstance.exec('PRAGMA cache_size = -64000');
  dbInstance.exec('PRAGMA temp_store = MEMORY');
  return dbInstance;
}

export function closeDb() {
  if (dbInstance) { dbInstance.close(); dbInstance = null; }
}

// Symbol helpers
export function nowTs() { return Math.floor(Date.now() / 1000); }

export function tsToIso(ts) { return new Date(ts * 1000).toISOString(); }

export function monthsAgoTs(months) {
  const d = new Date();
  d.setMonth(d.getMonth() - months);
  return Math.floor(d.getTime() / 1000);
}

// Timeframe helpers (Bybit format)
export const TIMEFRAME_SECONDS = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1h': 3600,
  '4h': 14400,
  '1d': 86400,
};
