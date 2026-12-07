import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../src/db.js';
import { parsePeriod } from '../src/period.js';
import { createTracker } from '../src/tracker.js';
import { createTempDbPath } from './server-process.js';

test('база: записи прежних версий с миллисекундами при открытии округляются до секунды, отчёт сходится', (t) => {
  const { dbPath, remove } = createTempDbPath();
  t.after(remove);
  // Так хранила время прежняя версия: с миллисекундами, в том числе у идущего таймера
  const old = openDatabase(dbPath);
  old.exec(`
    INSERT INTO employees (id, name, created_at) VALUES (1, 'Анна Смирнова', 0);
    INSERT INTO time_entries (employee_id, description, started_at, ended_at) VALUES
      (1, 'Макет', ${Date.parse('2026-12-07T09:00:00.600Z')}, ${Date.parse('2026-12-07T09:10:00.000Z')}),
      (1, 'Ревью', ${Date.parse('2026-12-07T10:00:00.000Z')}, ${Date.parse('2026-12-07T10:05:00.300Z')}),
      (1, 'Идёт', ${Date.parse('2026-12-07T11:00:00.900Z')}, NULL);
  `);
  old.close();

  const db = openDatabase(dbPath);
  try {
    const fractional = 'SELECT COUNT(*) AS count FROM time_entries WHERE started_at % 1000 <> 0 OR ended_at % 1000 <> 0';
    assert.equal(db.prepare(fractional).get().count, 0);

    const period = parsePeriod('2026-12-07T00:00:00Z', '2026-12-08T00:00:00Z');
    const report = createTracker(db).getReport(period, null, Date.parse('2026-12-07T11:01:00Z'));
    assert.deepEqual(report.employees[0].entries.map((entry) => entry.durationMs), [600_000, 300_000, 60_000]);
    assert.equal(report.totalMs, 960_000);
  } finally {
    db.close();
  }

  const reopened = new DatabaseSync(dbPath);
  try {
    assert.equal(reopened.prepare('SELECT COUNT(*) AS count FROM time_entries').get().count, 3);
  } finally {
    reopened.close();
  }
});
