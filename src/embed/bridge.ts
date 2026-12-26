/** Свързва DOM събитията на <SeatPicker> с postMessage към страницата отвън. */
import type { PickerElement, PickerEventMap } from '@/ui/contract';
import { outbound, parseInbound, selectionPayload } from './protocol';
import type { ErrorCode, InboundMessage, OutboundMap } from './protocol';

export interface BridgeOptions {
  /** Рамката и страницата отвън; подават се, за да се тества без браузър. */
  self: Pick<Window, 'addEventListener' | 'removeEventListener'>;
  parent: Pick<Window, 'postMessage'>;
  /** Единственият произход, до който се праща и от който се приема. */
  origin: string;
  picker: PickerElement;
  venueId: string;
  /** Събитията в същата зала. */
  events: ReadonlyMap<string, { mode: string; demo: boolean }>;
}

export function connectBridge(o: BridgeOptions): () => void {
  const { picker } = o;
  /** Показаното събитие; null, докато компонентът не е готов. */
  let current: string | null = null;
  /** Данните не се заредиха. Зрителят може да опита пак в рамката и тогава идва `ready`. */
  let failed = false;
  let hostSelecting = false;
  /** Последният setEvent, докато върви. Останалите команди го изчакват. */
  let switching: Promise<boolean> | null = null;
  /** Колко пъти е пратен всеки тип: показва дали компонентът сам е отговорил на командата. */
  const sent = { selection: 0, cleared: 0, event: 0 };

  const post = <K extends keyof OutboundMap>(type: K, payload: OutboundMap[K]) =>
    o.parent.postMessage(outbound(type, payload), o.origin);
  const fail = (code: ErrorCode, message: string) => post('error', { code, message });

  function postSelection(d: PickerEventMap['picker:select'], trigger: 'user' | 'host') {
    sent.selection++;
    post('selection', selectionPayload(d, { demo: o.events.get(d.eventId)?.demo ?? true, trigger }));
  }

  const failLoad = () =>
    fail('unavailable', 'Данните за залата не се заредиха. Ако зрителят опита пак в рамката, ще получиш ready.');

  function postEvent(eventId: string, mode: string) {
    sent.event++;
    post('event', { eventId, mode });
  }

  const off = [
    listen(picker, 'picker:ready', (d) => {
      if (current !== null) return;
      current = d.eventId;
      post('ready', { eventId: d.eventId, venueId: o.venueId, renderer: d.renderer });
    }),
    listen(picker, 'picker:select', (d) => postSelection(d, hostSelecting ? 'host' : 'user')),
    listen(picker, 'picker:clear', (d) => {
      sent.cleared++;
      // При смяна на събитието изборът отпада от старото, а `event` идва след това.
      post('cleared', { eventId: current ?? d.eventId });
    }),
    listen(picker, 'picker:event', (d) => {
      current = d.eventId;
      postEvent(d.eventId, d.mode);
    }),
    listen(picker, 'picker:failed', () => {
      failed = true;
      failLoad();
    }),
  ];

  async function run(msg: InboundMessage) {
    const handle = picker.picker;
    if (current === null || !handle)
      return failed ? failLoad() : fail('not_ready', 'Рамката още зарежда. Изчакай съобщението ready.');
    if (msg.type !== 'setEvent' && switching && !(await switching) && msg.type === 'select')
      return fail('unavailable', 'Събитието преди тази команда не беше сменено, затова местата не са избрани.');
    switch (msg.type) {
      case 'setEvent': {
        const { eventId } = msg.payload;
        const event = o.events.get(eventId);
        if (!event) return fail('unknown_event', `В тази зала няма събитие „${eventId}“.`);
        const before = sent.event;
        // Вика се и за показаното събитие: така спира друго, което още се зарежда.
        const job = handle.setEvent(eventId).catch(() => false);
        switching = job;
        const ok = await job;
        const last = switching === job;
        if (last) switching = null;
        if (!ok) {
          // Изместен от по-нов setEvent: отговорът е неговият.
          if (last) fail('unavailable', `Събитието „${eventId}“ не се зареди.`);
          return;
        }
        // Същото събитие: няма смяна, но командата пак получава отговор.
        if (sent.event === before) postEvent(eventId, event.mode);
        return;
      }
      case 'select': {
        const { sector, row, seats } = msg.payload;
        const before = sent.selection;
        hostSelecting = true;
        let ok: boolean;
        try {
          ok = handle.select(sector, row, seats);
        } finally {
          hostSelecting = false;
        }
        const now = ok ? handle.getSelection() : null;
        if (!now) return fail('unavailable', 'Местата ги няма, заети са или секторът е затворен.');
        if (sent.selection === before) postSelection(now, 'host');
        return;
      }
      case 'clear': {
        const before = sent.cleared;
        handle.clear();
        if (sent.cleared === before) post('cleared', { eventId: current });
        return;
      }
    }
  }

  const onMessage = (e: MessageEvent<unknown>) => {
    if (e.source !== o.parent || e.origin !== o.origin) return;
    const parsed = parseInbound(e.data);
    if (!parsed) return;
    if (!parsed.ok) return fail(parsed.code, parsed.reason);
    run(parsed.message).catch(() => fail('unavailable', 'Командата не можа да се изпълни.'));
  };
  o.self.addEventListener('message', onMessage);

  return () => {
    off.forEach((f) => f());
    o.self.removeEventListener('message', onMessage);
  };
}

function listen<K extends keyof PickerEventMap>(el: HTMLElement, type: K, fn: (d: PickerEventMap[K]) => void) {
  const h = (e: Event) => fn((e as CustomEvent<PickerEventMap[K]>).detail);
  el.addEventListener(type, h);
  return () => el.removeEventListener(type, h);
}
