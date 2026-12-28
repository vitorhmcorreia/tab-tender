import type { TypingReport } from '../shared/messages.ts';

/**
 * Runs in pages that have a timer, only when the user turned the typing safeguard on.
 * It answers one yes/no question, "is there unsaved text here?", and never sends or
 * stores what was typed.
 */
declare global {
  var __tabTender: { dirty(): boolean; scan(): void } | undefined;
}

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLElement;

const TEXT_INPUTS = new Set([
  'text',
  'email',
  'url',
  'tel',
  'number',
  'password',
  'date',
  'datetime-local',
  'time',
]);

function editable(target: EventTarget | undefined): Field | null {
  if (target instanceof HTMLTextAreaElement) return target;
  if (target instanceof HTMLInputElement) return TEXT_INPUTS.has(target.type) ? target : null;
  if (!(target instanceof HTMLElement) || !target.isContentEditable) return null;
  let root = target;
  while (root.parentElement?.isContentEditable) root = root.parentElement;
  return root;
}

const read = (field: Field): string =>
  field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement
    ? field.value
    : field.innerText.trim();

if (!globalThis.__tabTender) {
  /** Each field's content before the user changed it. */
  const original = new WeakMap<Field, string>();
  const touched = new Set<Field>();
  let reported = false;

  const dirty = (): boolean => {
    for (const field of touched) {
      if (!field.isConnected || read(field) === original.get(field)) touched.delete(field);
    }
    return touched.size > 0;
  };
  const report = (): void => {
    const now = dirty();
    if (now === reported) return;
    reported = now;
    const message: TypingReport = { kind: 'typing', dirty: now };
    // Fails harmlessly when the extension was updated and this copy is stale.
    void chrome.runtime?.sendMessage(message).catch(() => undefined);
  };
  const listen = (type: string, handler: (event: Event) => void): void =>
    document.addEventListener(type, handler, { capture: true, passive: true });

  // `beforeinput` and `focusin` both run before the change, so either gives the original.
  const remember = (event: Event): void => {
    const field = editable(event.composedPath()[0]);
    if (field && !original.has(field)) original.set(field, read(field));
  };
  listen('focusin', remember);
  listen('beforeinput', remember);
  listen('input', (event) => {
    const field = event.isTrusted ? editable(event.composedPath()[0]) : null;
    if (!field) return;
    if (!original.has(field)) original.set(field, '');
    touched.add(field);
    report();
  });
  listen('submit', (event) => {
    const form = event.target as HTMLFormElement;
    for (const field of touched) {
      if (!form.contains(field)) continue;
      touched.delete(field);
      original.set(field, read(field));
    }
    report();
  });

  globalThis.__tabTender = {
    dirty,
    /** For text typed before the timer was set. Skipped on page load, where browsers autofill. */
    scan() {
      for (const el of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')) {
        if (!editable(el) || el.type === 'password' || el.type === 'hidden' || el.disabled) continue;
        if (el.matches(':autofill') || el.value === el.defaultValue) continue;
        original.set(el, el.defaultValue);
        touched.add(el);
      }
      report();
    },
  };
  void chrome.runtime
    ?.sendMessage({ kind: 'typing', dirty: false } satisfies TypingReport)
    .catch(() => undefined);
}
