// Builds dist/chromium and dist/firefox from one source tree.
//   node scripts/build.mjs          both builds
//   node scripts/build.mjs --watch  rebuild on change
//   node scripts/build.mjs --zip    also write the store packages
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const watch = process.argv.includes('--watch');
const zip = process.argv.includes('--zip');
const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const base = JSON.parse(await readFile(path.join(root, 'src/manifest.json'), 'utf8'));

const manifests = {
  chromium: {
    ...base,
    version,
    minimum_chrome_version: '121',
    permissions: [...base.permissions, 'favicon', 'offscreen'].sort(),
    background: { service_worker: 'background.js' },
  },
  firefox: {
    ...base,
    version,
    permissions: [...base.permissions],
    background: { scripts: ['background.js'] },
    browser_specific_settings: {
      gecko: {
        id: 'tab-tender@vitorhmcorreia.github.io',
        strict_min_version: '142.0',
        data_collection_permissions: { required: ['none'] },
      },
    },
  },
};

for (const [target, manifest] of Object.entries(manifests)) {
  const out = path.join(root, 'dist', target);
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  await cp(path.join(root, 'static'), out, {
    recursive: true,
    // The hidden clipboard page exists only where the worker has no clipboard.
    filter: (file) => target === 'chromium' || !file.endsWith('offscreen.html'),
  });
  await writeFile(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

  const options = {
    entryPoints: {
      background: 'src/background/index.ts',
      popup: 'src/popup/popup.ts',
      options: 'src/options/options.ts',
      'popup-style': 'src/popup/popup.css',
      'options-style': 'src/options/options.css',
      'typing-guard': 'src/content/typing-guard.ts',
      ...(target === 'chromium' ? { offscreen: 'src/offscreen/offscreen.ts' } : {}),
    },
    absWorkingDir: root,
    outdir: out,
    bundle: true,
    define: { __FIREFOX__: String(target === 'firefox') },
    format: 'iife',
    target: target === 'chromium' ? 'chrome121' : 'firefox142',
    // Readable output: store reviewers and curious users can see what runs.
    minify: false,
    // Drops the other browser's code, which `__FIREFOX__` makes unreachable.
    minifySyntax: true,
    charset: 'utf8',
    legalComments: 'none',
    logLevel: 'warning',
  };
  if (watch) await (await esbuild.context(options)).watch();
  else await esbuild.build(options);

  if (zip) {
    const file = path.join(root, 'dist', `tab-tender-${version}-${target}.zip`);
    if (existsSync(file)) await rm(file);
    // -X drops owner and timestamps extras, so the same source gives the same file list.
    execFileSync('zip', ['-qrX', file, '.'], { cwd: out });
    console.log(path.relative(root, file));
  }
}
console.log(watch ? 'Watching for changes…' : `Built ${version}: dist/chromium, dist/firefox`);
