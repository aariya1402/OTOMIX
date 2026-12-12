import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './',
  testMatch: ['e2e/**/*.spec.ts', 'packages/ui/test/e2e/**/*.e2e.ts'],
  outputDir: '.playwright-temp/test-results',
  fullyParallel: true,
  reporter: [
    ['list'],
    ['html', { outputFolder: '.playwright-temp/report', open: 'never' }],
    ['json', { outputFile: '.playwright-temp/e2e-results.json' }]
  ],
  use: {
    baseURL: 'http://127.0.0.1:5173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  globalSetup: './e2e/global-setup.ts',
  globalTeardown: './e2e/global-teardown.ts',
  projects: [
    {
      name: 'firefox',
      use: {
        ...devices['Desktop Firefox'],
        launchOptions: {
          env: {
            ...process.env,
            NO_PROXY: 'localhost,127.0.0.1',
            no_proxy: 'localhost,127.0.0.1',
          },
        },
      },
    },
    {
      name: 'webkit',
      use: {
        ...devices['Desktop Safari'],
        launchOptions: {
          env: {
            ...process.env,
            NO_PROXY: 'localhost,127.0.0.1',
            no_proxy: 'localhost,127.0.0.1',
          },
        },
      },
    },
  ],
  // Don't use webServer - we manage servers in global setup
  timeout: 120_000,
  expect: {
    timeout: 10_000,
  },
});
