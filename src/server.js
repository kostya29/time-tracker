import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { openDatabase } from './db.js';

const dbPath = process.env.DB_PATH || fileURLToPath(new URL('../data/timetracker.db', import.meta.url));
const port = Number(process.env.PORT ?? 3000);

const db = openDatabase(dbPath);
const app = createApp({ db, demo: process.env.DEMO_MODE === '1' });

const server = app.listen(port, () => {
  console.log(`Учёт рабочего времени: http://localhost:${server.address().port}`);
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
