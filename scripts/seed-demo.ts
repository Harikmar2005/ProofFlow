import 'dotenv/config';
import { closePool, isInMemoryDb } from '../src/db/index.ts';
import { ensureDemoDataSeeded } from '../src/server/seed.ts';

async function main() {
  if (isInMemoryDb) {
    console.log(
      'No DATABASE_URL or SQL_HOST configured; skipping persistent seed (in-memory DB seeds automatically on server start).',
    );
    return;
  }
  await ensureDemoDataSeeded();
  console.log('Idempotent demo seed completed safely (existing user data untouched).');
}

main()
  .catch((err) => {
    console.error('Demo seed failed:', err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });
