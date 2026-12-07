import { fileURLToPath } from 'node:url';
import { createApp, DEMO_LIMITS } from './app.js';
import { openDatabase } from './db.js';

const dbPath = process.env.DB_PATH || fileURLToPath(new URL('../data/timetracker.db', import.meta.url));
// Number() принял бы и «», и «1e3», и «0x50», поэтому порт проверяется как строка из цифр
const portValue = process.env.PORT || '3000';
if (!/^\d{1,5}$/.test(portValue) || Number(portValue) > 65535) {
  console.error(`Некорректный PORT: «${portValue}». Нужно целое число от 0 до 65535`);
  process.exit(1);
}
const port = Number(portValue);
// Сколько ждать незавершённые запросы при остановке: docker stop даёт 10 секунд, потом убивает процесс
const SHUTDOWN_TIMEOUT_MS = 5000;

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

let stopping = false;

/**
 * Штатная остановка: дождаться текущих запросов, но не дольше SHUTDOWN_TIMEOUT_MS. Повторный сигнал обрывает их сразу,
 * но база всё равно закрывается штатно. Под npm start один Ctrl+C приходит двумя SIGINT: от терминала и от npm.
 */
function shutdown() {
  if (stopping) {
    server.closeAllConnections();
    return;
  }
  stopping = true;
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => server.closeAllConnections(), SHUTDOWN_TIMEOUT_MS).unref();
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
