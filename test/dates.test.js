import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localDaysToPeriod, toDateInputValue, formatDuration } from '../public/dates.js';

// Пояс с переходом на летнее время: в нём видно, что сутки не всегда длятся 24 часа
process.env.TZ = 'Europe/Berlin';

const HOUR = 60 * 60 * 1000;

test('даты: локальные дни «с» и «по» превращаются в полуинтервал [полночь первого дня, полночь после последнего)', () => {
  assert.deepEqual(localDaysToPeriod('2026-12-01', '2026-12-07'), {
    from: '2026-11-30T23:00:00.000Z',
    to: '2026-12-07T23:00:00.000Z',
  });
});

test('даты: день перехода на летнее время длится 23 часа, на зимнее — 25', () => {
  const spring = localDaysToPeriod('2026-03-29', '2026-03-29');
  assert.equal(Date.parse(spring.to) - Date.parse(spring.from), 23 * HOUR);
  const autumn = localDaysToPeriod('2026-10-25', '2026-10-25');
  assert.equal(Date.parse(autumn.to) - Date.parse(autumn.from), 25 * HOUR);
});

test('даты: в поясе, где летнее время начинается в полночь, соседние дни стыкуются без перекрытия', (t) => {
  process.env.TZ = 'Asia/Beirut';
  t.after(() => {
    process.env.TZ = 'Europe/Berlin';
  });
  const transitionDay = localDaysToPeriod('2026-03-29', '2026-03-29');
  const nextDay = localDaysToPeriod('2026-03-30', '2026-03-30');
  assert.equal(Date.parse(transitionDay.to) - Date.parse(transitionDay.from), 23 * HOUR);
  assert.equal(transitionDay.to, nextDay.from);
});

test('даты: некорректный ввод даёт null', () => {
  assert.equal(localDaysToPeriod('', '2026-12-07'), null);
  assert.equal(localDaysToPeriod('2026-02-30', '2026-03-01'), null);
});

test('даты: значение для <input type="date"> берётся по локальному календарю', () => {
  assert.equal(toDateInputValue(new Date(2026, 0, 5, 0, 30)), '2026-01-05');
});

test('даты: длительность выводится как ЧЧ:ММ:СС, часы могут быть больше 24', () => {
  assert.equal(formatDuration(0), '00:00:00');
  assert.equal(formatDuration(59_999), '00:00:59');
  assert.equal(formatDuration(41 * HOUR + 5 * 60_000), '41:05:00');
});
