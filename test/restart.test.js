import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import http from 'node:http';
import { createServer } from 'node:net';
import { createTempDbPath, SERVER_SCRIPT, startServerProcess } from './server-process.js';

async function startServer(t, dbPath) {
  const server = await startServerProcess({ dbPath });
  // Если тест упадёт раньше, чем остановит сервер, процесс всё равно будет убит и node --test не зависнет
  t.after(() => server.stop());
  const call = async (method, path, body) => {
    const response = await fetch(server.url + path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, body: await response.json() };
  };
  return { ...server, call };
}

function tempDbPath(t) {
  const { dbPath, remove } = createTempDbPath();
  t.after(remove);
  return dbPath;
}

/** Запускает сервер, который должен сам завершиться, и возвращает код выхода и stderr. */
async function runUntilExit(t, env) {
  const child = spawn(process.execPath, [SERVER_SCRIPT], {
    env: { ...process.env, DB_PATH: tempDbPath(t), ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => child.kill('SIGKILL'));
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  const [code] = await once(child, 'exit');
  return { code, stderr };
}

/**
 * Начинает POST и не дописывает тело, как зависший клиент; возвращает функцию, которая дописывает его и отдаёт код ответа.
 * Expect: 100-continue — чтобы дождаться, пока сервер принял запрос: иначе сигнал мог бы его опередить.
 */
async function startStalledRequest(t, url) {
  const body = JSON.stringify({ name: 'Анна Смирнова' });
  const request = http.request(`${url}/api/employees`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(body),
      Expect: '100-continue',
      Connection: 'close',
    },
  });
  request.on('error', () => {});
  t.after(() => request.destroy());
  request.flushHeaders();
  await once(request, 'continue');
  request.write(body.slice(0, 5));
  return async () => {
    request.end(body.slice(5));
    const [response] = await once(request, 'response');
    response.resume();
    return response.statusCode;
  };
}

/** Проверяет, что через ms миллисекунд процесс ещё жив. */
async function stillRunningAfter(child, ms) {
  await new Promise((resolve) => setTimeout(resolve, ms));
  return child.exitCode === null && child.signalCode === null;
}

const SKIP_ON_WINDOWS = process.platform === 'win32' && 'в Windows нет POSIX-сигналов';

test('сохранение данных после перезапуска: сотрудник и идущий таймер переживают аварийное завершение', async (t) => {
  const dbPath = tempDbPath(t);

  const first = await startServer(t, dbPath);
  const { body: employee } = await first.call('POST', '/api/employees', { name: 'Анна Смирнова' });
  assert.equal((await first.call('POST', `/api/employees/${employee.id}/timer/start`, { description: 'Отчёт' })).status, 201);
  await first.stop();

  const second = await startServer(t, dbPath);
  const [restored] = (await second.call('GET', '/api/employees')).body;
  assert.equal(restored.name, 'Анна Смирнова');
  assert.equal(restored.activeEntry.description, 'Отчёт');

  const stopped = await second.call('POST', `/api/employees/${employee.id}/timer/stop`);
  assert.equal(stopped.status, 200);
  assert.ok(stopped.body.durationMs >= 0);

  // Останавливаем до удаления временной папки: в Windows открытый файл базы не удалить
  await second.stop();
});

test('сервер штатно завершается по SIGTERM', { skip: SKIP_ON_WINDOWS }, async (t) => {
  const server = await startServer(t, tempDbPath(t));
  server.child.kill('SIGTERM');
  const [code] = await once(server.child, 'exit');
  assert.equal(code, 0);
});

test('сервер: по SIGTERM даёт закончить начатый запрос и только потом завершается', { skip: SKIP_ON_WINDOWS, timeout: 15_000 }, async (t) => {
  const server = await startServer(t, tempDbPath(t));
  const finishRequest = await startStalledRequest(t, server.url);
  const exited = once(server.child, 'exit');

  server.child.kill('SIGTERM');
  assert.ok(await stillRunningAfter(server.child, 300), 'сервер вышел, не дождавшись запроса');
  assert.equal(await finishRequest(), 201);
  const [code] = await exited;
  assert.equal(code, 0);
});

