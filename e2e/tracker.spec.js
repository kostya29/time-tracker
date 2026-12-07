import { addEmployee, employeeRow, expect, startTimer, test } from './fixtures.js';

test('сотрудник, таймер с описанием задачи и запись в отчёте', async ({ page, app }) => {
  await page.goto(app.url);
  await expect(page.getByText('Сотрудников пока нет — добавьте первого.')).toBeVisible();

  await addEmployee(page, 'Анна Смирнова');
  await startTimer(page, 'Анна Смирнова', 'Макет формы');
  const row = employeeRow(page, 'Анна Смирнова');
  await expect(row.locator('.clock')).toHaveText(/^00:00:0[1-9]$/);

  await row.getByRole('button', { name: 'Стоп' }).click();
  await expect(row.getByLabel('Описание задачи')).toBeVisible();
  await expect(row.getByLabel('Описание задачи')).toHaveValue('');

  const report = page.locator('#report');
  await expect(report.locator('.employee-report')).toContainText('Макет формы');
  await expect(report.locator('.summary tfoot')).not.toContainText('00:00:00');
});

test('повторный запуск таймера из второй вкладки отклоняется с понятным сообщением', async ({ page, context, app }) => {
  await page.goto(app.url);
  await addEmployee(page, 'Игорь Ветров');
  const staleTab = await context.newPage();
  await staleTab.goto(app.url);
  await expect(employeeRow(staleTab, 'Игорь Ветров').getByRole('button', { name: 'Старт' })).toBeVisible();

  await startTimer(page, 'Игорь Ветров', 'Первая задача');

  const staleRow = employeeRow(staleTab, 'Игорь Ветров');
  await staleRow.getByLabel('Описание задачи').fill('Вторая задача');
  await staleRow.getByRole('button', { name: 'Старт' }).click();
  await expect(staleTab.getByRole('alert')).toHaveText(/Таймер уже запущен/);
  await expect(staleRow.locator('.task')).toHaveText('Первая задача');
});

test('пустой отчёт: период без записей показывает нули и сообщение', async ({ page, app }) => {
  await page.goto(app.url);
  await addEmployee(page, 'Ольга Кузнецова');
  await page.getByLabel('С', { exact: true }).fill('2026-11-01');
  await page.getByLabel('По', { exact: true }).fill('2026-11-07');
  await page.getByRole('button', { name: 'Показать' }).click();

  const report = page.locator('#report');
  await expect(report).toContainText('Период: 01.11.2026 — 07.11.2026');
  await expect(report).toContainText('Нет записей за выбранный период.');
  await expect(report.locator('.summary tbody tr')).toHaveText(['Ольга Кузнецова000:00:00']);
  await expect(report.locator('.summary tfoot')).toContainText('00:00:00');
});

test('набранное описание задачи не стирается, когда другой сотрудник останавливает таймер', async ({ page, app }) => {
  await page.goto(app.url);
  await addEmployee(page, 'Анна Смирнова');
  await addEmployee(page, 'Павел Орлов');
  await startTimer(page, 'Павел Орлов', 'Тесты');

  const draft = employeeRow(page, 'Анна Смирнова').getByLabel('Описание задачи');
  await draft.fill('Черновик, ещё не отправлен');
  await employeeRow(page, 'Павел Орлов').getByRole('button', { name: 'Стоп' }).click();

  await expect(employeeRow(page, 'Павел Орлов').getByRole('button', { name: 'Старт' })).toBeVisible();
  await expect(draft).toHaveValue('Черновик, ещё не отправлен');
});

test('двойной клик по «Добавить» создаёт одного сотрудника', async ({ page, app, request }) => {
  await page.goto(app.url);
  await page.getByLabel('Имя сотрудника').fill('Мария Тестова');
  await page.getByRole('button', { name: 'Добавить' }).dblclick();

  await expect(employeeRow(page, 'Мария Тестова')).toHaveCount(1);
  const employees = await (await request.get(`${app.url}/api/employees`)).json();
  expect(employees).toHaveLength(1);
});

test('сохранение после перезапуска: идущий таймер продолжает идти', async ({ page, app }) => {
  await page.goto(app.url);
  await addEmployee(page, 'Анна Смирнова');
  await startTimer(page, 'Анна Смирнова', 'Отчёт за неделю');

  await app.restart();
  await page.goto(app.url);

  const row = employeeRow(page, 'Анна Смирнова');
  await expect(row.locator('.task')).toHaveText('Отчёт за неделю');
  await expect(row.getByRole('button', { name: 'Стоп' })).toBeVisible();
});

