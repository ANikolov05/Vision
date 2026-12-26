type Reply =
  | { ok: true; message?: string; token?: string; minFillMs?: number }
  | { ok: false; code: string; message: string; fields?: Record<string, string> };

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

export function setupContactForm(form: HTMLFormElement): void {
  const { lang = 'bg', offline = '', sending = '' } = form.dataset;
  const url = `/api/contact?lang=${lang}`;
  const button = form.querySelector<HTMLButtonElement>('[type=submit]')!;
  const status = form.querySelector<HTMLElement>('.form-status')!;
  const fields = [...form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[required]')];
  const label = button.textContent;
  let token: { value: string; readyAt: number } | null = null;

  const say = (text: string, kind: 'ok' | 'error') => {
    status.textContent = text;
    status.classList.toggle('is-ok', kind === 'ok');
    status.classList.toggle('is-error', kind === 'error');
  };

  const mark = (field: HTMLElement, text: string | null) => {
    const error = document.getElementById(`${field.id}-error`)!;
    error.textContent = text;
    error.hidden = !text;
    if (text) field.setAttribute('aria-invalid', 'true');
    else field.removeAttribute('aria-invalid');
  };

  const problem = (field: HTMLInputElement | HTMLTextAreaElement): string | null => {
    if (!field.value.trim()) return field.dataset['required'] ?? null;
    return field.validity.valid ? null : (field.dataset['invalid'] ?? null);
  };

  async function request(init?: RequestInit): Promise<Reply> {
    const res = await fetch(url, init);
    return (await res.json()) as Reply;
  }

  /** Токенът се иска при първото докосване на формата. Ако сайтът не може да праща, се казва веднага. */
  async function getToken(): Promise<Reply> {
    const reply = await request();
    if (reply.ok && reply.token) token = { value: reply.token, readyAt: performance.now() + (reply.minFillMs ?? 0) };
    return reply;
  }

  form.addEventListener(
    'focusin',
    () => {
      getToken().then(
        (r) => {
          if (!r.ok) say(r.message, 'error');
        },
        // Без връзка: ще се опита пак при изпращане.
        () => undefined,
      );
    },
    { once: true },
  );

  form.addEventListener('input', (e) => {
    const field = e.target as HTMLInputElement;
    if (field.getAttribute('aria-invalid') && !problem(field)) mark(field, null);
  });

  async function send(): Promise<Reply> {
    if (!token) {
      const reply = await getToken();
      if (!reply.ok) return reply;
    }
    // Автоматичното попълване може да е по-бързо от минималното време на сървъра.
    await wait(Math.max(0, token!.readyAt - performance.now()) + 50);
    return request({
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...Object.fromEntries(new FormData(form)), lang, token: token!.value }),
    });
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (button.getAttribute('aria-disabled') === 'true') return;
    fields.forEach((f) => mark(f, problem(f)));
    const first = fields.find((f) => f.getAttribute('aria-invalid'));
    if (first) {
      say('', 'error');
      first.focus();
      return;
    }
    button.setAttribute('aria-disabled', 'true');
    button.textContent = sending;
    say('', 'ok');
    let reply: Reply;
    try {
      reply = await send();
      if (!reply.ok && (reply.code === 'expired' || reply.code === 'token')) {
        token = null;
        reply = await send();
      }
    } catch {
      reply = { ok: false, code: 'offline', message: offline };
    }
    button.removeAttribute('aria-disabled');
    button.textContent = label;
    if (reply.ok) {
      token = null;
      form.reset();
      say(reply.message ?? '', 'ok');
      status.focus();
      return;
    }
    const errors = reply.fields ?? {};
    fields.forEach((f) => mark(f, errors[f.name] ?? null));
    say(reply.message, 'error');
    (fields.find((f) => errors[f.name]) ?? status).focus();
  });
}
