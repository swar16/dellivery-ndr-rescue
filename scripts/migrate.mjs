import postgres from 'postgres';
import { readFile } from 'node:fs/promises';

const url = process.env.DIRECT_URL || process.env.DATABASE_URL;
if (!url) throw new Error('Set DATABASE_URL before migrating.');
const sql = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
try {
  await sql.unsafe(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  console.log('Rescue schema ready.');
} catch (error) {
  console.error('Migration failed', error.code);
  process.exitCode = 1;
} finally {
  await sql.end();
}
