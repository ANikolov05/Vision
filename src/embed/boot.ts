/** Входната точка в рамката: намира кой я вгражда и включва връзката. */
import type { PickerElement } from '@/ui/contract';
import { connectBridge } from './bridge';
import { resolveParent } from './origin';
import { outbound } from './protocol';

interface EmbedConfig {
  venueId: string | null;
  allowed: string[];
  events: [string, { mode: string; demo: boolean }][];
}

function boot() {
  // Отворена направо в раздел, без страница отвън.
  if (window.parent === window) return;

  const raw = document.getElementById('embed-config')?.textContent;
  if (!raw) return;
  const config = JSON.parse(raw) as EmbedConfig;
  const parent = resolveParent({
    param: new URLSearchParams(location.search).get('parent'),
    // Не всеки браузър има ancestorOrigins, макар че типът го обещава.
    ancestor: (location.ancestorOrigins as DOMStringList | undefined)?.[0] ?? null,
    referrer: document.referrer,
    self: location.origin,
    allowed: config.allowed,
  });
  if (parent.origin === null) {
    console.warn(`[gledka] Няма да пращам съобщения: ${parent.reason}.`);
    return;
  }

  const picker = document.querySelector<PickerElement>('[data-seat-picker]');
  if (!picker || !config.venueId) {
    window.parent.postMessage(
      outbound('error', { code: 'unknown_event', message: 'Няма събитие с този адрес.' }),
      parent.origin,
    );
    return;
  }
  connectBridge({
    self: window,
    parent: window.parent,
    origin: parent.origin,
    picker,
    venueId: config.venueId,
    events: new Map(config.events),
  });
}

boot();
