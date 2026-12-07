import { test as base, expect } from '@playwright/test';
import { createTempDbPath, startServerProcess } from '../test/server-process.js';

/** Каждый тест получает свой настоящий сервер с пустой базой; demo: true включает демо-режим. */
export const test = base.extend({
  demo: [false, { option: true }],

  app: async ({ demo }, use) => {
    const { dbPath, remove } = createTempDbPath();
    const env = { DEMO_MODE: demo ? '1' : '' };
    let server = await startServerProcess({ dbPath, env });
    await use({
      get url() {
        return server.url;
      },
      async restart() {
        await server.stop();
        server = await startServerProcess({ dbPath, env });
      },
    });
    await server.stop();
    remove();
  },
});

export { expect };

export function employeeRow(page, name) {
  return page.locator('.employee').filter({ has: page.getByText(name, { exact: true }) });
}

export async function addEmployee(page, name) {
  await page.getByLabel('Имя сотрудника').fill(name);
  await page.getByRole('button', { name: 'Добавить' }).click();
  await expect(employeeRow(page, name)).toBeVisible();
}

export async function startTimer(page, name, description) {
  const row = employeeRow(page, name);
  await row.getByLabel('Описание задачи').fill(description);
  await row.getByRole('button', { name: 'Старт' }).click();
  await expect(row.locator('.task')).toHaveText(description);
}
