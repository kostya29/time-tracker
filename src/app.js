import express from 'express';
import { fileURLToPath } from 'node:url';
import { HttpError } from './errors.js';
import { parsePeriod } from './period.js';
import { createTracker } from './tracker.js';

const PUBLIC_DIR = fileURLToPath(new URL('../public', import.meta.url));
// Публичное демо открыто на запись всем, поэтому объём данных в нём ограничен (а ночью данные сбрасываются)
export const DEMO_LIMITS = { maxEmployees: 50, maxEntries: 2000 };

/** HTTP-слой: разбирает запросы, вызывает трекер и превращает ошибки в JSON-ответы. demoLimits = null — обычный режим. */
export function createApp({ db, now = Date.now, demoLimits = null }) {
  const tracker = createTracker(db);
  // Время с точностью до секунды, как его показывает интерфейс: тогда строки отчёта точно складываются в итог
  const currentTime = () => Math.floor(now() / 1000) * 1000;
  const app = express();

  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'",
      'Referrer-Policy': 'no-referrer',
    });
    next();
  });
  app.use(express.json({ limit: '10kb' }));
  app.use(express.static(PUBLIC_DIR));

  app.get('/api/config', (req, res) => {
    res.json({ demo: demoLimits !== null });
  });

  app.get('/api/employees', (req, res) => {
    res.json(tracker.listEmployees(currentTime()));
  });

  app.post('/api/employees', (req, res) => {
    if (demoLimits && tracker.countEmployees() >= demoLimits.maxEmployees) {
      throw new HttpError(409, `В демо можно добавить не больше ${demoLimits.maxEmployees} сотрудников`);
    }
    const { name } = req.body ?? {};
    res.status(201).json(tracker.addEmployee(name, currentTime()));
  });

  app.post('/api/employees/:id/timer/start', (req, res) => {
    if (demoLimits && tracker.countEntries() >= demoLimits.maxEntries) {
      throw new HttpError(409, 'В демо достигнут лимит записей. Данные демо сбрасываются каждую ночь');
    }
    const { description } = req.body ?? {};
    res.status(201).json(tracker.startTimer(employeeIdFromPath(req.params.id), description, currentTime()));
  });

  app.post('/api/employees/:id/timer/stop', (req, res) => {
    const employeeId = employeeIdFromPath(req.params.id);
    const { entryId } = req.body ?? {};
    if (entryId !== undefined && !(Number.isSafeInteger(entryId) && entryId > 0)) {
      throw new HttpError(400, 'Некорректный entryId');
    }
    res.json(tracker.stopTimer(employeeId, entryId ?? null, currentTime()));
  });

  app.get('/api/report', (req, res) => {
    const { from, to, employeeId } = req.query;
    const period = parsePeriod(from, to);
    let id = null;
    if (employeeId !== undefined && employeeId !== '') {
      id = parseId(employeeId);
      if (id === null) throw new HttpError(400, 'Некорректный employeeId');
    }
    res.json(tracker.getReport(period, id, currentTime()));
  });

  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'Такого адреса в API нет' });
  });

  app.use((error, req, res, next) => {
    if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Тело запроса — некорректный JSON' });
    if (error.type === 'entity.too.large') return res.status(413).json({ error: 'Слишком большой запрос' });
    if (error.status >= 400 && error.status < 500) return res.status(error.status).json({ error: 'Некорректный запрос' });
    console.error(error);
    res.status(500).json({ error: 'Внутренняя ошибка сервера' });
  });

  return app;
}

function parseId(value) {
  return typeof value === 'string' && /^[1-9]\d{0,14}$/.test(value) ? Number(value) : null;
}

function employeeIdFromPath(value) {
  const id = parseId(value);
  if (id === null) throw new HttpError(404, 'Сотрудник не найден');
  return id;
}
