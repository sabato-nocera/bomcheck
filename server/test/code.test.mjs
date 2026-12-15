// Tests for server/Code.gs, run in Node against the stand-in Google services in fake-google.mjs.
// Submissions are built with the page's own encoder (app/src/submit.ts) and the real checker,
// so the page and the service are tested against each other.
//
//   node --import tsx --test server/test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { FakeGoogle } from './fake-google.mjs';
import { checkBom, signBom, summarizeForStorage, BOMCHECK_VERSION, RULES_VERSION } from '../../packages/checker/src/index.ts';
import { generateSigningKey } from '../../packages/checker/src/signature.ts';
import { encodeEnvelope, encodeFile, normalizeGroup } from '../../app/src/submit.ts';

const EXAMPLE = readFileSync(new URL('../../examples/0-reference/R00-all-normal-choices.cdx.json', import.meta.url));
const sha = (b) => createHash('sha256').update(b).digest('hex');

/** A submission as the page builds it, for the given file and form values. */
async function payload({ group = 'BLUE_4', bytes = EXAMPLE, name = 'plant-monitor.cdx.json', form = {}, sign = true, clientId = randomUUID() } = {}) {
  const text = new TextDecoder().decode(bytes);
  let result = await checkBom(text, { bytes: bytes.length, sha256: sha(bytes) });
  let signed = null;
  if (sign && !result.stoppedAt) {
    const signedText = await signBom(JSON.parse(text), await generateSigningKey());
    signed = { text: signedText, sha256: sha(Buffer.from(signedText, 'utf8')) };
    result = await checkBom(signedText, { linesFrom: text });
  }
  return {
    clientId,
    group,
    form: { change: 'First check.', producedBy: 'llm', llm: 'ChatGPT', llmVersion: 'GPT-5', link: 'https://chatgpt.com/share/abc-123', conversation: 'You: write a CycloneDX 1.7 BOM\nChatGPT: Here it is …', ...form },
    file: await encodeFile(name, new Uint8Array(bytes), sha(bytes)),
    signed,
    notSigned: signed || result.stoppedAt ? (result.stoppedAt ? ['The file is not a valid JSON object, so it was not signed.'] : null) : null,
    result,
    summary: summarizeForStorage(result),
    tool: { name: 'bomcheck', version: BOMCHECK_VERSION, rules: RULES_VERSION, build: { commit: 'abc1234def', builtAt: '2026-12-15T10:00:00.000Z' } },
    summaryText: `File: ${name}\nStages: …\n`,
    checkedAt: new Date().toISOString(),
    ms: 42,
  };
}

function service({ groups = ['BLUE_4', 'red_2'] } = {}) {
  const g = new FakeGoogle();
  const ctx = g.load();
  ctx.setup();
  const index = [...g.sheets.values()][0];
  for (const id of groups) index.getSheetByName('Groups').appendRow([id, '']);
  const post = async (p, envelope) => {
    const env = envelope ?? (await encodeEnvelope(p));
    const out = ctx.doPost({ postData: { contents: typeof env === 'string' ? env : JSON.stringify(env), type: 'text/plain' } });
    assert.equal(out.mime, 'application/json');
    return JSON.parse(out.getContent());
  };
  return { g, ctx, index, post, rows: (name = 'Submissions') => index.getSheetByName(name).rows.slice(1) };
}

const files = (g, prefix) =>
  Object.keys(g.tree())
    .filter((k) => k.startsWith(prefix))
    .sort();

test('setup creates the folders and the index spreadsheet once', () => {
  const g = new FakeGoogle();
  const ctx = g.load();
  const first = ctx.setup();
  const second = ctx.setup();
  assert.deepEqual({ ...first }, { ...second });
  const tree = Object.keys(g.tree());
  assert.ok(tree.includes('bomcheck submissions/'));
  assert.ok(tree.includes('bomcheck demo submissions/'));
  assert.ok(tree.includes('bomcheck submissions/bomcheck submissions (index)'), 'the spreadsheet is moved into the study folder');
  const index = [...g.sheets.values()];
  assert.equal(index.length, 1);
  assert.deepEqual(
    index[0].getSheets().map((s) => s.getName()),
    ['Submissions', 'Demo', 'Groups'],
  );
  assert.equal(index[0].getSheetByName('Submissions').rows[0][0], 'Group');
  assert.equal(index[0].getSheetByName('Submissions').rows[0].length, 22);
  assert.equal(index[0].getSheetByName('Submissions').frozen, 1);
});

