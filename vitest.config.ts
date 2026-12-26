import { getViteConfig } from 'astro/config';

export default getViteConfig({
  test: { include: ['tests/unit/**/*.test.ts'], environment: 'node' },
} as Parameters<typeof getViteConfig>[0]);
