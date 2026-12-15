// A local stand-in for the deployed Apps Script web app, for developing and testing the page
// without a Google account. It runs server/Code.gs against the fake Google services in
// test/fake-google.mjs and answers the way script.google.com does: a POST to /exec is answered
// with a redirect to a second address (another origin, like script.googleusercontent.com),
// which returns the JSON.
//
//   node --import tsx server/dev-server.mjs [--port 4180] [--groups BLUE_4,RED_2] [--data .dev-data]
//
// Then set "submitUrl": "http://127.0.0.1:4180/exec" in app/public/config.json (do not commit it).
// With --data, the fake Drive and the index sheets are written to that folder after each save.
//
// For tests, POST /control with JSON {"fail": "<op>"} makes the next matching operation throw
// (op: "folder.createFile", "sheet.appendRow", "http500", "drop"; add "times": n for n requests),
// {"delay": ms} delays the next answer, {"respond": <JSON or text>} answers the next POST with that
// content instead of running the script, and {"lock": false} makes the
// service busy. GET /state returns the stored tree and the sheets.
import { createServer } from 'node:http';
import { rmSync } from 'node:fs';
import { FakeGoogle } from './test/fake-google.mjs';

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .join(' ')
    .split(/\s*--/)
    .filter(Boolean)
    .map((a) => {
      const [k, ...v] = a.trim().split(/\s+/);
      return [k, v.join(' ') || 'true'];
    }),
);
const PORT = Number(args.port || 4180);
const ECHO_PORT = PORT + 1;
const groups = (args.groups || 'BLUE_4,RED_2').split(',').map((s) => s.trim()).filter(Boolean);

const g = new FakeGoogle();
const ctx = g.load();
ctx.setup();
const index = [...g.sheets.values()][0];
for (const id of groups) index.getSheetByName('Groups').appendRow([id]);
if (args.data) rmSync(args.data, { recursive: true, force: true });

const pending = new Map();
let next = 1;
const special = { http500: 0, drop: 0, delay: 0, respond: [] };

const cors = { 'Access-Control-Allow-Origin': '*' };
const read = (req) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });

function redirect(res, output) {
  const id = String(next++);
  pending.set(id, output.getContent());
  res.writeHead(302, { ...cors, Location: `http://localhost:${ECHO_PORT}/macros/echo?id=${id}` });
  res.end();
}

const main = createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  try {
    if (url.pathname === '/exec' && req.method === 'GET') return redirect(res, ctx.doGet());
    if (url.pathname === '/exec' && req.method === 'POST') {
      const body = await read(req);
      if (special.delay > 0) {
        const ms = special.delay;
        special.delay = 0;
        await new Promise((r) => setTimeout(r, ms));
      }
      if (special.respond.length) {
        const content = special.respond.shift();
        return redirect(res, { getContent: () => (typeof content === 'string' ? content : JSON.stringify(content)) });
      }
      if (special.drop > 0) {
        special.drop--;
        ctx.doPost({ postData: { contents: body, type: req.headers['content-type'] } });
        res.socket.destroy(); // saved, but the answer is lost
        return;
      }
      if (special.http500 > 0) {
        special.http500--;
        res.writeHead(500, cors);
        return res.end('<html>Internal error</html>');
      }
      const out = ctx.doPost({ postData: { contents: body, type: req.headers['content-type'], length: body.length } });
      if (args.data) g.dump(args.data);
      return redirect(res, out);
    }
    if (url.pathname === '/control' && req.method === 'POST') {
      const c = JSON.parse((await read(req)) || '{}');
      if (c.fail === 'http500' || c.fail === 'drop') special[c.fail] += Number(c.times || 1);
      else if (c.fail) g.failNext(c.fail);
      if (typeof c.lock === 'boolean') g.lockAvailable = c.lock;
      if (typeof c.delay === 'number') special.delay = c.delay;
      if (c.respond !== undefined) special.respond.push(c.respond);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end('{"ok":true}');
    }
    if (url.pathname === '/state') {
      const tree = Object.fromEntries(Object.entries(g.tree()).map(([k, v]) => [k, v === null ? null : v.toString('base64')]));
      const sheets = Object.fromEntries(index.getSheets().map((s) => [s.getName(), s.rows]));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ tree, sheets, cache: [...g.cache.keys()] }));
    }
    res.writeHead(404, cors);
    res.end('not found');
  } catch (e) {
    res.writeHead(500, cors);
    res.end(String(e));
  }
});

const echo = createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${ECHO_PORT}`);
  const body = pending.get(url.searchParams.get('id') || '');
  if (body === undefined) {
    res.writeHead(404, cors);
    return res.end('expired');
  }
  pending.delete(url.searchParams.get('id'));
  res.writeHead(200, { ...cors, 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
});

main.listen(PORT, '127.0.0.1', () => echo.listen(ECHO_PORT, () => console.log(`bomcheck dev storage: http://127.0.0.1:${PORT}/exec (groups: ${groups.join(', ')}, plus DEMO_0)`)));
