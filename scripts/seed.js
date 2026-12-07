// Заполняет базу вымышленными сотрудниками и записями за последнюю неделю.
// npm run seed            — только в пустую базу; добавляет и один идущий таймер
// npm run seed -- --reset — стирает всё и заполняет заново, без идущего таймера (ночной сброс демо)
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../src/db.js';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

const EMPLOYEES = ['Анна Смирнова', 'Игорь Ветров', 'Ольга Кузнецова', 'Павел Орлов'];
const TASKS = [
  'Код-ревью задачи #142',
  'Созвон с заказчиком',
  'Исправление ошибки в форме оплаты',
  'Планирование спринта',
  'Документация API',
  'Тестирование релиза 1.4',
  'Макет страницы отчётов',
  'Разбор входящих заявок',
];

const dbPath = process.env.DB_PATH || fileURLToPath(new URL('../data/timetracker.db', import.meta.url));
const reset = process.argv.includes('--reset');
const db = openDatabase(dbPath);

const { count } = db.prepare('SELECT COUNT(*) AS count FROM employees').get();
if (count > 0 && !reset) {
  console.error('В базе уже есть данные. Чтобы заменить их демо-набором, запустите: npm run seed -- --reset');
  process.exit(1);
}

// Как и сервер, сид хранит время с точностью до секунды
const now = Math.floor(Date.now() / 1000) * 1000;
const insertEmployee = db.prepare('INSERT INTO employees (name, created_at) VALUES (?, ?) RETURNING id');
const insertEntry = db.prepare(
  'INSERT INTO time_entries (employee_id, description, started_at, ended_at) VALUES (?, ?, ?, ?)',
);

db.exec('BEGIN');
try {
  if (reset) db.exec('DELETE FROM time_entries; DELETE FROM employees;');
  const ids = EMPLOYEES.map((name) => insertEmployee.get(name, now - 7 * 24 * HOUR).id);

  // Прошлые будние дни: у каждого сотрудника две задачи, утром и после обеда; набор задач сдвигается день ото дня
  for (let daysAgo = 6; daysAgo >= 1; daysAgo--) {
    const day = new Date(now);
    day.setDate(day.getDate() - daysAgo);
    if (day.getDay() === 0 || day.getDay() === 6) continue;
    ids.forEach((id, index) => {
      const task = (taskNumber) => TASKS[(daysAgo * 3 + index * 2 + taskNumber) % TASKS.length];
      const morning = new Date(day).setHours(9 + (index % 2), 0, 0, 0);
      const afternoon = new Date(day).setHours(14, 15 * index, 0, 0);
      insertEntry.run(id, task(0), morning, morning + (2 + (index % 3)) * HOUR);
      insertEntry.run(id, task(1), afternoon, afternoon + (90 + 20 * index) * MINUTE);
    });
  }

  // Сегодня — уже закончившиеся записи, чтобы отчёт за сегодня не был пустым
  insertEntry.run(ids[0], 'Разбор входящих заявок', now - 3 * HOUR, now - 2 * HOUR);
  insertEntry.run(ids[2], 'Созвон с заказчиком', now - 2 * HOUR, now - 75 * MINUTE);
  if (!reset) insertEntry.run(ids[1], 'Код-ревью задачи #157', now - 25 * MINUTE, null);

  db.exec('COMMIT');
} catch (error) {
  db.exec('ROLLBACK');
  throw error;
}

const entries = db.prepare('SELECT COUNT(*) AS count FROM time_entries').get().count;
console.log(`Готово. Сотрудников: ${EMPLOYEES.length}, записей: ${entries}. База: ${dbPath}`);
db.close();
