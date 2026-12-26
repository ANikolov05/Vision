/** Малкото, което влиза в началния пакет на страницата. Останалото се тегли, когато потрябва. */
import type { PickerElement, PickerEventMap } from './contract';
import { h } from './dom';

function whenIdle(fn: () => void): void {
  const idle = () =>
    'requestIdleCallback' in window ? window.requestIdleCallback(fn, { timeout: 3000 }) : setTimeout(fn, 300);
  if (document.readyState === 'complete') idle();
  else window.addEventListener('load', idle, { once: true });
}

/**
 * Статичната таблица с цените остава под съобщението. Докато върви нов опит, бутонът стои, за да не се
 * губи фокусът от клавиатурата: при успех го взима панелът, при нова грешка новият бутон.
 */
function showError(root: PickerElement): void {
  const old = root.querySelector('.sp-error');
  const focused = old?.contains(document.activeElement) ?? false;
  old?.remove();
  const { loadFailed = '', retry = '' } = root.dataset;
  const again = h('button', { type: 'button', class: 'sp-btn is-main' }, retry);
  const text = h('p', null, loadFailed);
  const box = h('div', { class: 'sp-error', role: 'alert' }, text, again);
  again.addEventListener('click', () => {
    if (root.dataset.started) return;
    text.remove();
    again.setAttribute('aria-disabled', 'true');
    void start(root);
  });
  root.querySelector('[data-part="panel"]')?.prepend(box);
  if (focused) again.focus();
}

async function start(root: PickerElement): Promise<void> {
  if (root.dataset.started) return;
  root.dataset.started = 'true';
  try {
    const { PickerController } = await import('./controller');
    await new PickerController(root).start();
  } catch (error) {
    console.error(error);
    delete root.dataset.started;
    showError(root);
    const detail: PickerEventMap['picker:failed'] = { eventId: root.dataset.event ?? '' };
    root.dispatchEvent(new CustomEvent('picker:failed', { detail, bubbles: true }));
  }
}

export function boot(): void {
  for (const root of document.querySelectorAll<PickerElement>('[data-seat-picker]')) {
    root.dataset.js = 'true';
    if (root.dataset.variant !== 'hero') {
      void start(root);
      continue;
    }
    const go = () => void start(root);
    root.addEventListener('picker:start', go);
    root.addEventListener('pointerdown', go, { once: true });
    root.addEventListener('focusin', go, { once: true });
    whenIdle(() => {
      const seen = new IntersectionObserver((entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        seen.disconnect();
        go();
      });
      seen.observe(root);
    });
  }
}
