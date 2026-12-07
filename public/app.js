import { formatDuration, localDaysToPeriod, toDateInputValue } from './dates.js';

const $ = (selector) => document.querySelector(selector);
const ui = {
  banner: $('#demo-banner'),
  message: $('#message'),
  employeeForm: $('#employee-form'),
  employees: $('#employees'),
  noEmployees: $('#no-employees'),
  employeeTemplate: $('#employee-template'),
  reportForm: $('#report-form'),
  report: $('#report'),
};

let employees = [];
let employeesLoadedAt = 0;
let reportShown = false;

async function api(method, path, body) {
  const response = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? `Ошибка сервера (${response.status})`);
  return data;
}

function showMessage(text) {
  ui.message.textContent = text;
  ui.message.hidden = !text;
}

/** Создаёт элемент; строки становятся текстовыми узлами, поэтому ввод пользователя никогда не разбирается как HTML. */
function h(tag, attributes = {}, ...children) {
  const element = document.createElement(tag);
  Object.assign(element, attributes);
  element.append(...children.filter((child) => child !== null));
  return element;
}

// --- Сотрудники и таймеры ---

async function loadEmployees() {
  employees = await api('GET', '/api/employees');
  employeesLoadedAt = performance.now();
  renderEmployees();
  renderEmployeeOptions();
}

function renderEmployees() {
  ui.employees.replaceChildren(...employees.map(renderEmployee));
  ui.noEmployees.hidden = employees.length > 0;
  updateClocks();
}

function renderEmployee(employee) {
  const item = ui.employeeTemplate.content.firstElementChild.cloneNode(true);
  item.querySelector('.employee-name').textContent = employee.name;
  const startForm = item.querySelector('.timer-form');
  const running = item.querySelector('.timer-running');

  if (employee.activeEntry) {
    startForm.hidden = true;
    running.hidden = false;
    running.querySelector('.task').textContent = employee.activeEntry.description;
    running.querySelector('.clock').dataset.elapsed = employee.activeEntry.elapsedMs;
    running.querySelector('.stop').addEventListener('click', () =>
      changeTimer(() => api('POST', `/api/employees/${employee.id}/timer/stop`)),
    );
  } else {
    startForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const description = startForm.elements.description.value;
      changeTimer(() => api('POST', `/api/employees/${employee.id}/timer/start`, { description }));
    });
  }
  return item;
}

// Счётчик опирается на elapsedMs от сервера, поэтому неверные часы на компьютере пользователя ему не мешают
function updateClocks() {
  const sinceLoad = performance.now() - employeesLoadedAt;
  for (const clock of document.querySelectorAll('.clock[data-elapsed]')) {
    clock.textContent = formatDuration(Number(clock.dataset.elapsed) + sinceLoad);
  }
}

/** После действия с таймером состояние перечитывается всегда: при ошибке (например, таймер запущен в другой вкладке) тоже. */
async function changeTimer(action) {
  showMessage('');
  try {
    await action();
  } catch (error) {
    showMessage(error.message);
  }
  await refresh();
}

async function refresh() {
  try {
    await loadEmployees();
    if (reportShown) await loadReport();
  } catch (error) {
    showMessage(error.message);
  }
}

ui.employeeForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  showMessage('');
  try {
    await api('POST', '/api/employees', { name: ui.employeeForm.elements.name.value });
    ui.employeeForm.reset();
  } catch (error) {
    showMessage(error.message);
  }
  await refresh();
});

// --- Отчёт ---

function renderEmployeeOptions() {
  const select = ui.reportForm.elements.employeeId;
  const selected = select.value;
  select.replaceChildren(
    h('option', { value: '', textContent: 'Все сотрудники' }),
    ...employees.map((employee) => h('option', { value: String(employee.id), textContent: employee.name })),
  );
  select.value = employees.some((employee) => String(employee.id) === selected) ? selected : '';
}

async function loadReport() {
  const { from, to, employeeId } = ui.reportForm.elements;
  const period = localDaysToPeriod(from.value, to.value);
  if (!period) throw new Error('Выберите даты «с» и «по»');
  const params = new URLSearchParams(period);
  if (employeeId.value) params.set('employeeId', employeeId.value);
  renderReport(await api('GET', `/api/report?${params}`));
  reportShown = true;
}

const formatTime = (ms) =>
  new Date(ms).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

function renderReport(report) {
  if (report.employees.length === 0) {
    ui.report.replaceChildren(h('p', { className: 'empty' }, 'Сотрудников пока нет.'));
    return;
  }
  const hasEntries = report.employees.some((employee) => employee.entries.length > 0);
  const summary = h(
    'table',
    { className: 'summary' },
    h('thead', {}, h('tr', {}, h('th', {}, 'Сотрудник'), h('th', {}, 'Записей'), h('th', {}, 'Время'))),
    h(
      'tbody',
      {},
      ...report.employees.map((employee) =>
        h(
          'tr',
          {},
          h('td', {}, employee.name),
          h('td', {}, String(employee.entries.length)),
          h('td', {}, formatDuration(employee.totalMs)),
        ),
      ),
    ),
    h('tfoot', {}, h('tr', {}, h('th', {}, 'Итого'), h('th', {}), h('th', {}, formatDuration(report.totalMs)))),
  );

  const details = report.employees
    .filter((employee) => employee.entries.length > 0)
    .map((employee) => h('div', { className: 'employee-report' }, h('h3', {}, employee.name), renderEntries(employee.entries)));

  const emptyNote = hasEntries ? [] : [h('p', { className: 'empty' }, 'Нет записей за выбранный период.')];
  ui.report.replaceChildren(summary, ...emptyNote, ...details);
}

function renderEntries(entries) {
  const anyClipped = entries.some((entry) => entry.clipped);
  return h(
    'div',
    {},
    h(
      'table',
      {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Задача'), h('th', {}, 'Начало'), h('th', {}, 'Конец'), h('th', {}, 'Время'))),
      h(
        'tbody',
        {},
        ...entries.map((entry) =>
          h(
            'tr',
            {},
            h('td', {}, entry.description),
            h('td', {}, formatTime(entry.startedAt)),
            h('td', {}, entry.running ? h('span', { className: 'running-label' }, 'идёт') : formatTime(entry.endedAt)),
            h('td', {}, formatDuration(entry.durationMs) + (entry.clipped ? ' *' : '')),
          ),
        ),
      ),
    ),
    anyClipped ? h('p', { className: 'muted' }, '* запись выходит за границы периода, учтено только время внутри него') : null,
  );
}

ui.reportForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  showMessage('');
  try {
    await loadReport();
  } catch (error) {
    showMessage(error.message);
  }
});

// --- Старт страницы ---

async function init() {
  const today = new Date();
  const weekAgo = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6);
  ui.reportForm.elements.from.value = toDateInputValue(weekAgo);
  ui.reportForm.elements.to.value = toDateInputValue(today);
  setInterval(updateClocks, 1000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refresh();
  });

  try {
    const config = await api('GET', '/api/config');
    ui.banner.hidden = !config.demo;
    await loadEmployees();
    await loadReport();
  } catch (error) {
    showMessage(error.message);
  }
}

init();
