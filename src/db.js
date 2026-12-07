import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// Время хранится в миллисекундах UTC; ended_at = NULL означает, что таймер идёт
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS employees (
    id         INTEGER PRIMARY KEY,
    name       TEXT    NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS time_entries (
    id          INTEGER PRIMARY KEY,
    employee_id INTEGER NOT NULL REFERENCES employees(id),
    description TEXT    NOT NULL,
    started_at  INTEGER NOT NULL,
    ended_at    INTEGER,
    CHECK (ended_at IS NULL OR ended_at >= started_at)
  );

  -- Не больше одного идущего таймера на сотрудника: это гарантирует сама база, а не проверка в коде
  CREATE UNIQUE INDEX IF NOT EXISTS one_running_timer_per_employee
    ON time_entries(employee_id) WHERE ended_at IS NULL;

  CREATE INDEX IF NOT EXISTS entries_by_employee_start ON time_entries(employee_id, started_at);
`;

export function openDatabase(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  // Время хранится с точностью до секунды. Записи прежних версий с миллисекундами округляются вниз один раз;
  // порядок начала и конца при этом сохраняется, поэтому CHECK не нарушается
  db.exec(`UPDATE time_entries SET started_at = started_at - started_at % 1000, ended_at = ended_at - ended_at % 1000
           WHERE started_at % 1000 <> 0 OR ended_at % 1000 <> 0`);
  return db;
}
