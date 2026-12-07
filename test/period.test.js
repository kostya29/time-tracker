import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseInstant, parsePeriod, durationWithin } from '../src/period.js';

const HOUR = 60 * 60 * 1000;

test('период: строгий ISO 8601 с часовым поясом разбирается в миллисекунды', () => {
  assert.equal(parseInstant('2026-12-07T00:00:00Z'), Date.UTC(2026, 11, 7));
  assert.equal(parseInstant('2026-12-07T03:00:00+03:00'), Date.UTC(2026, 11, 7));
  assert.equal(parseInstant('2026-12-07T00:00:00.000Z'), Date.UTC(2026, 11, 7));
});

test('период: несуществующие даты и строки без часового пояса отклоняются', () => {
  for (const value of ['2026-02-30T00:00:00Z', '7', '2026-12-07', '2026-12-07T00:00', 'Dec 7 2026', '2026-12-07T24:00:00Z', '', undefined, ['2026-12-07T00:00:00Z']]) {
    assert.equal(parseInstant(value), null, `ожидался отказ для ${JSON.stringify(value)}`);
  }
});

test('период: начало должно быть раньше конца, длина не больше 366 дней', () => {
  const from = '2026-12-07T00:00:00Z';
  assert.deepEqual(parsePeriod(from, '2026-12-08T00:00:00Z'), { from: Date.UTC(2026, 11, 7), to: Date.UTC(2026, 11, 8) });
  assert.throws(() => parsePeriod(from, from), { status: 400 });
  assert.throws(() => parsePeriod('2026-12-08T00:00:00Z', from), { status: 400 });
  assert.throws(() => parsePeriod('2025-01-01T00:00:00Z', '2026-12-31T00:00:00Z'), { status: 400 });
  assert.throws(() => parsePeriod(undefined, from), { status: 400 });
});

test('период: доли секунды отбрасываются — отчёт считается в целых секундах', () => {
  assert.deepEqual(parsePeriod('2026-12-07T09:00:00.500Z', '2026-12-07T10:00:00.700Z'), {
    from: Date.UTC(2026, 11, 7, 9),
    to: Date.UTC(2026, 11, 7, 10),
  });
  assert.throws(() => parsePeriod('2026-12-07T09:00:00.200Z', '2026-12-07T09:00:00.700Z'), { status: 400 });
});

test('длительность: запись внутри периода учитывается целиком', () => {
  const period = { from: 0, to: 10 * HOUR };
  assert.equal(durationWithin({ startedAt: 1 * HOUR, endedAt: 3 * HOUR }, period, 20 * HOUR), 2 * HOUR);
});

test('длительность: запись на границе обрезается по периоду', () => {
  const period = { from: 10 * HOUR, to: 20 * HOUR };
  assert.equal(durationWithin({ startedAt: 8 * HOUR, endedAt: 12 * HOUR }, period, 30 * HOUR), 2 * HOUR);
  assert.equal(durationWithin({ startedAt: 19 * HOUR, endedAt: 25 * HOUR }, period, 30 * HOUR), 1 * HOUR);
  assert.equal(durationWithin({ startedAt: 5 * HOUR, endedAt: 25 * HOUR }, period, 30 * HOUR), 10 * HOUR);
});

test('длительность: идущий таймер считается до текущего момента', () => {
  const period = { from: 0, to: 10 * HOUR };
  assert.equal(durationWithin({ startedAt: 2 * HOUR, endedAt: null }, period, 5 * HOUR), 3 * HOUR);
  assert.equal(durationWithin({ startedAt: 2 * HOUR, endedAt: null }, period, 15 * HOUR), 8 * HOUR);
});

test('длительность: никогда не отрицательная (идущий таймер и период в будущем)', () => {
  const period = { from: 300, to: 400 };
  assert.equal(durationWithin({ startedAt: 100, endedAt: null }, period, 200), 0);
  assert.equal(durationWithin({ startedAt: 100, endedAt: 150 }, period, 200), 0);
});
