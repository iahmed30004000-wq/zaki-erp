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
  webServer: [
    {
      command: `npx next start -p ${port}`,
      url: `http://127.0.0.1:${port}/api/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      // The stand-in for the order system (tools/fake-oms): made-up data, started only here and refuses to start without FAKE_OMS=yes.
      command: 'npx tsx tools/fake-oms/server.ts',
      url: 'http://127.0.0.1:4010/__fake/state',
      env: { FAKE_OMS: 'yes', FAKE_OMS_KEY: 'test-fake-oms-key', FAKE_OMS_PORT: '4010' },
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
    {
      // The stand-in for the task system (tools/fake-workspace): made-up data, refuses to start without FAKE_WORKSPACE=yes. It delivers an approved request to the ERP's signed hook.
      command: 'npx tsx tools/fake-workspace/server.ts',
      url: 'http://127.0.0.1:4011/__fake/state',
      env: { FAKE_WORKSPACE: 'yes', FAKE_WORKSPACE_KEY: 'test-fake-workspace-key', FAKE_WORKSPACE_PORT: '4011', FAKE_WORKSPACE_SIGNING: 'test-fake-workspace-signing', FAKE_WORKSPACE_APPROVE_URL: `http://127.0.0.1:${port}/api/hooks/workspace` },
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
    {
      // The stand-in for a model provider (tools/fake-ai): scripted, made-up, refuses to start without FAKE_AI=yes.
      command: 'npx tsx tools/fake-ai/server.ts',
      url: 'http://127.0.0.1:4012/__fake/state',
      env: { FAKE_AI: 'yes', FAKE_AI_KEY: 'test-fake-ai-key', FAKE_AI_PORT: '4012' },
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
  ],
});
