import { defineConfig } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 8099;
const dataDir = mkdtempSync(join(tmpdir(), 'tes-drive-e2e-'));

export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.js/,
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  webServer: {
    command: 'bash ../scripts/make-fixtures.sh && cd ../server && npm run build && node dist/index.js',
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      PUBLIC_URL: `http://localhost:${PORT}`,
      PORT: String(PORT),
      APP_PIN: '1234',
      APP_SECRET: 'e2e'.repeat(16),
      DATA_DIR: dataDir,
      DEV_FIXTURES: '1',
    },
  },
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    viewport: { width: 1920, height: 1200 },
  },
  projects: [
    {
      name: 'chromium',
      use: {
        browserName: 'chromium',
        launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] },
      },
    },
  ],
});
