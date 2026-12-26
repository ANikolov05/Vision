import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { defineConfig } from 'astro/config';
import node from '@astrojs/node';
import sitemap from '@astrojs/sitemap';
import vercel from '@astrojs/vercel';

// Vercel задава VERCEL=1 при build. Локално и в тестовете същият код върви през Node сървър,
// защото адаптерът на Vercel няма `preview`.
const onVercel = Boolean(process.env.VERCEL);

// Astro зарежда .env чак след този файл. Празна стойност се брои за липсваща.
const dotenv = existsSync('.env') ? parseEnv(readFileSync('.env', 'utf8')) : {};
const site =
  process.env.PUBLIC_SITE_URL?.trim() ||
  dotenv.PUBLIC_SITE_URL?.trim() ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : 'http://localhost:4321');

export default defineConfig({
  site,
  output: 'static',
  trailingSlash: 'never',
  adapter: onVercel ? vercel() : node({ mode: 'standalone' }),
  // Страниците за срещи (/za), вграждането и тестовите страници не влизат в sitemap.
  integrations: [
    sitemap({ filter: (page) => !/\/(za|embed|embed-test)(\/|$)/.test(new URL(page).pathname) }),
  ],
  i18n: { defaultLocale: 'bg', locales: ['bg', 'en'], routing: { prefixDefaultLocale: false } },
  devToolbar: { enabled: false },
  outDir: process.env.OUT_DIR ?? './dist',
  vite: { cacheDir: process.env.VITE_CACHE_DIR ?? 'node_modules/.vite' },
});
