import { defineConfig, devices } from '@playwright/test';

// Тесты идут в установленном Google Chrome (channel: 'chrome'), поэтому отдельный браузер скачивать не нужно.
// Каждый сценарий проверяется в двух видах: обычный экран и телефон.
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], channel: 'chrome' } },
    { name: 'mobile', use: { ...devices['Pixel 7'], channel: 'chrome' } },
  ],
});
