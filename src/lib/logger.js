import { EventEmitter } from 'node:events';
import { config } from '../config/index.js';

const LEVELS = { error: 0, warn: 1, info: 2, debug: 3 };
const currentLevel = LEVELS[config.logLevel] ?? LEVELS.info;

const SENSITIVE_KEYS = [
  'api_key', 'apikey', 'api_secret', 'apisecret',
  'secret', 'token', 'password', 'apikey', 'apisecret',
  'database_url', 'databaseurl',
];

function redact(obj) {
  if (obj === null || obj === undefined) return obj;
  if (typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(redact);
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (SENSITIVE_KEYS.some(s => k.toLowerCase().includes(s))) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = redact(v);
    }
  }
  return out;
}

class Logger extends EventEmitter {
  constructor() {
    super();
    this.setMaxListeners(50);
  }

  _log(level, msg, meta = {}) {
    if (LEVELS[level] > currentLevel) return;
    const ts = new Date().toISOString();
    const safe = JSON.stringify(redact(meta));
    const line = `${ts} ${level.toUpperCase()} ${msg} ${safe}`;

    if (level === 'error') console.error(line);
    else if (level === 'warn') console.warn(line);
    else console.log(line);

    this.emit('log', { ts, level, msg, meta: redact(meta) });
  }

  error(msg, meta) { this._log('error', msg, meta); }
  warn(msg, meta) { this._log('warn', msg, meta); }
  info(msg, meta) { this._log('info', msg, meta); }
  debug(msg, meta) { this._log('debug', msg, meta); }
}

export const logger = new Logger();
