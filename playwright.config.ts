import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT ?? 4400);
const EMBED_HOST_PORT = Number(process.env.EMBED_HOST_PORT ?? 4410);

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  expect: { timeout: 20_000 },
  // 3D се рисува софтуерно в CI, затова тестовете вървят един по един.
  workers: 1,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${PORT}`, locale: 'bg-BG', screenshot: 'only-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  webServer: [
    {
      command: 'node ./dist/server/entry.mjs',
      url: `http://localhost:${PORT}`,
      env: {
        PORT: String(PORT),
        HOST: 'localhost',
        // Външната страница от tests/embed-host е на 127.0.0.1; localhost нарочно липсва.
        EMBED_ALLOWED_ORIGINS: `http://127.0.0.1:${EMBED_HOST_PORT}`,
        // Тестовете очакват ненастроена поща, каквото и да има в средата.
        RESEND_API_KEY: '',
        CONTACT_TO: '',
        CONTACT_FROM: '',
        CONTACT_TOKEN_SECRET: '',
      },
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'node ./tests/embed-host/server.mjs',
      url: `http://127.0.0.1:${EMBED_HOST_PORT}`,
      env: { EMBED_HOST_PORT: String(EMBED_HOST_PORT) },
      reuseExistingServer: !process.env.CI,
    },
  ],
});
