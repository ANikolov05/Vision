/** Кой може да вгражда и с кого си говори рамката. Чисти функции, общи за сървъра и браузъра. */

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Точен произход: `https://tickets.example.bg`, без път, наклонена черта накрая и заместители.
 * http се приема само за локална работа.
 */
export function isExactOrigin(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.origin !== value || value.includes('*')) return false;
  return url.protocol === 'https:' || (url.protocol === 'http:' && LOCAL.has(url.hostname));
}

/** Разчита EMBED_ALLOWED_ORIGINS. Сгрешените записи се връщат отделно, за да се видят в лога. */
export function parseAllowlist(raw: string | undefined): { origins: string[]; invalid: string[] } {
  const parts = (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    origins: [...new Set(parts.filter(isExactOrigin))],
    invalid: parts.filter((s) => !isExactOrigin(s)),
  };
}

/** С `?parent=` стига само този произход; без него рамката трябва да провери целия списък. */
export function originsFor(allowlist: readonly string[], parent: string | null): string[] {
  if (parent === null) return [...allowlist];
  return allowlist.includes(parent) ? [parent] : [];
}

export const frameAncestors = (origins: readonly string[]): string =>
  ['frame-ancestors', "'self'", ...origins].join(' ');

export interface ParentHints {
  /** Стойността на `?parent=`. */
  param: string | null;
  /** `location.ancestorOrigins[0]`, ако браузърът го има. */
  ancestor: string | null;
  referrer: string;
  /** Произходът на самата рамка: винаги е разрешен. */
  self: string;
  allowed: readonly string[];
}

export type ParentResult = { origin: string } | { origin: null; reason: string };

export function resolveParent({ param, ancestor, referrer, self, allowed }: ParentHints): ParentResult {
  const ok = (o: string) => o === self || allowed.includes(o);
  const no = (reason: string): ParentResult => ({ origin: null, reason });

  if (param !== null) {
    if (!ok(param)) return no(`parent=${param} не е в списъка с разрешени адреси или не е точен произход`);
    // Браузърът така или иначе би спрял съобщението; тук поне се вижда защо.
    if (ancestor && ancestor !== param) return no(`parent=${param}, а страницата отвън е ${ancestor}`);
    return { origin: param };
  }
  const guess = ancestor ?? originOf(referrer);
  if (!guess) return no('не личи коя страница вгражда рамката; добави ?parent=https://… към адреса ѝ');
  return ok(guess) ? { origin: guess } : no(`${guess} не е в списъка с разрешени адреси`);
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}
