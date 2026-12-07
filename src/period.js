import { HttpError } from './errors.js';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const MAX_PERIOD_DAYS = 366;

const ISO_INSTANT =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(?:Z|[+-](\d{2}):(\d{2}))$/;

/**
 * Разбирает момент времени в формате ISO 8601 с обязательным часовым поясом.
 * Date.parse сам по себе слишком мягкий: «2026-02-30» превращает во 2 марта, а дату без пояса читает по поясу сервера.
 */
export function parseInstant(value) {
  if (typeof value !== 'string') return null;
  const match = ISO_INSTANT.exec(value);
  if (!match) return null;
  const [, year, month, day, hour, minute, second = '0', offsetHour = '0', offsetMinute = '0'] = match;
  const calendarDate = new Date(Date.UTC(+year, +month - 1, +day));
  const isRealDate =
    calendarDate.getUTCFullYear() === +year && calendarDate.getUTCMonth() === +month - 1 && calendarDate.getUTCDate() === +day;
  if (!isRealDate || +hour > 23 || +minute > 59 || +second > 59 || +offsetHour > 23 || +offsetMinute > 59) return null;
  return Date.parse(value);
}

/** Период отчёта — полуинтервал [from, to) в миллисекундах UTC. */
export function parsePeriod(fromValue, toValue) {
  const from = parseInstant(fromValue);
  const to = parseInstant(toValue);
  if (from === null || to === null) {
    throw new HttpError(400, 'Укажите период: from и to в формате ISO 8601 с часовым поясом, например 2026-12-01T00:00:00Z');
  }
  if (from >= to) throw new HttpError(400, 'Начало периода должно быть раньше конца');
  // Лишний час — на переход на зимнее время внутри периода
  if (to - from > MAX_PERIOD_DAYS * DAY_MS + HOUR_MS) {
    throw new HttpError(400, `Период не может быть длиннее ${MAX_PERIOD_DAYS} дней`);
  }
  return { from, to };
}

/** Сколько времени записи приходится на период; идущий таймер (endedAt = null) считается до now. */
export function durationWithin(entry, period, now) {
  const start = Math.max(entry.startedAt, period.from);
  const end = Math.min(entry.endedAt ?? now, period.to);
  return Math.max(0, end - start);
}
