import { fileURLToPath } from 'node:url';
import { createApp, DEMO_LIMITS } from './app.js';
import { openDatabase } from './db.js';

const dbPath = process.env.DB_PATH || fileURLToPath(new URL('../data/timetracker.db', import.meta.url));
const port = Number(process.env.PORT ?? 3000);

const db = openDatabase(dbPath);
const app = createApp({ db, demoLimits: process.env.DEMO_MODE === '1' ? DEMO_LIMITS : null });

// Express 5 передаёт ошибку запуска (например, занятый порт) в этот колбэк
const server = app.listen(port, (error) => {
  if (error) {
    console.error(`Не удалось запустить сервер на порту ${port}: ${error.message}`);
    process.exit(1);
  }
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
