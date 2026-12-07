import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVER = fileURLToPath(new URL('../src/server.js', import.meta.url));

/** Запускает настоящий сервер отдельным процессом той же версии Node и ждёт строку с портом. */
async function startServer(t, dbPath) {
  const child = spawn(process.execPath, [SERVER], {
    env: { ...process.env, DB_PATH: dbPath, PORT: '0', DEMO_MODE: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  // Если тест упадёт раньше, чем остановит сервер, процесс всё равно будет убит и node --test не зависнет
  t.after(() => child.kill('SIGKILL'));
  let output = '';
  const port = await new Promise((resolve, reject) => {
    child.stderr.on('data', (chunk) => {
      output += chunk;
    });
    child.stdout.on('data', (chunk) => {
      output += chunk;
      const match = /localhost:(\d+)/.exec(output);
      if (match) resolve(Number(match[1]));
    });
    child.on('exit', (code) => reject(new Error(`сервер завершился с кодом ${code}: ${output}`)));
  });
  const call = async (method, path, body) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, body: await response.json() };
  };
  return { child, call };
}

function tempDbPath(t) {
  const dir = mkdtempSync(join(tmpdir(), 'time-tracker-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return join(dir, 'nested', 'timetracker.db');
}

test('сохранение данных после перезапуска: сотрудник и идущий таймер переживают аварийное завершение', async (t) => {
  const dbPath = tempDbPath(t);

  const first = await startServer(t, dbPath);
  const { body: employee } = await first.call('POST', '/api/employees', { name: 'Анна Смирнова' });
  assert.equal((await first.call('POST', `/api/employees/${employee.id}/timer/start`, { description: 'Отчёт' })).status, 201);
  first.child.kill('SIGKILL');
  await once(first.child, 'exit');

  const second = await startServer(t, dbPath);
  const [restored] = (await second.call('GET', '/api/employees')).body;
  assert.equal(restored.name, 'Анна Смирнова');
  assert.equal(restored.activeEntry.description, 'Отчёт');

  const stopped = await second.call('POST', `/api/employees/${employee.id}/timer/stop`);
  assert.equal(stopped.status, 200);
  assert.ok(stopped.body.durationMs >= 0);

  // Останавливаем до удаления временной папки: в Windows открытый файл базы не удалить
  second.child.kill('SIGKILL');
  await once(second.child, 'exit');
});

test('сервер штатно завершается по SIGTERM', { skip: process.platform === 'win32' && 'в Windows нет POSIX-сигналов' }, async (t) => {
  const server = await startServer(t, tempDbPath(t));
  server.child.kill('SIGTERM');
  const [code] = await once(server.child, 'exit');
  assert.equal(code, 0);
});