test('doGet reports whether the service is ready', () => {
  const g = new FakeGoogle();
  const ctx = g.load();
  assert.equal(JSON.parse(ctx.doGet().getContent()).ready, false);
  ctx.setup();
  assert.deepEqual(JSON.parse(ctx.doGet().getContent()), { ok: true, service: 'bomcheck-submissions', version: '3', ready: true });
});

test('a submission is stored as files in a per-group folder and as a row in the index', async () => {
  const { g, post, rows } = service();
  const p = await payload();
  const r = await post(p);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.group, 'BLUE_4');
  assert.equal(r.seq, 1);
  assert.equal(r.receipt, 'BLUE_4 #1');
  assert.match(r.receivedAtLocal, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);

  const stored = files(g, 'bomcheck submissions/BLUE_4/');
  const folder = stored.find((k) => k.endsWith('/') && k.includes('#001'));
  assert.match(folder, /^bomcheck submissions\/BLUE_4\/\d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d #001\/$/);
  const tree = g.tree();
  const at = (f) => tree[folder + f];
  const txt = (f) => at(f).toString('utf8');
  assert.deepEqual(
    stored.filter((k) => !k.endsWith('/')).map((k) => k.slice(folder.length)),
    ['bom-original_plant-monitor.cdx.json', 'bom-signed.cdx.json', 'change.txt', 'conversation-link.txt', 'conversation.txt', 'group.txt', 'llm-version.txt', 'llm.txt', 'produced-by.txt', 'result-summary.txt', 'result.json', 'submission.json'],
    'one file per field of the form',
  );
  assert.equal(txt('group.txt'), 'BLUE_4');
  assert.ok(at('bom-original_plant-monitor.cdx.json').equals(EXAMPLE), 'the original file is stored byte for byte');
  assert.equal(txt('bom-signed.cdx.json'), p.signed.text);
  assert.equal(txt('change.txt'), 'First check.');
  assert.equal(txt('produced-by.txt'), 'LLM');
  assert.equal(txt('llm.txt'), 'ChatGPT');
  assert.equal(txt('llm-version.txt'), 'GPT-5');
  assert.equal(txt('conversation-link.txt'), 'https://chatgpt.com/share/abc-123');
  assert.equal(txt('conversation.txt'), p.form.conversation);
  assert.deepEqual(JSON.parse(txt('result.json')), JSON.parse(JSON.stringify(p.result)));
  assert.match(txt('result-summary.txt'), /^bomcheck result for BLUE_4, submission #1\nReceived: \d{4}-\d\d-\d\d \d\d:\d\d:\d\d \(Europe\/Rome\)\n\nFile: plant-monitor\.cdx\.json\n/);
  const record = JSON.parse(txt('submission.json'));
  assert.equal(record.v, 2);
  assert.equal(record.group, 'BLUE_4');
  assert.equal(record.seq, 1);
  assert.equal(record.clientId, p.clientId);
  assert.deepEqual(record.form, { change: 'First check.', producedBy: 'llm', llm: 'ChatGPT', llmVersion: 'GPT-5', link: 'https://chatgpt.com/share/abc-123', conversationChars: p.form.conversation.length });
  assert.equal(record.file.sha256, sha(EXAMPLE));
  assert.equal(record.file.storedAs, 'bom-original_plant-monitor.cdx.json');
  assert.equal(record.signed.sha256, p.signed.sha256);
  assert.deepEqual(record.tool.build, { commit: 'abc1234def', builtAt: '2026-12-15T10:00:00.000Z' });
  assert.deepEqual(record.files, ['group.txt', 'bom-original_plant-monitor.cdx.json', 'bom-signed.cdx.json', 'change.txt', 'produced-by.txt', 'llm.txt', 'llm-version.txt', 'conversation-link.txt', 'conversation.txt', 'result.json', 'result-summary.txt', 'submission.json']);

  const [row] = rows();
  assert.equal(rows().length, 1);
  assert.deepEqual(row.slice(0, 2), ['BLUE_4', 1]);
  assert.equal(row[3], '3 · CISA fields checked');
  assert.equal(row[4], p.summary.compliant ? 'yes' : 'no');
  assert.equal(row[5], p.summary.compliance);
  assert.equal(row[6], p.summary.completeness);
  assert.equal(row[7], 'LLM');
  assert.equal(row[8], "'First check.");
  assert.equal(row[9], "'ChatGPT");
  assert.equal(row[10], "'GPT-5");
  assert.equal(row[11], "'https://chatgpt.com/share/abc-123");
  assert.equal(row[12], p.form.conversation.length);
  assert.equal(row[15], `'${sha(EXAMPLE)}`);
  assert.equal(row[16], 'yes');
  assert.equal(row[20], "'abc1234def (2026-12-15T10:00:00.000Z)");
  assert.match(row[21], /^=HYPERLINK\("https:\/\/drive\.google\.com\/drive\/folders\/id\d+","open"\)$/);
  assert.equal(row.length, 22);
});

test('group IDs are matched ignoring case, spaces, hyphens and leading zeros', async () => {
  const { post, rows } = service({ groups: [' blue_4 ', 'Red-2'] });
  for (const typed of ['blue 4', 'Blue-4', 'blue4', 'BLUE_04', 'red 2']) {
    const r = await post(await payload({ group: typed }));
    assert.equal(r.ok, true, `${typed}: ${JSON.stringify(r)}`);
  }
  assert.deepEqual(
    rows().map((r) => `${r[0]} #${r[1]}`),
    ['BLUE_4 #1', 'BLUE_4 #2', 'BLUE_4 #3', 'BLUE_4 #4', 'RED_2 #1'],
  );
  assert.equal(normalizeGroup('blue 04'), 'BLUE_4', 'the page uses the same rule');
});

test('an ID that is not in the Groups sheet is refused and nothing is stored', async () => {
  const { g, post, rows, index } = service();
  const r = await post(await payload({ group: 'GREEN_7' }));
  assert.equal(r.ok, false);
  assert.equal(r.code, 'unknown-group');
  assert.match(r.message, /"GREEN_7" is not a group ID of this course/);
  assert.equal(rows().length, 0);
  assert.equal(files(g, 'bomcheck submissions/GREEN_7').length, 0);
  // Adding the ID to the sheet is enough: no redeployment.
  index.getSheetByName('Groups').appendRow(['GREEN_7']);
  assert.equal((await post(await payload({ group: 'green_7' }))).seq, 1, 'numbering starts at 1: the refused attempt used no number');
});

test('every DEMO_N is always accepted and kept apart from the study data', async () => {
  const { g, post, rows } = service({ groups: ['DEMO_1'] });
  for (const typed of ['demo_0', 'DEMO_1', 'demo 2', 'DEMO_1']) {
    const r = await post(await payload({ group: typed }));
    assert.equal(r.ok, true, `${typed}: ${JSON.stringify(r)}`);
  }
  assert.equal(rows().length, 0, 'nothing in the study sheet, even for DEMO_1 listed in the Groups sheet');
  assert.deepEqual(
    rows('Demo').map((r) => `${r[0]} #${r[1]}`),
    ['DEMO_0 #1', 'DEMO_1 #1', 'DEMO_2 #1', 'DEMO_1 #2'],
  );
  for (const id of ['DEMO_0', 'DEMO_1', 'DEMO_2']) {
    assert.ok(files(g, `bomcheck demo submissions/${id}/`).length > 0);
    assert.equal(files(g, `bomcheck submissions/${id}`).length, 0);
  }
  const notDemo = await post(await payload({ group: 'DEMO' }));
  assert.equal(notDemo.code, 'unknown-group', 'DEMO without a number is not a demo');
});

test('a version edited by hand stores no LLM field, even if the page sent some', async () => {
  const { g, post, rows } = service();
  const r = await post(await payload({ form: { producedBy: 'manual', change: 'Fixed the hashes by hand because bomcheck flagged them.' } }));
  assert.equal(r.ok, true, JSON.stringify(r));
  const stored = files(g, 'bomcheck submissions/BLUE_4/');
  const folder = stored.find((k) => k.endsWith('#001/'));
  const names = stored.filter((k) => k.startsWith(folder) && !k.endsWith('/')).map((k) => k.slice(folder.length));
  assert.deepEqual(names.sort(), ['bom-original_plant-monitor.cdx.json', 'bom-signed.cdx.json', 'change.txt', 'group.txt', 'produced-by.txt', 'result-summary.txt', 'result.json', 'submission.json']);
  assert.equal(g.tree()[folder + 'produced-by.txt'].toString(), 'by hand');
  const record = JSON.parse(g.tree()[folder + 'submission.json'].toString());
  assert.deepEqual(record.form, { change: 'Fixed the hashes by hand because bomcheck flagged them.', producedBy: 'manual', llm: null, llmVersion: null, link: null, conversationChars: null });
  const [row] = rows();
  assert.equal(row[7], 'By hand');
  assert.deepEqual(row.slice(9, 13), ['', '', '', '']);
});

test('a version produced by the LLM needs the LLM, its version, the link and the conversation', async () => {
  const { post, rows } = service();
  for (const [form, re] of [
    [{ llm: '' }, /which LLM you used/],
    [{ llmVersion: '  ' }, /which version of the LLM/],
    [{ link: '' }, /link to the LLM conversation is missing/],
    [{ conversation: '  ' }, /conversation is missing/],
    [{ link: 'chatgpt.com/share/x' }, /must be a web address/],
    [{ link: 'javascript:alert(1)' }, /must be a web address/],
    [{ change: '' }, /what you changed since your previous check and why/],
    [{ producedBy: 'both' }, /by the LLM, or edited by hand/],
    [{ producedBy: 'hasOwnProperty' }, /by the LLM, or edited by hand/],
    [{ change: 'x'.repeat(1001) }, /longer than 1000/],
    [{ llm: 'x'.repeat(101) }, /longer than 100/],
  ]) {
    const r = await post(await payload({ form }));
    assert.equal(r.ok, false, JSON.stringify(form));
    assert.equal(r.code, 'invalid');
    assert.match(r.message, re);
  }
  assert.equal(rows().length, 0);
  assert.equal((await post(await payload({ form: { change: 'x'.repeat(1000) } }))).ok, true, '1000 characters are accepted');
});

test('size limits: 10 MB for the BOM, 10 MB for the conversation', async () => {
  const { post } = service();
  const big = Buffer.from(JSON.stringify({ bomFormat: 'CycloneDX', specVersion: '1.7', padding: 'x'.repeat(10 * 1024 * 1024) }));
  const r1 = await post(await payload({ bytes: big, sign: false }));
  assert.equal(r1.code, 'too-large');
  assert.match(r1.message, /BOM file is larger than 10 MB/);
  const r2 = await post(await payload({ form: { conversation: 'é'.repeat(5.1 * 1024 * 1024) } }));
  assert.equal(r2.code, 'too-large', 'the limit counts UTF-8 bytes, not characters');
  const r3 = await post(await payload({ form: { conversation: 'x'.repeat(10 * 1024 * 1024 - 10) } }));
  assert.equal(r3.ok, true, 'just under the limit is accepted');
});

test('files that stop at stage 1 or 2 are stored too, without a signed copy', async () => {
  const { g, post, rows } = service();
  const notJson = Buffer.from('{ "bomFormat": "CycloneDX", ');
  const r1 = await post(await payload({ bytes: notJson, name: 'broken.json' }));
  assert.equal(r1.ok, true, JSON.stringify(r1));
  const notCdx = Buffer.from(JSON.stringify({ bomFormat: 'CycloneDX', specVersion: '1.7', components: 'none' }));
  const r2 = await post(await payload({ bytes: notCdx, name: 'invalid.json' }));
  assert.equal(r2.ok, true);
  const [a, b] = rows();
  assert.equal(a[3], '1 · not valid JSON');
  assert.equal(b[3], '2 · not valid CycloneDX 1.7');
  assert.equal(a[4], '–');
  assert.equal(a[5], '');
  assert.equal(a[16], 'no');
  const stored = files(g, 'bomcheck submissions/BLUE_4/');
  assert.equal(stored.filter((k) => k.endsWith('bom-signed.cdx.json')).length, 0);
  assert.equal(stored.filter((k) => k.endsWith('bom-original_broken.json')).length, 1);
});

test('an original that is not UTF-8 text is stored byte for byte', async () => {
  const { g, post } = service();
  const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('{"bomFormat":"CycloneDX"}', 'utf16le')]);
  assert.equal((await post(await payload({ bytes: utf16, name: 'utf16.json' }))).ok, true);
  const key = Object.keys(g.tree()).find((k) => k.endsWith('bom-original_utf16.json'));
  assert.ok(g.tree()[key].equals(utf16));
});

