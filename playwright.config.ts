import { defineConfig, devices } from "@playwright/test";

const requestedPort = process.env.DELIMA_E2E_PORT;
const port =
  requestedPort && /^\d{2,5}$/u.test(requestedPort)
    ? Number(requestedPort)
    : 3000;
const baseURL = `http://localhost:${port}`;

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  timeout: 30_000,
  retries: process.env.CI ? 2 : 0,
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: `npm run dev -- --port ${port}`,
    env: { NEXT_PUBLIC_DELIMA_ENABLE_DEMO: "true" },
    url: baseURL,
    reuseExistingServer: !process.env.CI && !requestedPort,
    timeout: 120_000,
  },
});
