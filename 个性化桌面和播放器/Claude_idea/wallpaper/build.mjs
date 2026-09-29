// Build: one IIFE bundle inlined into index.html, so the page works from file:// inside Wallpaper Engine
// (no ES modules, no fetch, no external assets). `--serve` rebuilds on change for a plain browser with the WE shim.
import * as esbuild from 'esbuild';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const serve = process.argv.includes('--serve');
const outDir = join(root, serve ? 'dev' : 'dist/metastable');

const options = {
  entryPoints: [join(root, 'src/main.ts')],
  bundle: true,
  format: 'iife',
  target: 'chrome120',
  write: false,
  minify: !serve,
  sourcemap: serve ? 'inline' : false,
  loader: { '.glsl': 'text' },
  define: { __DEV__: String(serve) },
  logLevel: 'warning',
};

function page(js) {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>经时不散 · Metastable</title>
<style>html,body{margin:0;height:100%;overflow:hidden;background:#0E1824}canvas{display:block;width:100%;height:100%}</style>
</head><body><canvas id="stage"></canvas>
<script>${js.replace(/<\/script/gi, '<\\/script')}</script>
</body></html>`;
}

function emit(result) {
  mkdirSync(outDir, { recursive: true });
  const js = result.outputFiles[0].text;
  writeFileSync(join(outDir, 'index.html'), page(js));
  if (!serve) writeFileSync(join(outDir, 'project.json'), readFileSync(join(root, 'project.template.json')));
  console.log(`built ${join(outDir, 'index.html')} (${(js.length / 1024).toFixed(1)} KB js)`);
}

// Review pages: self-contained single-file HTML in review/ (also publishable as an artifact).
async function buildReview(name) {
  const r = await esbuild.build({ ...options, entryPoints: [join(root, `src/review/${name}.ts`)], minify: false, sourcemap: false, define: { __DEV__: 'false' } });
  mkdirSync(join(root, 'review'), { recursive: true });
  const js = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  writeFileSync(join(root, 'review', `${name}.html`), `<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>review</title></head><body><script>${js}</script></body></html>\n`);
  console.log(`built review/${name}.html`);
}
if (process.argv.includes('--review')) { await buildReview('crane-review'); await buildReview('window-review'); process.exit(0); }

if (serve) {
  const ctx = await esbuild.context({ ...options, plugins: [{ name: 'emit', setup(b) { b.onEnd(r => { if (!r.errors.length) emit(r); }); } }] });
  await ctx.watch();
  const { port } = await ctx.serve({ servedir: outDir, host: '127.0.0.1', port: 5174 });
  console.log(`dev: http://127.0.0.1:${port}/  (watching)`);
} else {
  emit(await esbuild.build(options));
  if (!existsSync(join(outDir, 'project.json'))) throw new Error('project.json missing');
}
