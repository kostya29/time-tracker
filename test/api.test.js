import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HOUR, MINUTE, reportQuery, startTestApp } from './helpers.js';

async function setup(t, options) {
  const app = await startTestApp(options);
  t.after(() => app.close());
  return app;
}

async function addEmployee(app, name) {
  const { status, body } = await app.post('/api/employees', { name });
  assert.equal(status, 201);
  return body.id;
}

/** Запускает и останавливает таймер в заданные моменты. */
async function work(app, employeeId, description, startIso, endIso) {
  app.clock.set(startIso);
  assert.equal((await app.post(`/api/employees/${employeeId}/timer/start`, { description })).status, 201);
  app.clock.set(endIso);
  assert.equal((await app.post(`/api/employees/${employeeId}/timer/stop`)).status, 200);
}

// --- Сотрудники ---

test('добавление сотрудника: появляется в списке без запущенного таймера', async (t) => {
  const app = await setup(t);
  const created = await app.post('/api/employees', { name: '  Анна Смирнова  ' });
  assert.equal(created.status, 201);
  assert.equal(created.body.name, 'Анна Смирнова');

  const list = await app.get('/api/employees');
  assert.deepEqual(list.body, [{ id: created.body.id, name: 'Анна Смирнова', activeEntry: null }]);
});

test('добавление сотрудника: пустое или слишком длинное имя отклоняется (400)', async (t) => {
  const app = await setup(t);
  for (const body of [{ name: '' }, { name: '   ' }, { name: 42 }, {}, { name: 'я'.repeat(101) }, { name: '\u200B' }, { name: '!!!' }]) {
    const response = await app.post('/api/employees', body);
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.ok(response.body.error);
  }
  assert.equal((await app.post('/api/employees')).status, 400, 'запрос без тела');
  assert.deepEqual((await app.get('/api/employees')).body, []);
});

test('добавление сотрудника: невидимые символы вырезаются из имени, управляющие становятся пробелом', async (t) => {
  const app = await setup(t);
  const response = await app.post('/api/employees', { name: '\u202EАнна\u0000Смирнова\u200B' });
  assert.equal(response.status, 201);
  assert.equal(response.body.name, 'Анна Смирнова');
});

test('добавление сотрудника: имя из одних хангыльских заполнителей отклоняется — они невидимы, хотя считаются буквами', async (t) => {
  const app = await setup(t);
  for (const name of ['\u3164', '\u115F', '\u1160', '\uFFA0', ' \u3164\u3164 ']) {
    assert.equal((await app.post('/api/employees', { name })).status, 400, JSON.stringify(name));
  }
  assert.deepEqual((await app.get('/api/employees')).body, []);
});

test('табуляция, перевод строки и хангыльский заполнитель между словами становятся пробелом, а не склеивают слова', async (t) => {
  const app = await setup(t);
  const employee = await app.post('/api/employees', { name: 'Анна\tСмирнова' });
  assert.equal(employee.body.name, 'Анна Смирнова');
  for (const filler of ['\u3164', '\uFFA0']) {
    assert.equal((await app.post('/api/employees', { name: `Иван${filler}Петров` })).body.name, 'Иван Петров', filler);
  }
  const started = await app.post(`/api/employees/${employee.body.id}/timer/start`, { description: 'Созвон\r\nс  заказчиком' });
  assert.equal(started.body.description, 'Созвон с заказчиком');
});

// --- Таймер ---

test('таймер: запуск и остановка дают запись с описанием задачи и верной длительностью', async (t) => {
  const app = await setup(t);
  const id = await addEmployee(app, 'Игорь Ветров');

  const started = await app.post(`/api/employees/${id}/timer/start`, { description: 'Код-ревью' });
  assert.equal(started.status, 201);
  assert.equal(started.body.description, 'Код-ревью');
  assert.equal(started.body.endedAt, null);

  app.clock.advance(90 * MINUTE);
  const running = (await app.get('/api/employees')).body[0].activeEntry;
  assert.equal(running.description, 'Код-ревью');
  assert.equal(running.elapsedMs, 90 * MINUTE);

  const stopped = await app.post(`/api/employees/${id}/timer/stop`);
  assert.equal(stopped.status, 200);
  assert.equal(stopped.body.durationMs, 90 * MINUTE);
  assert.equal((await app.get('/api/employees')).body[0].activeEntry, null);
});

