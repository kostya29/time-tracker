import express from 'express';
import { fileURLToPath } from 'node:url';
import { HttpError } from './errors.js';
import { parsePeriod } from './period.js';
import { createTracker } from './tracker.js';

const PUBLIC_DIR = fileURLToPath(new URL('../public', import.meta.url));
const DEMO_MAX_EMPLOYEES = 50;

/** HTTP-слой: разбирает запросы, вызывает трекер и превращает ошибки в JSON-ответы. */
export function createApp({ db, now = Date.now, demo = false }) {
  const tracker = createTracker(db);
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
    res.json({ demo });
  });

  app.get('/api/employees', (req, res) => {
    res.json(tracker.listEmployees(now()));
  });

  app.post('/api/employees', (req, res) => {
    if (demo && tracker.countEmployees() >= DEMO_MAX_EMPLOYEES) {
      throw new HttpError(409, `В демо можно добавить не больше ${DEMO_MAX_EMPLOYEES} сотрудников`);
    }
    const { name } = req.body ?? {};
    res.status(201).json(tracker.addEmployee(name, now()));
  });

  app.post('/api/employees/:id/timer/start', (req, res) => {
    const { description } = req.body ?? {};
    res.status(201).json(tracker.startTimer(employeeIdFromPath(req.params.id), description, now()));
  });

  app.post('/api/employees/:id/timer/stop', (req, res) => {
    res.json(tracker.stopTimer(employeeIdFromPath(req.params.id), now()));
  });

  app.get('/api/report', (req, res) => {
    const { from, to, employeeId } = req.query;
    const period = parsePeriod(from, to);
    let id = null;
    if (employeeId !== undefined && employeeId !== '') {
      id = parseId(employeeId);
      if (id === null) throw new HttpError(400, 'Некорректный employeeId');
    }
    res.json(tracker.getReport(period, id, now()));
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