test('имя с HTML-разметкой выводится как текст и не выполняется', async ({ page, app }) => {
  const dialogs = [];
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.message());
    dialog.dismiss();
  });
  await page.goto(app.url);
  await addEmployee(page, '<img src=x onerror=alert(1)>');
  await page.waitForLoadState('networkidle');
  await expect(page.locator('.employees img')).toHaveCount(0);
  expect(dialogs).toEqual([]);
});

test('страница не прокручивается вбок', async ({ page, app }) => {
  await page.goto(app.url);
  await addEmployee(page, 'Александра Ланская-Длиннофамильная');
  await startTimer(page, 'Александра Ланская-Длиннофамильная', 'Исправление ошибки в форме оплаты');
  await employeeRow(page, 'Александра Ланская-Длиннофамильная').getByRole('button', { name: 'Стоп' }).click();
  await expect(page.locator('#report .employee-report')).toBeVisible();

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('«Стоп» в устаревшей вкладке не останавливает задачу, запущенную после него', async ({ page, context, app }) => {
  await page.goto(app.url);
  await addEmployee(page, 'Игорь Ветров');
  await startTimer(page, 'Игорь Ветров', 'Первая задача');
  const staleTab = await context.newPage();
  await staleTab.goto(app.url);
  const staleRow = employeeRow(staleTab, 'Игорь Ветров');
  await expect(staleRow.locator('.task')).toHaveText('Первая задача');

  await employeeRow(page, 'Игорь Ветров').getByRole('button', { name: 'Стоп' }).click();
  await startTimer(page, 'Игорь Ветров', 'Вторая задача');

  await staleRow.getByRole('button', { name: 'Стоп' }).click();
  await expect(staleTab.getByRole('alert')).toHaveText(/уже остановлена/);
  await expect(staleRow.locator('.task')).toHaveText('Вторая задача');
});

test('длинные имя и описание без пробелов переносятся и не раздвигают страницу', async ({ page, app }) => {
  const name = 'Ж'.repeat(100);
  const description = 'https://tracker.example.com/' + 'Ж'.repeat(472);
  await page.goto(app.url);
  await addEmployee(page, name);
  await startTimer(page, name, description);

  const stop = employeeRow(page, name).getByRole('button', { name: 'Стоп' });
  const viewport = page.viewportSize();
  const box = await stop.boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
  await stop.click();
  await expect(page.locator('#report .employee-report')).toContainText(description);

  // Не window.innerWidth: на эмуляции телефона он растёт вместе с содержимым и переполнения не покажет
  const widths = await page.evaluate(() => ({
    page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    select: document.querySelector('select[name="employeeId"]').getBoundingClientRect().right - document.documentElement.clientWidth,
  }));
  expect(widths.page).toBeLessThanOrEqual(0);
  expect(widths.select).toBeLessThanOrEqual(0);
});

test('отчёт: старый ответ, пришедший позже нового, не заменяет показанный отчёт', async ({ page, app }) => {
  await page.goto(app.url);
  await addEmployee(page, 'Анна Смирнова');
  await addEmployee(page, 'Павел Орлов');
  await expect(page.locator('#report .summary tbody tr')).toHaveCount(2);

  let releaseFirst;
  const firstHeld = new Promise((resolve) => {
    releaseFirst = resolve;
  });
  let reportRequests = 0;
  await page.route('**/api/report?*', async (route) => {
    if (++reportRequests === 1) await firstHeld;
    await route.continue();
  });

  const employee = page.getByRole('combobox');
  await employee.selectOption({ label: 'Анна Смирнова' });
  await page.getByRole('button', { name: 'Показать' }).click();
  await employee.selectOption({ label: 'Павел Орлов' });
  await page.getByRole('button', { name: 'Показать' }).click();
  const summaryNames = page.locator('#report .summary tbody td:first-child');
  await expect(summaryNames).toHaveText(['Павел Орлов']);

  const lateResponse = page.waitForEvent('requestfinished', (request) => request.url().includes('/api/report'));
  releaseFirst();
  await lateResponse;
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)));
  await expect(summaryNames).toHaveText(['Павел Орлов']);
});

test('отчёт: ошибка старого запроса, пришедшая позже нового ответа, не показывается', async ({ page, app }) => {
  await page.goto(app.url);
  await addEmployee(page, 'Анна Смирнова');
  await expect(page.locator('#report .summary')).toBeVisible();

  let failFirst;
  const firstHeld = new Promise((resolve) => {
    failFirst = resolve;
  });
  let reportRequests = 0;
  await page.route('**/api/report?*', async (route) => {
    if (++reportRequests === 1) {
      await firstHeld;
      await route.abort();
    } else {
      await route.continue();
    }
  });

  const freshResponse = page.waitForResponse((response) => response.url().includes('/api/report'));
  await page.getByRole('button', { name: 'Показать' }).click();
  await page.getByRole('button', { name: 'Показать' }).click();
  await freshResponse;
  const lateFailure = page.waitForEvent('requestfailed', (request) => request.url().includes('/api/report'));
  failFirst();
  await lateFailure;
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)));
  await expect(page.getByRole('alert')).toBeHidden();
  await expect(page.locator('#report .summary')).toBeVisible();
});

