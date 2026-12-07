import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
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

test('сервер штатно завершается по SIGTERM', { skip: process.platform === 'win32' && 'в Windows нет POSIX-сигналов' }, async (t) => {
  const server = await startServer(t, tempDbPath(t));
  server.child.kill('SIGTERM');
  const [code] = await once(server.child, 'exit');
  assert.equal(code, 0);
});

test('сервер: занятый порт — понятное сообщение и код выхода 1', async (t) => {
  const blocker = createServer().listen(0);
  await once(blocker, 'listening');
  t.after(() => blocker.close());

  const child = spawn(process.execPath, [SERVER_SCRIPT], {
    env: { ...process.env, DB_PATH: tempDbPath(t), PORT: String(blocker.address().port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  const [code] = await once(child, 'exit');
  assert.equal(code, 1);
  assert.match(stderr, /Не удалось запустить сервер на порту \d+: .*EADDRINUSE/);
});