test('повторный запуск таймера, пока он идёт, отклоняется (409), идущая запись остаётся одна', async (t) => {
  const app = await setup(t);
  const id = await addEmployee(app, 'Игорь Ветров');
  await app.post(`/api/employees/${id}/timer/start`, { description: 'Первая задача' });

  app.clock.advance(5 * MINUTE);
  const second = await app.post(`/api/employees/${id}/timer/start`, { description: 'Вторая задача' });
  assert.equal(second.status, 409);
  assert.match(second.body.error, /уже запущен/);

  const running = app.db.prepare('SELECT description FROM time_entries WHERE ended_at IS NULL').all();
  assert.deepEqual(running.map((row) => row.description), ['Первая задача']);
});

test('повторный запуск таймера: из двух одновременных запросов проходит только один', async (t) => {
  const app = await setup(t);
  const id = await addEmployee(app, 'Игорь Ветров');
  const responses = await Promise.all([
    app.post(`/api/employees/${id}/timer/start`, { description: 'Вкладка 1' }),
    app.post(`/api/employees/${id}/timer/start`, { description: 'Вкладка 2' }),
  ]);
  assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409]);
});

test('повторный запуск таймера: база сама не даёт создать второй идущий таймер', async (t) => {
  const app = await setup(t);
  const id = await addEmployee(app, 'Игорь Ветров');
  const insert = app.db.prepare('INSERT INTO time_entries (employee_id, description, started_at) VALUES (?, ?, ?)');
  insert.run(id, 'Первая', 1);
  assert.throws(() => insert.run(id, 'Вторая', 2), { errcode: 2067 });
});

test('повторный запуск таймера после остановки создаёт новую запись, отчёт суммирует обе', async (t) => {
  const app = await setup(t);
  const id = await addEmployee(app, 'Ольга Кузнецова');
  await work(app, id, 'Созвон', '2026-12-07T09:00:00Z', '2026-12-07T09:30:00Z');
  await work(app, id, 'Созвон', '2026-12-07T10:00:00Z', '2026-12-07T10:45:00Z');

  const report = await app.get(reportQuery('2026-12-07T00:00:00Z', '2026-12-08T00:00:00Z'));
  assert.equal(report.body.employees[0].entries.length, 2);
  assert.equal(report.body.employees[0].totalMs, 75 * MINUTE);
});

test('повторный запуск таймера: таймеры разных сотрудников не мешают друг другу', async (t) => {
  const app = await setup(t);
  const anna = await addEmployee(app, 'Анна Смирнова');
  const pavel = await addEmployee(app, 'Павел Орлов');
  assert.equal((await app.post(`/api/employees/${anna}/timer/start`, { description: 'Отчёт' })).status, 201);
  assert.equal((await app.post(`/api/employees/${pavel}/timer/start`, { description: 'Тесты' })).status, 201);
  assert.equal((await app.post(`/api/employees/${anna}/timer/stop`)).status, 200);

  const [annaState, pavelState] = (await app.get('/api/employees')).body;
  assert.equal(annaState.activeEntry, null);
  assert.equal(pavelState.activeEntry.description, 'Тесты');
});

test('таймер: «Стоп» по устаревшему экрану не останавливает задачу, запущенную после него (409)', async (t) => {
  const app = await setup(t);
  const id = await addEmployee(app, 'Игорь Ветров');
  const seen = (await app.post(`/api/employees/${id}/timer/start`, { description: 'Первая задача' })).body;
  // Другое устройство остановило задачу, которую видит пользователь, и запустило новую
  app.clock.advance(5 * MINUTE);
  await app.post(`/api/employees/${id}/timer/stop`);
  const current = (await app.post(`/api/employees/${id}/timer/start`, { description: 'Вторая задача' })).body;

  app.clock.advance(MINUTE);
  const stale = await app.post(`/api/employees/${id}/timer/stop`, { entryId: seen.id });
  assert.equal(stale.status, 409);
  assert.match(stale.body.error, /уже остановлена/);
  assert.equal((await app.get('/api/employees')).body[0].activeEntry.id, current.id);

  const stopped = await app.post(`/api/employees/${id}/timer/stop`, { entryId: current.id });
  assert.equal(stopped.status, 200);
  assert.equal(stopped.body.id, current.id);

  const nothingRunning = await app.post(`/api/employees/${id}/timer/stop`, { entryId: current.id });
  assert.equal(nothingRunning.status, 409);
  assert.match(nothingRunning.body.error, /не запущен/);
});

