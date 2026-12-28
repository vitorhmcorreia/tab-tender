import { isFirefox, t, type MessageKey } from '../shared/i18n.ts';

type Child = Node | string | number | false | null | undefined;
type Props = Record<string, unknown>;

/** Creates an element. Text is always inserted as text, so page titles can never inject markup. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  ...children: (Child | Child[])[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (name.startsWith('on')) el.addEventListener(name.slice(2), value as EventListener);
    else if (name === 'value' || name === 'checked' || name === 'indeterminate') Reflect.set(el, name, value);
    else el.setAttribute(name, value === true ? '' : `${value as string | number}`);
  }
  for (const child of children.flat()) {
    if (child !== null && child !== undefined && child !== false)
      el.append(typeof child === 'number' ? String(child) : child);
  }
  return el;
}

const ICONS = {
  pause: 'M6 3.5v9M10 3.5v9',
  play: 'M5 3.2v9.6l7.5-4.8z',
  gear: 'M2.5 4.5h6m3.5 0h1.5M2.5 11.5h1.5m3.5 0h6M10 2.8v3.4M5.8 9.8v3.4',
  close: 'M4 4l8 8M12 4l-8 8',
  refresh: 'M13 8a5 5 0 1 1-1.6-3.7M13 2.5v2.7h-2.7',
  up: 'M8 12.5v-9M4.5 7L8 3.5 11.5 7',
  down: 'M8 3.5v9M4.5 9L8 12.5 11.5 9',
  trash: 'M3 4.5h10M6.5 4.5v-1.5h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5',
  page: 'M4 2.5h5l3 3v8h-8zM9 2.5v3h3',
} as const;

export function icon(name: keyof typeof ICONS): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

/** Replaces the content but keeps keyboard focus and the cursor where they were. */
export function render(root: HTMLElement, ...content: (Child | Child[])[]): void {
  const active = document.activeElement;
  const id = active instanceof HTMLElement && root.contains(active) ? active.id : '';
  const isText = (el: Element | null): el is HTMLInputElement | HTMLTextAreaElement =>
    el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && el.type === 'text');
  const cursor = isText(active) ? active.selectionStart : null;
  const scrolls = new Map(
    [...root.querySelectorAll<HTMLElement>('[data-scroll]')].map((el) => [
      el.dataset['scroll'],
      el.scrollTop,
    ]),
  );
  root.replaceChildren(...content.flat().filter((c): c is Node | string => !!c));
  for (const el of root.querySelectorAll<HTMLElement>('[data-scroll]'))
    el.scrollTop = scrolls.get(el.dataset['scroll']) ?? 0;
  if (!id) return;
  const next = document.getElementById(id);
  next?.focus({ preventScroll: true });
  if (cursor !== null && isText(next)) next.setSelectionRange(cursor, cursor);
}

export function checkbox(
  id: string,
  label: Child,
  checked: boolean,
  onchange: (checked: boolean) => void,
  help?: string,
): HTMLElement {
  return h(
    'label',
    { class: 'check', for: id },
    h('input', {
      type: 'checkbox',
      id,
      checked,
      'aria-describedby': help ? `${id}-help` : undefined,
      onchange: (e: Event) => onchange((e.target as HTMLInputElement).checked),
    }),
    h('span', {}, label, help ? h('small', { id: `${id}-help` }, help) : null),
  );
}

/** A row of mutually exclusive choices, built on radio buttons so the keyboard just works. */
export function segmented<T extends string>(
  name: string,
  legend: string,
  options: readonly (readonly [T, string])[],
  value: T,
  onchange: (value: T) => void,
): HTMLElement {
  return h(
    'fieldset',
    { class: 'segmented' },
    h('legend', {}, legend),
    h(
      'div',
      {},
      options.map(([key, label]) =>
        h(
          'label',
          {},
          h('input', {
            type: 'radio',
            name,
            id: `${name}-${key}`,
            value: key,
            checked: key === value,
            onchange: () => onchange(key),
          }),
          h('span', {}, label),
        ),
      ),
    ),
  );
}

/**
 * A page's icon, without touching the network: Firefox hands icons over inline, and
 * Chromium serves them from its own cache.
 */
export function favicon(pageUrl: string, inline?: string): HTMLElement {
  const box = h('span', { class: 'favicon' }, icon('page'));
  let src = inline?.startsWith('data:image/') ? inline : null;
  if (!src && !isFirefox && /^https?:/.test(pageUrl)) {
    src = `${chrome.runtime.getURL('/_favicon/')}?pageUrl=${encodeURIComponent(pageUrl)}&size=32`;
  }
  if (src) {
    const img = h('img', { src, alt: '', width: 16, height: 16 });
    img.addEventListener('error', () => box.replaceChildren(icon('page')));
    box.replaceChildren(img);
  }
  return box;
}

export function iconButton(
  id: string,
  name: keyof typeof ICONS,
  label: string,
  onclick: () => void,
  disabled = false,
): HTMLElement {
  return h(
    'button',
    { type: 'button', class: 'icon-button', id, title: label, 'aria-label': label, disabled, onclick },
    icon(name),
  );
}

/** Fills in static text: `<h1 data-t="key">`. */
export function localizePage(titleKey: MessageKey): void {
  document.title = t(titleKey);
  document.documentElement.lang = chrome.i18n.getUILanguage();
  for (const el of document.querySelectorAll<HTMLElement>('[data-t]'))
    el.textContent = t(el.dataset['t'] as MessageKey);
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;

/** A short message at the bottom, optionally with one action. Announced by screen readers. */
export function toast(
  text: string,
  action?: { label: string; run: () => void },
  ms = action ? 10_000 : 3500,
): void {
  const box = document.getElementById('toast')!;
  clearTimeout(toastTimer);
  const hide = (): void => box.replaceChildren();
  box.replaceChildren(
    h(
      'div',
      { class: 'toast' },
      h('span', {}, text),
      action
        ? h(
            'button',
            {
              type: 'button',
              id: 'toast-action',
              onclick: () => {
                hide();
                action.run();
              },
            },
            action.label,
          )
        : null,
    ),
  );
  toastTimer = setTimeout(hide, ms);
}
