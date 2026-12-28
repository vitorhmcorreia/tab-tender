export type LinkFormat = 'text' | 'markdown';

export interface Link {
  title: string;
  url: string;
}

export function formatLinks(links: readonly Link[], format: LinkFormat): string {
  if (format === 'text') return links.map((l) => l.url).join('\n');
  const lines = links.map((l) => `[${escapeText(l.title || l.url)}](${escapeUrl(l.url)})`);
  return lines.length === 1 ? lines[0]! : lines.map((l) => `- ${l}`).join('\n');
}

const escapeText = (s: string): string => s.replace(/\s+/g, ' ').replace(/[\\[\]`*_<>]/g, '\\$&');
const escapeUrl = (s: string): string =>
  s.replace(/[()\s<>]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/**
 * The web links in a text, in order. A line that is only an address may leave out `https://`
 * if it starts with `www.` or goes on after the name; `notes.txt` is no address.
 */
export function findLinks(text: string): string[] {
  return text.split('\n').flatMap((line) => {
    // `](` ends the text of a Markdown link; a list can have commas and no spaces.
    const found = line.match(/https?:\/\/(?:(?!\]\(|[,;|]https?:\/\/)[^\s<>"])+/gi);
    if (found) return found.map(trimEnd).filter((url) => URL.canParse(url));
    const bare = line.trim();
    return /^(?:www\.(?=\S+$)|(?=[^/?#\s]+[/?#]))[\w-]+(\.[\w-]+)*\.[a-z][\w-]+(:\d+)?([/?#]\S*)?$/i.test(
      bare,
    )
      ? [`https://${bare}`]
      : [];
  });
}

/** Drops punctuation that belongs to the sentence around a link, such as `(see https://e.com/a).` */
function trimEnd(url: string): string {
  for (;;) {
    const last = url.at(-1)!;
    const opening = { ')': '(', ']': '[' }[last];
    const unmatched = opening !== undefined && url.split(last).length > url.split(opening).length;
    if (!unmatched && !/[.,;:!?'*]/.test(last)) return url;
    url = url.slice(0, -1);
  }
}
