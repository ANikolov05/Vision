export const LANGS = ['bg', 'en'] as const;
export type Lang = (typeof LANGS)[number];

/** Текстът на български определя ключовете; английският трябва да има същите. */
export type Dict<T> = Record<Lang, T>;

/** `/demo/x` → `/en/demo/x` за английски. */
export function localePath(lang: Lang, path: string): string {
  const clean = path.startsWith('/') ? path : `/${path}`;
  if (lang === 'bg') return clean;
  return clean === '/' ? '/en' : `/en${clean}`;
}

const INTL: Record<Lang, string> = { bg: 'bg-BG', en: 'en-GB' };

/** 14000 → „140 €“ на български и „€140“ на английски. Стотинките се показват само ако ги има. */
export function formatMoney(cents: number, lang: Lang, currency = 'EUR'): string {
  const whole = cents % 100 === 0;
  return new Intl.NumberFormat(INTL[lang], {
    style: 'currency',
    currency,
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(cents / 100);
}

export function formatNumber(n: number, lang: Lang, digits = 0): string {
  return new Intl.NumberFormat(INTL[lang], { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(n);
}