test('без связи с сервером сообщение понятное, а не «Failed to fetch»', async ({ page, app }) => {
  await page.route('**/api/**', (route) => route.abort());
  await page.goto(app.url);
  await expect(page.getByRole('alert')).toHaveText('Нет связи с сервером. Проверьте подключение и повторите');

  await page.unroute('**/api/**');
  await addEmployee(page, 'Анна Смирнова');
  await page.route('**/api/**', (route) => route.abort());
  await page.getByRole('button', { name: 'Показать' }).click();
  await expect(page.getByRole('alert')).toHaveText('Нет связи с сервером. Проверьте подключение и повторите');

  // Вместо API ответила чужая страница (вход в Wi-Fi, «технические работы»)
  await page.unroute('**/api/**');
  await page.route('**/api/employees', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<html>Вход в сеть</html>' }),
  );
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByRole('alert')).toHaveText('Неожиданный ответ сервера. Обновите страницу');
});

test('клавиатура: после «Старт» фокус на задаче, Tab ведёт на «Стоп», после «Стоп» — снова в описании', async ({ page, app }) => {
  await page.goto(app.url);
  await addEmployee(page, 'Анна Смирнова');
  const row = employeeRow(page, 'Анна Смирнова');

  await row.getByLabel('Описание задачи').fill('Макет');
  await row.getByLabel('Описание задачи').press('Enter');
  await expect(row.locator('.timer-running')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(row.getByRole('button', { name: 'Стоп' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(row.getByLabel('Описание задачи')).toBeFocused();

  await row.getByLabel('Описание задачи').fill('Ревью');
  await page.keyboard.press('Tab');
  await expect(row.getByRole('button', { name: 'Старт' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(row.locator('.timer-running')).toBeFocused();

  await page.getByLabel('Имя сотрудника').fill('Павел Орлов');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Добавить' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(employeeRow(page, 'Павел Орлов')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Добавить' })).toBeFocused();
});

/** Собирает запросы остановки таймера, чтобы убедиться, что лишнее нажатие ничего не остановило. */
function watchStopRequests(page) {
  const stops = [];
  page.on('request', (request) => {
    if (request.url().includes('/timer/stop')) stops.push(request.url());
  });
  return stops;
}

const settle = (page) => page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 300)));

test('двойной Enter в описании запускает таймер и не останавливает его', async ({ page, app }) => {
  await page.goto(app.url);
  await addEmployee(page, 'Анна Смирнова');
  const row = employeeRow(page, 'Анна Смирнова');
  const stops = watchStopRequests(page);

  await row.getByLabel('Описание задачи').fill('Макет');
  await row.getByLabel('Описание задачи').press('Enter');
  await expect(row.locator('.timer-running')).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press(' ');
  await settle(page);
  expect(stops).toEqual([]);
  await expect(row.locator('.task')).toHaveText('Макет');
});

test('«Старт» с клавиатуры, а таймер уже запустили на другом устройстве: пробел не останавливает чужую задачу', async ({ page, app, request }) => {
  await page.goto(app.url);
  await addEmployee(page, 'Анна Смирнова');
  const row = employeeRow(page, 'Анна Смирнова');
  const stops = watchStopRequests(page);
  await row.getByLabel('Описание задачи').fill('Ревью');

  const [anna] = await (await request.get(`${app.url}/api/employees`)).json();
  await request.post(`${app.url}/api/employees/${anna.id}/timer/start`, { data: { description: 'С другого устройства' } });
  await row.getByLabel('Описание задачи').press('Enter');
  await expect(page.getByRole('alert')).toHaveText(/уже запущен/);
  await expect(row.locator('.timer-running')).toBeFocused();

  await page.keyboard.press(' ');
  await settle(page);
  expect(stops).toEqual([]);
  await expect(row.locator('.task')).toHaveText('С другого устройства');
});

test('клавиатура: если за время запроса перешли в другое поле, фокус там и остаётся', async ({ page, app }) => {
  await page.goto(app.url);
  await addEmployee(page, 'Анна Смирнова');
  const row = employeeRow(page, 'Анна Смирнова');
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  await page.route('**/timer/start', async (route) => {
    await held;
    await route.continue();
  });

  await row.getByLabel('Описание задачи').fill('Макет');
  await row.getByLabel('Описание задачи').press('Enter');
  await page.getByLabel('Имя сотрудника').focus();
  const refreshed = page.waitForResponse((response) => response.url().includes('/api/report'));
  release();
  await refreshed;
  await expect(row.locator('.task')).toHaveText('Макет');
  await settle(page);
  await expect(page.getByLabel('Имя сотрудника')).toBeFocused();
});

test('мышью или касанием «Стоп» не переводит фокус в поле описания: на телефоне не выскакивает клавиатура', async ({ page, app, isMobile }) => {
  await page.goto(app.url);
  await addEmployee(page, 'Анна Смирнова');
  await startTimer(page, 'Анна Смирнова', 'Макет');
  const row = employeeRow(page, 'Анна Смирнова');
  const stop = row.getByRole('button', { name: 'Стоп' });
  await (isMobile ? stop.tap() : stop.click());
  await expect(row.getByLabel('Описание задачи')).toBeVisible();
  await settle(page);
  await expect(row.getByLabel('Описание задачи')).not.toBeFocused();
});

test('фокус не переходит на «Стоп», если, пока набирали описание, таймер запустили на другом устройстве', async ({ page, app, request }) => {
  await page.goto(app.url);
  await addEmployee(page, 'Анна Смирнова');
  const row = employeeRow(page, 'Анна Смирнова');
  await row.getByLabel('Описание задачи').fill('Ревью');

  const [anna] = await (await request.get(`${app.url}/api/employees`)).json();
  await request.post(`${app.url}/api/employees/${anna.id}/timer/start`, { data: { description: 'С другого устройства' } });
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(row.locator('.task')).toHaveText('С другого устройства');

  // Иначе следующий пробел, набранный «в поле», остановил бы чужую задачу
  await expect(row.getByRole('button', { name: 'Стоп' })).not.toBeFocused();
});

test('узкий экран 320 px: поля дат не налезают друг на друга, страница не прокручивается вбок', async ({ page, app }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(app.url);
  const [from, to] = await Promise.all(['С', 'По'].map((label) => page.getByLabel(label, { exact: true }).boundingBox()));
  expect(from.x + from.width).toBeLessThanOrEqual(to.x);
  expect(to.x + to.width).toBeLessThanOrEqual(320);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
  ).toBeLessThanOrEqual(0);
});

