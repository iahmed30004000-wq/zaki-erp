import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

// The browser: the one installed beside the tools if there is one, else Playwright's own (CI runs `playwright install chromium`).
const executablePath = existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined;
const port = 3100;

export default defineConfig({
  testDir: 'e2e',
  testMatch: /.*\.e2e\.ts/,
  timeout: 60_000,
  workers: 1,
  fullyParallel: false,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: 'off',
    // 360 px is the design size; touch on; reduced motion is tested in its own spec.
    ...devices['Pixel 5'],
    viewport: { width: 360, height: 780 },
    launchOptions: { executablePath, args: ['--no-sandbox'] },
  },
  webServer: {
    command: `npx next start -p ${port}`,
    url: `http://127.0.0.1:${port}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