test('a retry of the same submission returns the same receipt and stores nothing new', async () => {
  const { post, rows } = service();
  const p = await payload();
  const env = await encodeEnvelope(p);
  const first = await post(p, env);
  const again = await post(p, env);
  assert.equal(first.seq, 1);
  assert.equal(again.seq, 1);
  assert.equal(again.repeated, true);
  assert.equal(rows().length, 1);
  const next = await post(await payload());
  assert.equal(next.seq, 2, 'a new check gets the next number');
});

test('a failed save leaves no row, marks the folder, and a retry saves the submission', async () => {
  const { g, post, rows } = service();
  const p = await payload();
  const env = await encodeEnvelope(p);
  g.failNext('folder.createFile', 'Exception: Service error: Drive');
  const r = await post(p, env);
  assert.equal(r.ok, false);
  assert.equal(r.code, 'server-error');
  assert.match(r.message, /could not save the submission \(Exception: Service error: Drive\)/);
  assert.equal(rows().length, 0);
  assert.ok(files(g, 'bomcheck submissions/BLUE_4/').some((k) => k.endsWith('#001 (not saved)/')));
  const retry = await post(p, env);
  assert.equal(retry.ok, true);
  assert.equal(retry.seq, 2);
  assert.equal(rows().length, 1);

  g.failNext('sheet.appendRow');
  const p3 = await payload();
  const r3 = await post(p3);
  assert.equal(r3.ok, false);
  assert.equal(rows().length, 1, 'no row when the sheet fails');
  assert.ok(files(g, 'bomcheck submissions/BLUE_4/').some((k) => k.endsWith('#003 (not saved)/')));
});

