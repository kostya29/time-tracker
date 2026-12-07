import { HttpError } from './errors.js';
import { durationWithin } from './period.js';

const SQLITE_CONSTRAINT_UNIQUE = 2067;
const MAX_NAME_LENGTH = 100;
const MAX_DESCRIPTION_LENGTH = 500;
const ENTRY_COLUMNS = 'id, employee_id, description, started_at, ended_at';

/** Бизнес-логика учёта времени поверх SQLite. Текущее время передаётся параметром now, чтобы тесты им управляли. */
export function createTracker(db) {
  const sql = {
    insertEmployee: db.prepare('INSERT INTO employees (name, created_at) VALUES (?, ?) RETURNING id, name'),
    findEmployee: db.prepare('SELECT id, name FROM employees WHERE id = ?'),
    allEmployees: db.prepare('SELECT id, name FROM employees ORDER BY id'),
    countEmployees: db.prepare('SELECT COUNT(*) AS count FROM employees'),
    countEntries: db.prepare('SELECT COUNT(*) AS count FROM time_entries'),
    runningEntries: db.prepare(`SELECT ${ENTRY_COLUMNS} FROM time_entries WHERE ended_at IS NULL`),
    insertEntry: db.prepare(
      `INSERT INTO time_entries (employee_id, description, started_at) VALUES (?, ?, ?) RETURNING ${ENTRY_COLUMNS}`,
    ),
    // MAX защищает CHECK (ended_at >= started_at), если системные часы откатились назад
    stopEntry: db.prepare(
      `UPDATE time_entries SET ended_at = MAX(?, started_at)
       WHERE employee_id = ? AND ended_at IS NULL RETURNING ${ENTRY_COLUMNS}`,
    ),
    // Запись пересекает полуинтервал [from, to); идущий таймер длится до now
    entriesInPeriod: db.prepare(
      `SELECT ${ENTRY_COLUMNS} FROM time_entries
       WHERE started_at < :to AND COALESCE(ended_at, :now) > :from
         AND (:employeeId IS NULL OR employee_id = :employeeId)
       ORDER BY started_at, id`,
    ),
  };

  function requireEmployee(id) {
    const employee = sql.findEmployee.get(id);
    if (!employee) throw new HttpError(404, 'Сотрудник не найден');
    return { ...employee };
  }

  return {
    countEmployees() {
      return sql.countEmployees.get().count;
    },

    countEntries() {
      return sql.countEntries.get().count;
    },

    addEmployee(name, now) {
      const cleanName = cleanText(name, MAX_NAME_LENGTH, 'Введите имя сотрудника', 'Имя не длиннее 100 символов');
      return { ...sql.insertEmployee.get(cleanName, now), activeEntry: null };
    },

    listEmployees(now) {
      const running = new Map(sql.runningEntries.all().map((row) => [row.employee_id, toEntry(row)]));
      return sql.allEmployees.all().map(({ id, name }) => {
        const entry = running.get(id);
        const activeEntry = entry
          ? { id: entry.id, description: entry.description, startedAt: entry.startedAt, elapsedMs: now - entry.startedAt }
          : null;
        return { id, name, activeEntry };
      });
    },

    startTimer(employeeId, description, now) {
      requireEmployee(employeeId);
      const cleanDescription = cleanText(
        description,
        MAX_DESCRIPTION_LENGTH,
        'Опишите задачу',
        'Описание задачи не длиннее 500 символов',
      );
      try {
        return toEntry(sql.insertEntry.get(employeeId, cleanDescription, now));
      } catch (error) {
        if (error.errcode === SQLITE_CONSTRAINT_UNIQUE) {
          throw new HttpError(409, 'Таймер уже запущен: сначала остановите текущую задачу');
        }
        throw error;
      }
    },

    stopTimer(employeeId, now) {
      const row = sql.stopEntry.get(now, employeeId);
      if (!row) {
        requireEmployee(employeeId);
        throw new HttpError(409, 'Таймер не запущен');
      }
      const entry = toEntry(row);
      return { ...entry, durationMs: entry.endedAt - entry.startedAt };
    },

    getReport(period, employeeId, now) {
      const employees = employeeId === null ? sql.allEmployees.all() : [requireEmployee(employeeId)];
      const byEmployee = new Map(employees.map(({ id, name }) => [id, { id, name, totalMs: 0, entries: [] }]));
      const rows = sql.entriesInPeriod.all({ from: period.from, to: period.to, now, employeeId });

      for (const row of rows) {
        const entry = toEntry(row);
        const durationMs = durationWithin(entry, period, now);
        const report = byEmployee.get(entry.employeeId);
        report.totalMs += durationMs;
        report.entries.push({
          id: entry.id,
          description: entry.description,
          startedAt: entry.startedAt,
          endedAt: entry.endedAt,
          durationMs,
          running: entry.endedAt === null,
          clipped: entry.startedAt < period.from || (entry.endedAt ?? now) > period.to,
        });
      }

      const reports = [...byEmployee.values()];
      return {
        from: new Date(period.from).toISOString(),
        to: new Date(period.to).toISOString(),
        totalMs: reports.reduce((sum, report) => sum + report.totalMs, 0),
        employees: reports,
      };
    },
  };
}

// Управляющие символы, невидимые пробелы и символы смены направления текста: trim() их не убирает
const INVISIBLE_CHARACTERS = /[\p{Cc}\u200B\u202A-\u202E\u2066-\u2069\uFEFF]/gu;

function cleanText(value, maxLength, emptyMessage, tooLongMessage) {
  const text = typeof value === 'string' ? value.replace(INVISIBLE_CHARACTERS, '').trim() : '';
  if (!/[\p{L}\p{N}]/u.test(text)) throw new HttpError(400, emptyMessage);
  if (text.length > maxLength) throw new HttpError(400, tooLongMessage);
  return text;
}

function toEntry(row) {
  return {
    id: row.id,
    employeeId: row.employee_id,
    description: row.description,
    startedAt: row.started_at,
    endedAt: row.ended_at,
  };
}