test('таймер: некорректный entryId при остановке — 400', async (t) => {
  const app = await setup(t);
  const id = await addEmployee(app, 'Игорь Ветров');
  await app.post(`/api/employees/${id}/timer/start`, { description: 'Задача' });
  for (const entryId of ['1', 0, -1, 1.5, null, true]) {
    assert.equal((await app.post(`/api/employees/${id}/timer/stop`, { entryId })).status, 400, JSON.stringify(entryId));
  }
  assert.notEqual((await app.get('/api/employees')).body[0].activeEntry, null);
});

test('таймер: остановка без запуска отклоняется (409)', async (t) => {
  const app = await setup(t);
  const id = await addEmployee(app, 'Павел Орлов');
  const response = await app.post(`/api/employees/${id}/timer/stop`);
  assert.equal(response.status, 409);
  assert.match(response.body.error, /не запущен/);
});

test('таймер: несуществующий или некорректный сотрудник — 404', async (t) => {
  const app = await setup(t);
  for (const id of ['999', 'abc', '0', '1.5', '-1']) {
    assert.equal((await app.post(`/api/employees/${id}/timer/start`, { description: 'Задача' })).status, 404, id);
    assert.equal((await app.post(`/api/employees/${id}/timer/stop`)).status, 404, id);
  }
});

