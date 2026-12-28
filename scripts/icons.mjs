// Renders the PNG icons from static/icons/mark.svg. Needs rsvg-convert (librsvg).
import { execFileSync } from 'node:child_process';

for (const size of [16, 32, 48, 128]) {
  execFileSync('rsvg-convert', [
    '-w',
    size,
    '-h',
    size,
    'static/icons/mark.svg',
    '-o',
    `static/icons/${size}.png`,
  ]);
}
