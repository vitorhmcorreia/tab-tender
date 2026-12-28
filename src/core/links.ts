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