test('busy: the lock is not available, or the same submission is still being saved', async () => {
  const { g, post, rows } = service();
  g.lockAvailable = false;
  const r = await post(await payload());
  assert.equal(r.code, 'busy');
  g.lockAvailable = true;
  const p = await payload();
  g.cache.set(`sub:${p.clientId}`, { value: 'pending', expires: Date.now() + 60000 });
  const r2 = await post(p);
  assert.equal(r2.code, 'busy');
  assert.match(r2.message, /still being saved/);
  assert.equal(rows().length, 0);
});

test('text typed by students cannot become a spreadsheet formula', async () => {
  const { post, rows } = service();
  await post(await payload({ form: { change: '=IMPORTRANGE("https://evil", "A1")', llm: '+cmd', llmVersion: '@SUM(1)' } }));
  const [row] = rows();
  assert.equal(row[8], `'=IMPORTRANGE("https://evil", "A1")`);
  assert.equal(row[9], "'+cmd");
  assert.equal(row[10], "'@SUM(1)");
});

test('damaged or foreign requests are refused with a clear code', async () => {
  const { post, rows } = service();
  const p = await payload();
  const bad = async (body) => post(null, body);
  assert.equal((await bad('not json')).code, 'invalid');
  assert.equal((await bad({ hello: 1 })).code, 'invalid');
  const old = await bad({ bomcheck: 'submission', v: 1, encoding: 'json', data: p });
  assert.equal(old.code, 'outdated', 'a page from before this version is told to reload');
  assert.match(old.message, /Reload the page/);
  assert.equal((await bad({ bomcheck: 'submission', v: 2, encoding: 'gzip+base64', data: '!!!' })).code, 'invalid');
  assert.equal((await bad({ bomcheck: 'submission', v: 2, encoding: 'gzip+base64', data: 'aGVsbG8=' })).code, 'invalid');
  const wrongHash = { ...p, clientId: randomUUID(), file: { ...p.file, sha256: '0'.repeat(64) } };
  assert.match((await post(wrongHash)).message, /damaged on the way/);
  const wrongSigned = { ...p, clientId: randomUUID(), signed: { ...p.signed, text: p.signed.text + ' ' } };
  assert.match((await post(wrongSigned)).message, /signed BOM was damaged/);
  assert.equal((await post({ ...p, clientId: 'x' })).code, 'invalid');
  assert.equal((await post({ ...p, clientId: randomUUID(), result: null })).code, 'invalid');
  const empty = JSON.parse(service().ctx.doPost({}).getContent());
  assert.equal(empty.code, 'invalid');
  assert.equal(rows().length, 0);
});

