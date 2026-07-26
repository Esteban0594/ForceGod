/**
 * TradGod Research Engine — Entry Point
 */

import { start } from './presentation/server.js';

const isMain = process.argv[1] && (
  process.argv[1].endsWith('index.js') ||
  process.argv[1].endsWith('src/index.js')
);

if (isMain) {
  start();
}

export { start };
