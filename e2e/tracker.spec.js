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

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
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
