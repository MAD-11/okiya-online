import { defineConfig, devices } from '@playwright/test';

const CLIENT_PORT = Number(process.env.E2E_CLIENT_PORT || 5173);
const SERVER_PORT = Number(process.env.E2E_SERVER_PORT || 4000);
const CLIENT_URL = `http://127.0.0.1:${CLIENT_PORT}`;
const SERVER_URL = `http://127.0.0.1:${SERVER_PORT}`;
const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  timeout: 30_000,
  expect: {
    timeout: 10_000,
  },
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
  ],
  use: {
    baseURL: CLIENT_URL,
    locale: 'ru-RU',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    actionTimeout: 10_000,
    navigationTimeout: 15_000,
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: [
    {
      command: 'npm --prefix server run dev',
      url: `${SERVER_URL}/health`,
      env: {
        PORT: String(SERVER_PORT),
        REDIS_URL,
        ALLOWED_ORIGIN: CLIENT_URL,
        NODE_ENV: 'test',
      },
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command: `npm --prefix client run dev -- --host 127.0.0.1 --port ${CLIENT_PORT}`,
      url: CLIENT_URL,
      env: {
        VITE_SERVER_URL: SERVER_URL,
      },
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});
