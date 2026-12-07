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
let employeesRequest = 0;
let reportRequest = 0;
let reportQuery = null; // параметры показанного отчёта; null — отчёт ещё не показывали

async function api(method, path, body) {
  let response;
  try {
    response = await fetch(path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    // Текст ошибки fetch («Failed to fetch») зависит от браузера и не по-русски
    throw new Error('Нет связи с сервером. Проверьте подключение и повторите');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? `Ошибка сервера (${response.status})`);
  // Вместо API ответила чужая страница, например вход в сеть Wi-Fi
  if (data === null) throw new Error('Неожиданный ответ сервера. Обновите страницу');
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
  // Обновления от действия и от возврата на вкладку могут прийти не по порядку: рисуем только самый свежий ответ
  const request = ++employeesRequest;
  const data = await api('GET', '/api/employees');
  if (request !== employeesRequest) return;
  employees = data;
  employeesLoadedAt = performance.now();
  renderEmployees();
  renderEmployeeOptions();
}

const DESCRIPTION_INPUT = '.timer-form:not([hidden]) input';
// Блок задачи, а не «Стоп»: Enter и пробел на нём ничего не делают, поэтому лишнее нажатие задачу не остановит
const RUNNING_BLOCK = '.timer-running:not([hidden])';

function renderEmployees() {
  // Список перерисовывается целиком, поэтому набранные, но не отправленные описания и фокус переносятся в новые строки.
  // Фокус — только в элемент того же вида: если поле исчезло (таймер запустили на другом устройстве), то никуда
  const drafts = new Map();
  for (const input of ui.employees.querySelectorAll('input[name="description"]')) {
    drafts.set(input.closest('.employee').dataset.id, input.value);
  }
  const focused = document.activeElement;
  const focusedId = focused?.closest('.employee')?.dataset.id;
  const focusedSelector = focused?.closest('.timer-running') ? RUNNING_BLOCK : DESCRIPTION_INPUT;

  ui.employees.replaceChildren(...employees.map((employee) => renderEmployee(employee, drafts.get(String(employee.id)))));
  ui.noEmployees.hidden = employees.length > 0;
  if (focusedId) focusInRow(focusedId, focusedSelector);
  updateClocks();
}

function focusInRow(id, ...selectors) {
  ui.employees.querySelector(`.employee[data-id="${id}"]`)?.querySelector(selectors.join(', '))?.focus();
}

function renderEmployee(employee, draft = '') {
  const item = ui.employeeTemplate.content.firstElementChild.cloneNode(true);
  item.dataset.id = employee.id;
  item.querySelector('.employee-name').textContent = employee.name;
  const startForm = item.querySelector('.timer-form');
  const running = item.querySelector('.timer-running');

  if (employee.activeEntry) {
    startForm.hidden = true;
    running.hidden = false;
    running.querySelector('.task').textContent = employee.activeEntry.description;
    running.querySelector('.clock').dataset.elapsed = employee.activeEntry.elapsedMs;
    const stopButton = running.querySelector('.stop');
    // Сервер остановит только ту задачу, что на экране, а не запущенную после неё на другом устройстве
    const body = { entryId: employee.activeEntry.id };
    stopButton.addEventListener('click', () =>
      runAction(stopButton, () => api('POST', `/api/employees/${employee.id}/timer/stop`, body)),
    );
  } else {
    startForm.elements.description.value = draft;
    startForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const description = startForm.elements.description.value;
      runAction(startForm.querySelector('button'), async () => {
        await api('POST', `/api/employees/${employee.id}/timer/start`, { description });
        startForm.reset();
      });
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

/**
 * Кнопка заблокирована до конца обновления, чтобы двойной клик не отправил запрос дважды.
 * Состояние перечитывается всегда: при ошибке (например, таймер уже запущен в другой вкладке) тоже.
 */
async function runAction(button, action) {
  // Заблокированная кнопка теряет фокус. Возвращаем его только после действия с клавиатуры: на телефоне иначе
  // после «Стоп» фокус ушёл бы в поле и выскочила бы клавиатура
  const scope = button.closest('.employee') ?? button.form;
  const fromKeyboard = Boolean(scope?.contains(document.activeElement) && document.activeElement.matches(':focus-visible'));
  const rowId = button.closest('.employee')?.dataset.id;
  button.disabled = true;
  showMessage('');
  try {
    await action();
  } catch (error) {
    showMessage(error.message);
  }
  await refresh();
  button.disabled = false;
  // Если за время запроса пользователь перешёл в другое поле, фокус не отбираем
  if (!fromKeyboard || document.activeElement !== document.body) return;
  if (button.isConnected) button.focus();
  else if (rowId) focusInRow(rowId, DESCRIPTION_INPUT, RUNNING_BLOCK);
}

async function refresh() {
  try {
    await loadEmployees();
    if (reportQuery) await loadReport();
  } catch (error) {
    showMessage(error.message);
  }
}

ui.employeeForm.addEventListener('submit', (event) => {
  event.preventDefault();
  runAction(ui.employeeForm.querySelector('button'), async () => {
    await api('POST', '/api/employees', { name: ui.employeeForm.elements.name.value });
    ui.employeeForm.reset();
  });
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

function readReportForm() {
  const { from, to, employeeId } = ui.reportForm.elements;
  const period = localDaysToPeriod(from.value, to.value);
  if (!period) throw new Error('Выберите даты «с» и «по»');
  const params = new URLSearchParams(period);
  if (employeeId.value) params.set('employeeId', employeeId.value);
  return params.toString();
}

// Обновления после действий с таймером повторяют уже показанный отчёт и не подхватывают неприменённые правки формы.
// Ответы могут прийти не по порядку: показываем отчёт и ошибку только самого свежего запроса
async function loadReport() {
  const request = ++reportRequest;
  try {
    const report = await api('GET', `/api/report?${reportQuery}`);
    if (request === reportRequest) renderReport(report);
  } catch (error) {
    if (request === reportRequest) throw error;
  }
}

const formatTime = (ms) =>
  new Date(ms).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const formatDay = (ms) => new Date(ms).toLocaleDateString('ru-RU');

function renderReport(report) {
  const caption = h('p', { className: 'muted' }, `Период: ${formatDay(Date.parse(report.from))} — ${formatDay(Date.parse(report.to) - 1)}`);
  if (report.employees.length === 0) {
    ui.report.replaceChildren(caption, h('p', { className: 'empty' }, 'Сотрудников пока нет.'));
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
  ui.report.replaceChildren(caption, scrollable(summary), ...emptyNote, ...details);
}

const scrollable = (table) => h('div', { className: 'table-scroll' }, table);

function renderEntries(entries) {
  const anyClipped = entries.some((entry) => entry.clipped);
  return h(
    'div',
    {},
    scrollable(h(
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
    )),
    anyClipped ? h('p', { className: 'muted' }, '* запись выходит за границы периода, учтено только время внутри него') : null,
  );
}

ui.reportForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  showMessage('');
  try {
    reportQuery = readReportForm();
    await loadReport();
  } catch (error) {
    // Ответ на ещё идущий прежний запрос не должен вернуть очищенный отчёт
    reportRequest++;
    reportQuery = null;
    ui.report.replaceChildren();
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
    reportQuery = readReportForm();
    await loadEmployees();
    await loadReport();
  } catch (error) {
    showMessage(error.message);
  }
}

init();
