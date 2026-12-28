import type messages from '../../static/_locales/en/messages.json';

export type MessageKey = Extract<keyof typeof messages, string>;

export const isEdge = /\bEdg\//.test(navigator.userAgent);
/** Set at build time, so each package holds only the code its browser can run. */
declare global {
  const __FIREFOX__: boolean;
}
export const isFirefox = __FIREFOX__;

/**
 * Looks up a message. Edge calls bookmarks "favorites", so messages write `{bookmarks}`,
 * `{Bookmarks}` or `{bookmark}` and get the browser's own word.
 */
export function t(key: MessageKey, ...values: (string | number)[]): string {
  const text = chrome.i18n.getMessage(key, values.map(String));
  return text.replace(/\{(bookmarks|Bookmarks|bookmark)\}/g, (_, word: string) => {
    const suffix = isEdge ? 'edge' : 'default';
    const name = word === 'bookmark' ? 'one' : word === 'Bookmarks' ? 'title' : 'many';
    return chrome.i18n.getMessage(`vocab_${name}_${suffix}`);
  });
}

/** Picks `<key>_one` or `<key>_other`; the count is always the first value. */
export function plural(key: string, count: number, ...values: (string | number)[]): string {
  const form = new Intl.PluralRules(chrome.i18n.getUILanguage()).select(count) === 'one' ? 'one' : 'other';
  return t(`${key}_${form}` as MessageKey, count, ...values);
}