test('одно длинное имя не растягивает выбор сотрудника на всю ширину формы отчёта', async ({ page, app }) => {
  test.skip(page.viewportSize().width <= 560, 'на телефоне список и так во всю ширину');
  await page.goto(app.url);
  await addEmployee(page, 'Ж'.repeat(100));
  // Предел ширины списка — 20rem; сравнение с ним, а не с положением кнопки, не зависит от шрифтов системы
  const { width, limit } = await page.getByRole('combobox').evaluate((select) => ({
    width: select.getBoundingClientRect().width,
    limit: 20 * parseFloat(getComputedStyle(document.documentElement).fontSize),
  }));
  expect(width).toBeLessThanOrEqual(limit + 1);
});

test('ошибка в форме отчёта: опоздавший ответ прежнего запроса не возвращает очищенный отчёт', async ({ page, app }) => {
  await page.goto(app.url);
  await addEmployee(page, 'Анна Смирнова');
  await expect(page.locator('#report .summary')).toBeVisible();

  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  await page.route('**/api/report?*', async (route) => {
    await held;
    await route.continue();
  });
  await page.getByRole('button', { name: 'Показать' }).click();
  // Год из пяти цифр поле даты принимает, а разбор периода — нет
  await page.getByLabel('С', { exact: true }).evaluate((input) => {
    input.value = '20266-12-01';
  });
  await page.getByRole('button', { name: 'Показать' }).click();
  await expect(page.getByRole('alert')).toHaveText('Выберите даты «с» и «по»');

  const late = page.waitForEvent('requestfinished', (request) => request.url().includes('/api/report'));
  release();
  await late;
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)));
  await expect(page.locator('#report')).toBeEmpty();
});

test.describe('демо-режим', () => {
  test.use({ demo: true });

  test('показывает плашку про вымышленные данные', async ({ page, app }) => {
    await page.goto(app.url);
    await expect(page.getByText('Демо: данные вымышленные')).toBeVisible();
  });
});

test('без демо-режима плашки нет', async ({ page, app }) => {
  await page.goto(app.url);
  await expect(page.getByText('Сотрудников пока нет — добавьте первого.')).toBeVisible();
  await expect(page.getByText('Демо: данные вымышленные')).toBeHidden();
});
