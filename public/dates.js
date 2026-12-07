// Работа с датами в браузере. Модуль без зависимостей от DOM, поэтому его же проверяют тесты в Node.

/**
 * Переводит выбранные локальные дни «с» и «по» (значения <input type="date">) в полуинтервал моментов
 * [полночь первого дня, полночь после последнего дня). Сутки считаются по календарю, а не прибавлением 24 часов:
 * в день перехода на летнее или зимнее время они длятся 23 или 25 часов.
 */
export function localDaysToPeriod(fromValue, toValue) {
  const first = parseLocalDay(fromValue);
  const last = parseLocalDay(toValue);
  if (!first || !last) return null;
  // Конец строится из компонентов даты, а не сдвигом уже созданной: если полночи нет (летнее время начинается
  // в 00:00), new Date даёт 01:00, и сдвиг на день перенёс бы этот час в следующие сутки
  const from = new Date(first.year, first.month - 1, first.day);
  const to = new Date(last.year, last.month - 1, last.day + 1);
  return { from: from.toISOString(), to: to.toISOString() };
}

export function toDateInputValue(date) {
  const pad = (number) => String(number).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function formatDuration(ms) {
  const totalSeconds = Math.floor(Math.max(0, ms) / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds].map((part) => String(part).padStart(2, '0')).join(':');
}

function parseLocalDay(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? '');
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  const isRealDate = date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return isRealDate ? { year, month, day } : null;
}
