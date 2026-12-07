import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SERVER_SCRIPT = fileURLToPath(new URL('../src/server.js', import.meta.url));

/** Временная папка под файл базы; путь вложенный, чтобы проверялось и создание каталога. */
export function createTempDbPath() {
  const dir = mkdtempSync(join(tmpdir(), 'time-tracker-'));
  return {
    dbPath: join(dir, 'nested', 'timetracker.db'),
    remove: () => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }),
  };
}

/** Запускает настоящий сервер отдельным процессом той же версии Node и ждёт строку с портом. */
export async function startServerProcess({ dbPath, env = {} }) {
  const child = spawn(process.execPath, [SERVER_SCRIPT], {
    env: { ...process.env, DB_PATH: dbPath, PORT: '0', DEMO_MODE: '', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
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

  return {
    child,
    url: `http://127.0.0.1:${port}`,
    async stop() {
      if (child.exitCode !== null || child.signalCode !== null) return;
      child.kill('SIGKILL');
      await once(child, 'exit');
    },
  };
}
