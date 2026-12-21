import 'dotenv/config';
import { Client } from 'pg';

async function checkConnection(label, connectionString) {
  const client = new Client({ connectionString });
  await client.connect();
  const res = await client.query('SELECT current_database() AS db, version() AS ver');
  console.log(`${label}: connected to "${res.rows[0].db}"`);
  await client.end();
}

async function main() {
  const primary = process.env.DATABASE_URL;
  if (!primary) {
    throw new Error('DATABASE_URL is not configured in .env');
  }
  await checkConnection('DATABASE_URL', primary);

  const testUrl = process.env.TEST_DATABASE_URL;
  if (testUrl && !testUrl.includes('CHANGE_ME')) {
    try {
      await checkConnection('TEST_DATABASE_URL', testUrl);
    } catch (err) {
      console.warn('TEST_DATABASE_URL optional check failed:', err.message);
    }
  }
}

main().catch((err) => {
  console.error('Database verification failed:', err.message);
  process.exit(1);
});
