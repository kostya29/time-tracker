import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createTempDbPath } from './server-process.js';

const SEED_SCRIPT = fileURLToPath(new URL('../scripts/seed.js', import.meta.url));
const execFileAsync = promisify(execFile);

function seed(dbPath, ...args) {
  return execFileAsync(process.execPath, [SEED_SCRIPT, ...args], { env: { ...process.env, DB_PATH: dbPath } });
}

function readDb(dbPath, sql) {
  const db = new DatabaseSync(dbPath);
  try {
    return db.prepare(sql).all();
  } finally {
    db.close();
  }
}

function tempDbPath(t) {
  const { dbPath, remove } = createTempDbPath();
  t.after(remove);
  return dbPath;
}

test('сид: вымышленные сотрудники, записи за неделю, один идущий таймер, ничего в будущем', async (t) => {
  const dbPath = tempDbPath(t);
  const before = Date.now();
  await seed(dbPath);

  const [stats] = readDb(
    dbPath,
    `SELECT (SELECT COUNT(*) FROM employees) AS employees,
            COUNT(*) AS entries,
            SUM(ended_at IS NULL) AS running,
            MAX(COALESCE(ended_at, started_at)) AS latest,
            MIN(started_at) AS earliest,
            SUM(started_at % 1000 <> 0 OR COALESCE(ended_at, 0) % 1000 <> 0) AS fractional
     FROM time_entries`,
  );
  assert.equal(stats.fractional, 0, 'время в базе — целые секунды');
  assert.equal(stats.employees, 4);
  assert.ok(stats.entries >= 20, `записей: ${stats.entries}`);
  assert.equal(stats.running, 1);
  assert.ok(stats.latest <= Date.now(), 'записи не должны заканчиваться в будущем');
  assert.ok(stats.earliest >= before - 7 * 24 * 60 * 60 * 1000, 'записи только за последнюю неделю');
});

test('сид: в непустую базу без --reset не пишет, с --reset заменяет данные без идущего таймера', async (t) => {
  const dbPath = tempDbPath(t);
  await seed(dbPath);
  const countEntries = () => readDb(dbPath, 'SELECT COUNT(*) AS count FROM time_entries')[0].count;
  const entriesBefore = countEntries();

  await assert.rejects(seed(dbPath), (error) => error.code === 1 && /--reset/.test(error.stderr));
  assert.equal(countEntries(), entriesBefore);

  await seed(dbPath, '--reset');
  const [after] = readDb(
    dbPath,
    'SELECT (SELECT COUNT(*) FROM employees) AS employees, SUM(ended_at IS NULL) AS running FROM time_entries',
  );
  assert.equal(after.employees, 4);
  assert.equal(after.running, 0);
});

test('сид: задачи сотрудника меняются день ото дня', async (t) => {
  const dbPath = tempDbPath(t);
  await seed(dbPath);
  const rows = readDb(
    dbPath,
    `SELECT employee_id, date(started_at / 1000, 'unixepoch', 'localtime') AS day, group_concat(description, ' + ') AS tasks
     FROM (SELECT * FROM time_entries ORDER BY started_at)
     WHERE date(started_at / 1000, 'unixepoch', 'localtime') < date('now', 'localtime')
     GROUP BY employee_id, day`,
  );
  const tasksByEmployee = Map.groupBy(rows, (row) => row.employee_id);
  for (const [employeeId, days] of tasksByEmployee) {
    const distinct = new Set(days.map((day) => day.tasks));
    assert.ok(distinct.size > 1, `у сотрудника ${employeeId} каждый день одни и те же задачи`);
  }
});
