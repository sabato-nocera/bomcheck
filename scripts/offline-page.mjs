// The Vite worker is inlined as a Blob. Embed the remaining two assets so the
// course handout can open directly from disk without a server or installation.
import { readFile, writeFile } from 'node:fs/promises';
const dist = new URL('../app/dist/', import.meta.url);
let html = await readFile(new URL('index.html', dist), 'utf8');
const script = html.match(/<script\b[^>]*\bsrc="([^"]+)"[^>]*><\/script>/);
const css = html.match(/<link\b[^>]*\bhref="([^"]+\.css)"[^>]*>/);
if (!script || !css) throw new Error('Expected one application script and stylesheet.');
const js = await readFile(new URL(script[1], dist), 'utf8');
const styles = await readFile(new URL(css[1], dist), 'utf8');
html = html.replace(script[0], () => '<script type="module">' + js.replace(/<\/script/gi, '<\\/script') + '</script>');
html = html.replace(css[0], () => '<style>' + styles + '</style>');
await writeFile(new URL('../bomcheck.html', import.meta.url), html);