test('таймер: без описания задачи или с некорректным JSON не запускается (400)', async (t) => {
  const app = await setup(t);
  const id = await addEmployee(app, 'Павел Орлов');
  for (const body of [{}, { description: '  ' }, { description: 'я'.repeat(501) }, '{"description":']) {
    assert.equal((await app.post(`/api/employees/${id}/timer/start`, body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await app.get('/api/employees')).body[0].activeEntry, null);
});

// --- Отчёт ---

test('отчёт: записи и общее время каждого сотрудника за выбранный период', async (t) => {
  const app = await setup(t);
  const anna = await addEmployee(app, 'Анна Смирнова');
  const igor = await addEmployee(app, 'Игорь Ветров');
  await work(app, anna, 'Старая задача', '2026-11-20T09:00:00Z', '2026-11-20T10:00:00Z');
  await work(app, anna, 'Макет формы', '2026-12-01T09:00:00Z', '2026-12-01T11:00:00Z');
  await work(app, igor, 'Код-ревью', '2026-12-01T12:00:00Z', '2026-12-01T13:00:00Z');
  await work(app, anna, 'Правки макета', '2026-12-02T10:00:00Z', '2026-12-02T10:30:00Z');

  const { status, body } = await app.get(reportQuery('2026-12-01T00:00:00Z', '2026-12-03T00:00:00Z'));
  assert.equal(status, 200);
  assert.equal(body.totalMs, 3.5 * HOUR);
  const [annaReport, igorReport] = body.employees;
  assert.equal(annaReport.name, 'Анна Смирнова');
  assert.equal(annaReport.totalMs, 2.5 * HOUR);
  assert.deepEqual(annaReport.entries.map((entry) => entry.description), ['Макет формы', 'Правки макета']);
  assert.equal(igorReport.totalMs, 1 * HOUR);
  assert.deepEqual(annaReport.entries[0], {
    id: annaReport.entries[0].id,
    description: 'Макет формы',
    startedAt: Date.parse('2026-12-01T09:00:00Z'),
    endedAt: Date.parse('2026-12-01T11:00:00Z'),
    durationMs: 2 * HOUR,
    running: false,
    clipped: false,
  });
});

test('отчёт: запись через границу периода учитывается только своей частью и помечается', async (t) => {
  const app = await setup(t);
  const id = await addEmployee(app, 'Ольга Кузнецова');
  await work(app, id, 'Ночной релиз', '2026-12-01T22:00:00Z', '2026-12-02T02:00:00Z');

  for (const [from, to] of [
    ['2026-12-01T00:00:00Z', '2026-12-02T00:00:00Z'],
    ['2026-12-02T00:00:00Z', '2026-12-03T00:00:00Z'],
  ]) {
    const entry = (await app.get(reportQuery(from, to))).body.employees[0].entries[0];
    assert.equal(entry.durationMs, 2 * HOUR);
    assert.equal(entry.clipped, true);
  }
});

test('отчёт: идущий таймер учитывается до текущего момента', async (t) => {
  const app = await setup(t);
  const id = await addEmployee(app, 'Павел Орлов');
  app.clock.set('2026-12-07T09:00:00Z');
  await app.post(`/api/employees/${id}/timer/start`, { description: 'Тестирование релиза' });
  app.clock.set('2026-12-07T11:30:00Z');

  const report = (await app.get(reportQuery('2026-12-07T00:00:00Z', '2026-12-08T00:00:00Z'))).body;
  assert.equal(report.totalMs, 2.5 * HOUR);
  assert.equal(report.employees[0].entries[0].running, true);
  assert.equal(report.employees[0].entries[0].endedAt, null);
});

test('отчёт: время с точностью до секунды — строки складываются в итог, соседние дни — в отчёт за оба дня', async (t) => {
  const app = await setup(t);
  const id = await addEmployee(app, 'Анна Смирнова');
  await work(app, id, 'Макет', '2026-12-07T09:00:00.600Z', '2026-12-07T09:10:01.200Z');
  await work(app, id, 'Через полночь', '2026-12-07T23:59:59.700Z', '2026-12-08T00:00:02.400Z');
  app.clock.set('2026-12-08T08:00:00.300Z');
  await app.post(`/api/employees/${id}/timer/start`, { description: 'Идущая' });
  app.clock.set('2026-12-08T08:30:00.800Z');

  const day1 = (await app.get(reportQuery('2026-12-07T00:00:00Z', '2026-12-08T00:00:00Z'))).body;
  const day2 = (await app.get(reportQuery('2026-12-08T00:00:00Z', '2026-12-09T00:00:00Z'))).body;
  const both = (await app.get(reportQuery('2026-12-07T00:00:00Z', '2026-12-09T00:00:00Z'))).body;
  for (const report of [day1, day2, both]) {
    const entries = report.employees[0].entries;
    assert.ok(entries.every((entry) => entry.durationMs % 1000 === 0), JSON.stringify(entries));
    assert.equal(report.totalMs, entries.reduce((sum, entry) => sum + entry.durationMs, 0));
  }
  assert.deepEqual([day1.totalMs, day2.totalMs, both.totalMs], [602_000, 1_802_000, 2_404_000]);
});

test('отчёт по одному сотруднику', async (t) => {
  const app = await setup(t);
  const anna = await addEmployee(app, 'Анна Смирнова');
  const igor = await addEmployee(app, 'Игорь Ветров');
  await work(app, anna, 'Макет', '2026-12-07T09:00:00Z', '2026-12-07T10:00:00Z');
  await work(app, igor, 'Ревью', '2026-12-07T09:00:00Z', '2026-12-07T09:20:00Z');

  const body = (await app.get(reportQuery('2026-12-07T00:00:00Z', '2026-12-08T00:00:00Z', igor))).body;
  assert.deepEqual(body.employees.map((employee) => employee.name), ['Игорь Ветров']);
  assert.equal(body.totalMs, 20 * MINUTE);
});

test('пустой отчёт: период без записей — 200 и нулевые итоги у каждого сотрудника', async (t) => {
  const app = await setup(t);
  const id = await addEmployee(app, 'Анна Смирнова');
  await work(app, id, 'Макет', '2026-12-07T09:00:00Z', '2026-12-07T10:00:00Z');

  const { status, body } = await app.get(reportQuery('2026-11-01T00:00:00Z', '2026-11-08T00:00:00Z'));
  assert.equal(status, 200);
  assert.deepEqual(body, {
    from: '2026-11-01T00:00:00.000Z',
    to: '2026-11-08T00:00:00.000Z',
    totalMs: 0,
    employees: [{ id, name: 'Анна Смирнова', totalMs: 0, entries: [] }],
  });
});

test('пустой отчёт: сотрудников ещё нет', async (t) => {
  const app = await setup(t);
  const { status, body } = await app.get(reportQuery('2026-12-01T00:00:00Z', '2026-12-08T00:00:00Z'));
  assert.equal(status, 200);
  assert.equal(body.totalMs, 0);
  assert.deepEqual(body.employees, []);
});

test('пустой отчёт: выбран сотрудник без записей', async (t) => {
  const app = await setup(t);
  const anna = await addEmployee(app, 'Анна Смирнова');
  const igor = await addEmployee(app, 'Игорь Ветров');
  await work(app, anna, 'Макет', '2026-12-07T09:00:00Z', '2026-12-07T10:00:00Z');

  const body = (await app.get(reportQuery('2026-12-07T00:00:00Z', '2026-12-08T00:00:00Z', igor))).body;
  assert.equal(body.totalMs, 0);
  assert.deepEqual(body.employees, [{ id: igor, name: 'Игорь Ветров', totalMs: 0, entries: [] }]);
});

test('пустой отчёт: будущий период при идущем таймере — ноль, а не отрицательное время', async (t) => {
  const app = await setup(t);
  const id = await addEmployee(app, 'Павел Орлов');
  app.clock.set('2026-12-07T09:00:00Z');
  await app.post(`/api/employees/${id}/timer/start`, { description: 'Задача' });
  app.clock.set('2026-12-07T10:00:00Z');

  const body = (await app.get(reportQuery('2026-12-08T00:00:00Z', '2026-12-15T00:00:00Z'))).body;
  assert.equal(body.totalMs, 0);
  assert.deepEqual(body.employees[0].entries, []);
});

test('отчёт: некорректный период или сотрудник — 400, несуществующий сотрудник — 404', async (t) => {
  const app = await setup(t);
  const from = '2026-12-01T00:00:00Z';
  const to = '2026-12-08T00:00:00Z';
  for (const path of [
    '/api/report',
    reportQuery('2026-12-01', '2026-12-08'),
    reportQuery(to, from),
    reportQuery(from, to, 'abc'),
    `${reportQuery(from, to)}&from=${encodeURIComponent(from)}`,
  ]) {
    const response = await app.get(path);
    assert.equal(response.status, 400, path);
    assert.ok(response.body.error);
  }
  assert.equal((await app.get(reportQuery(from, to, 999))).status, 404);
});

// --- Прочее ---

test('демо-режим: сообщается клиенту и ограничивает число сотрудников и записей', async (t) => {
  const app = await setup(t, { demoLimits: { maxEmployees: 2, maxEntries: 2 } });
  assert.deepEqual((await app.get('/api/config')).body, { demo: true });
  const id = await addEmployee(app, 'Сотрудник 1');
  await addEmployee(app, 'Сотрудник 2');
  assert.equal((await app.post('/api/employees', { name: 'Сотрудник 3' })).status, 409);

  await work(app, id, 'Задача 1', '2026-12-07T09:00:00Z', '2026-12-07T09:10:00Z');
  await work(app, id, 'Задача 2', '2026-12-07T09:20:00Z', '2026-12-07T09:30:00Z');
  const third = await app.post(`/api/employees/${id}/timer/start`, { description: 'Задача 3' });
  assert.equal(third.status, 409);
  assert.match(third.body.error, /лимит записей/);
});

test('обычный режим: без демо-ограничений', async (t) => {
  const app = await setup(t);
  assert.deepEqual((await app.get('/api/config')).body, { demo: false });
});

test('слишком большой запрос — 413, неподдерживаемая кодировка — 415, ответы в JSON', async (t) => {
  const app = await setup(t);
  const huge = await app.post('/api/employees', { name: 'я'.repeat(20_000) });
  assert.equal(huge.status, 413);
  assert.match(huge.body.error, /Слишком большой/);

  const response = await fetch(`${app.baseUrl}/api/employees`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=koi8-r' },
    body: '{"name":"Анна"}',
  });
  assert.equal(response.status, 415);
  assert.deepEqual(await response.json(), { error: 'Некорректный запрос' });
});

test('неожиданная ошибка базы при запуске таймера — 500, а не «таймер уже запущен»', async (t) => {
  const app = await setup(t);
  const id = await addEmployee(app, 'Павел Орлов');
  app.db.exec("CREATE TRIGGER broken BEFORE INSERT ON time_entries BEGIN SELECT RAISE(ABORT, 'сбой'); END");
  const logged = t.mock.method(console, 'error', () => {});

  const response = await app.post(`/api/employees/${id}/timer/start`, { description: 'Задача' });
  assert.equal(response.status, 500);
  assert.deepEqual(response.body, { error: 'Внутренняя ошибка сервера' });
  assert.equal(logged.mock.callCount(), 1);
});

test('страница отдаётся с заголовками безопасности', async (t) => {
  const app = await setup(t);
  const response = await fetch(`${app.baseUrl}/`);
  assert.equal(response.status, 200);
  assert.match(await response.text(), /<title>Учёт рабочего времени<\/title>/);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('content-security-policy'), "default-src 'self'; frame-ancestors 'none'");
  assert.equal(response.headers.get('x-powered-by'), null);
});

test('неизвестный адрес API — 404 в JSON', async (t) => {
  const app = await setup(t);
  const response = await app.get('/api/unknown');
  assert.equal(response.status, 404);
  assert.ok(response.body.error);
});