test('a plain JSON envelope (browsers without compression) is accepted', async () => {
  const { g, post } = service();
  const p = await payload();
  p.file = { ...p.file, encoding: 'base64', data: EXAMPLE.toString('base64') };
  const r = await post(p, { bomcheck: 'submission', v: 2, encoding: 'json', data: p });
  assert.equal(r.ok, true, JSON.stringify(r));
  const key = Object.keys(g.tree()).find((k) => k.endsWith('bom-original_plant-monitor.cdx.json'));
  assert.ok(g.tree()[key].equals(EXAMPLE));
});

test('unsafe file names are made safe; numbers keep counting past 999', async () => {
  const { g, post } = service();
  await post(await payload({ name: '../../evil:name?.json' }));
  assert.ok(Object.keys(g.tree()).some((k) => k.endsWith('/bom-original_.._.._evil_name_.json')));
  g.properties.set('SEQ:BLUE_4', '999');
  const r = await post(await payload());
  assert.equal(r.seq, 1000);
  assert.ok(files(g, 'bomcheck submissions/BLUE_4/').some((k) => k.endsWith('#1000/')));
});

test('after an update of the script, the sheets get the new header row by themselves', async () => {
  const { post, index, ctx } = service();
  const sheet = index.getSheetByName('Submissions');
  const oldHeader = ['Group', 'Submission', 'Received', 'Stage reached', 'Compliant', 'CISA compliance', 'Information completeness', 'Produced by', 'Change since previous check', 'LLM and model', 'Conversation link', 'Conversation (characters)', 'BOM file', 'BOM size (bytes)', 'BOM SHA-256', 'Signed by bomcheck', 'Signed BOM SHA-256', 'bomcheck version', 'Rules', 'Build', 'Folder'];
  sheet.rows[0] = [...oldHeader];
  index.getSheetByName('Demo').rows[0] = [...oldHeader];
  await post(await payload());
  assert.equal(sheet.rows[0].length, 22);
  assert.deepEqual(sheet.rows[0].slice(7, 13), ['Produced by', 'What changed and why', 'LLM', 'LLM version', 'Conversation link', 'Conversation (characters)']);
  ctx.setup();
  assert.deepEqual(index.getSheetByName('Demo').rows[0], sheet.rows[0], 'setup refreshes the Demo sheet too');
});
