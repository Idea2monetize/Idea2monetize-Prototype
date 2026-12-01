/**
 * Usage numbers from the database, read-only. Shows whether people come back after the first analysis.
 *   npm run stats                    (uses DB_PATH, default data/prototype.db)
 *   npm run stats -- --json          (machine-readable)
 * Only counts; never prints emails or idea text.
 */
import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { computeStats, formatStats } from '../src/tools/stats.ts';

const path = process.env.DB_PATH || 'data/prototype.db';
if (!existsSync(path)) {
  console.error(`No database at ${path}. Start the app once, or set DB_PATH.`);
  process.exit(1);
}
const db = new DatabaseSync(path, { readOnly: true });
const s = computeStats(db, new Date());
console.log(process.argv.includes('--json') ? JSON.stringify(s, null, 2) : formatStats(s));
