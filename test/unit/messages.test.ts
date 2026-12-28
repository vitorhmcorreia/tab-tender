import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import messages from '../../static/_locales/en/messages.json' with { type: 'json' };

const read = (dir: string): string =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile() && /\.(ts|html|json)$/.test(f.name) && f.name !== 'messages.json')
    .map((f) => readFileSync(`${f.parentPath}/${f.name}`, 'utf8'))
    .join('\n');
const source = read('src') + read('static');
const keys = Object.keys(messages);

// `t()` is checked by the compiler. Plurals and data-t attributes are plain strings.
it('has both forms of every plural', () => {
  for (const [, key] of source.matchAll(/plural\(\s*'(\w+)'/g)) {
    expect(keys).toContain(`${key!}_one`);
    expect(keys).toContain(`${key!}_other`);
  }
});

it('has every message used in HTML and the manifest', () => {
  for (const [, key] of read('static').matchAll(/data-t="(\w+)"/g)) expect(keys).toContain(key);
  for (const [, key] of source.matchAll(/__MSG_(\w+)__/g)) expect(keys).toContain(key);
});

it('has no message that nothing uses', () => {
  const dynamic = /^(vocab|hold|guard|err|tab|skip_reason|rule)_/;
  const unused = keys.filter(
    (k) => !dynamic.test(k) && !source.includes(k) && !source.includes(k.replace(/_(one|other)$/, '')),
  );
  expect(unused).toEqual([]);
});

it('fits the store limit of 132 characters', () => {
  expect(messages.app_description.message.length).toBeLessThanOrEqual(132);
});