test('сервер: зависший запрос задерживает SIGTERM не больше чем на 5 секунд', { skip: SKIP_ON_WINDOWS, timeout: 15_000 }, async (t) => {
  const server = await startServer(t, tempDbPath(t));
  await startStalledRequest(t, server.url);
  const exited = once(server.child, 'exit');

  const started = Date.now();
  server.child.kill('SIGTERM');
  const [code] = await exited;
  const elapsed = Date.now() - started;
  assert.equal(code, 0);
  assert.ok(elapsed >= 4500 && elapsed < 7000, `остановка заняла ${elapsed} мс, ожидалось около 5000`);
});

test('сервер: повторный сигнал сразу обрывает зависшие запросы и завершает процесс штатно', { skip: SKIP_ON_WINDOWS, timeout: 15_000 }, async (t) => {
  const server = await startServer(t, tempDbPath(t));
  await startStalledRequest(t, server.url);
  const exited = once(server.child, 'exit');

  // Так приходит Ctrl+C под npm start: по SIGINT от терминала и от npm. Пауза между ними нужна тесту:
  // два сигнала, отправленные подряд, система может слить в один
  server.child.kill('SIGINT');
  assert.ok(await stillRunningAfter(server.child, 200), 'сервер вышел по первому сигналу, не дождавшись запроса');
  const started = Date.now();
  server.child.kill('SIGINT');
  const [code] = await exited;
  assert.equal(code, 0);
  assert.ok(Date.now() - started < 1000, `выход занял ${Date.now() - started} мс`);
});

test('сервер: занятый порт — понятное сообщение и код выхода 1', async (t) => {
  const blocker = createServer().listen(0);
  await once(blocker, 'listening');
  t.after(() => blocker.close());

  const { code, stderr } = await runUntilExit(t, { PORT: String(blocker.address().port) });
  assert.equal(code, 1);
  assert.match(stderr, /Не удалось запустить сервер на порту \d+: .*EADDRINUSE/);
});

test('сервер: некорректный PORT — понятное сообщение и код выхода 1', { timeout: 15_000 }, async (t) => {
  for (const port of ['abc', '70000']) {
    const { code, stderr } = await runUntilExit(t, { PORT: port });
    assert.equal(code, 1, port);
    // Флаг m: на Node 22 перед сообщением в stderr стоит ExperimentalWarning от node:sqlite
    assert.match(stderr, /^Некорректный PORT/m, port);
  }
});

test('сервер: пустой PORT — порт по умолчанию 3000, а не случайный', { timeout: 15_000 }, async (t) => {
  const { dbPath, remove } = createTempDbPath();
  const child = spawn(process.execPath, [SERVER_SCRIPT], {
    env: { ...process.env, DB_PATH: dbPath, PORT: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  // Сначала остановить сервер, потом удалять папку: в Windows открытый файл базы не удалить, а упавшая очистка
  // оставила бы живой сервер, и прогон тестов не завершился бы
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL');
      await once(child, 'exit');
    }
    remove();
  });
  // Порт 3000 может быть занят другим процессом: тогда сервер сообщит, что не смог занять именно 3000
  let output = '';
  const port = await new Promise((resolve, reject) => {
    const check = (chunk) => {
      output += chunk;
      const match = /localhost:(\d+)|на порту (\d+)/.exec(output);
      if (match) resolve(Number(match[1] ?? match[2]));
    };
    child.stdout.on('data', check);
    child.stderr.on('data', check);
    child.on('exit', () => setImmediate(() => reject(new Error(`сервер завершился: ${output}`))));
  });
  assert.equal(port, 3000);
});
