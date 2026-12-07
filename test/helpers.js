import { once } from 'node:events';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/db.js';

export const MINUTE = 60 * 1000;
export const HOUR = 60 * MINUTE;

/** Поднимает приложение на свободном порту с базой в памяти и управляемыми часами. */
export async function startTestApp({ now = Date.parse('2026-12-07T09:00:00Z'), demoLimits = null } = {}) {
  const db = openDatabase(':memory:');
  const clock = {
    now,
    set(isoString) {
      clock.now = Date.parse(isoString);
    },
    advance(ms) {
      clock.now += ms;
    },
  };
  const server = createApp({ db, now: () => clock.now, demoLimits }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  async function request(method, path, body) {
    const response = await fetch(baseUrl + path, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  return {
    db,
    clock,
    baseUrl,
    request,
    get: (path) => request('GET', path),
    post: (path, body) => request('POST', path, body),
    async close() {
      server.closeAllConnections();
      server.close();
      db.close();
    },
  };
}

export function reportQuery(from, to, employeeId) {
  const params = new URLSearchParams({ from, to });
  if (employeeId !== undefined) params.set('employeeId', String(employeeId));
  return `/api/report?${params}`;
}
