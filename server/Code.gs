/**
 * bomcheck submission service: a Google Apps Script web app that stores every submission made
 * on the bomcheck page in Google Drive, and lists it in a spreadsheet.
 *
 * Setup and updates: see server/SETUP.md in the bomcheck repository.
 *
 * What is stored, per submission (one folder per group, one sub-folder per submission), one file
 * per field of the form:
 *   group.txt               the group ID
 *   bom-original_<name>     the BOM file exactly as the students selected it
 *   bom-signed.cdx.json     the BOM as signed by bomcheck (absent if it could not be signed)
 *   change.txt              what the students changed since their previous check, and why
 *   produced-by.txt         "LLM" or "by hand"
 *   llm.txt                 ┐
 *   llm-version.txt         │ only for versions produced by the LLM
 *   conversation-link.txt   │
 *   conversation.txt        ┘
 *   result.json             bomcheck's full result
 *   result-summary.txt      the result as the students saw it, in plain text
 *   submission.json         all of the above in one file for scripts (the BOMs, the conversation
 *                           and the result by file name), with hashes, the server's time and the
 *                           submission number, and bomcheck's version, rules and build
 * and one row in the "Submissions" sheet of the index spreadsheet. The row is written last, so
 * a folder without a row was not saved completely (its name ends in "(not saved)").
 *
 * Nothing else is recorded: no IP addresses, no browser details, no page events.
 *
 * Valid group IDs are read from column A of the "Groups" sheet (written COLOR_N, e.g. BLUE_4).
 * Every DEMO_N (DEMO_0, DEMO_1, ...) is always accepted as a demo: it is stored in a separate
 * folder and in the "Demo" sheet, so that it never mixes with the study data.
 */

var SERVICE_VERSION = '3';
/** The submission format the page sends (envelope "v"). */
var FORMAT_VERSION = 2;
var MAX_BOM_BYTES = 10 * 1024 * 1024;
var MAX_CONVERSATION_BYTES = 10 * 1024 * 1024;
/** Upper bound for the whole request as received (compressed, base64), as a safety net. */
var MAX_REQUEST_CHARS = 30 * 1024 * 1024;
var MAX_CHANGE_CHARS = 1000;
var MAX_LLM_CHARS = 100;
var MAX_SUMMARY_CHARS = 1024 * 1024;
var MAX_LINK_CHARS = 2000;
var LOCK_WAIT_MS = 30000;

var STUDY_FOLDER_NAME = 'bomcheck submissions';
var DEMO_FOLDER_NAME = 'bomcheck demo submissions';
var INDEX_NAME = 'bomcheck submissions (index)';
var SHEET_SUBMISSIONS = 'Submissions';
var SHEET_DEMO = 'Demo';
var SHEET_GROUPS = 'Groups';

var COLUMNS = [
  'Group',
  'Submission',
  'Received',
  'Stage reached',
  'Compliant',
  'CISA compliance',
  'Information completeness',
  'Produced by',
  'What changed and why',
  'LLM',
  'LLM version',
  'Conversation link',
  'Conversation (characters)',
  'BOM file',
  'BOM size (bytes)',
  'BOM SHA-256',
  'Signed by bomcheck',
  'Signed BOM SHA-256',
  'bomcheck version',
  'Rules',
  'Build',
  'Folder',
];

var PRODUCED_BY = { llm: 'LLM', manual: 'by hand' };

// ------------------------------------------------------------------ entry points

/**
 * Run once from the Apps Script editor (select "setup", click Run). Creates the two folders and
 * the index spreadsheet in your Drive, or finds them again, and writes their links to the log.
 */
function setup() {
  var s = storage_();
  ensureHeader_(s.index.getSheetByName(SHEET_SUBMISSIONS) || ensureSheet_(s.index, SHEET_SUBMISSIONS, COLUMNS), COLUMNS);
  ensureHeader_(s.index.getSheetByName(SHEET_DEMO) || ensureSheet_(s.index, SHEET_DEMO, COLUMNS), COLUMNS);
  Logger.log('Study submissions folder: ' + s.study.getUrl());
  Logger.log('Demo submissions folder:  ' + s.demo.getUrl());
  Logger.log('Index spreadsheet:        ' + s.index.getUrl());
  Logger.log('Group IDs currently accepted: ' + (knownGroups_(s.index).list.join(', ') || '(none yet: add them to the Groups sheet)'));
  return { study: s.study.getUrl(), demo: s.demo.getUrl(), index: s.index.getUrl() };
}

/** Opening the web app's address in a browser shows whether the service is ready. */
function doGet() {
  var props = PropertiesService.getScriptProperties();
  return json_({ ok: true, service: 'bomcheck-submissions', version: SERVICE_VERSION, ready: !!props.getProperty('INDEX_ID') });
}

/** One submission from the bomcheck page. Always answers with JSON: a receipt, or an error. */
function doPost(e) {
  try {
    return json_(handleSubmission_(e));
  } catch (err) {
    var code = err && err.code ? err.code : 'server-error';
    var message = code === 'server-error' ? 'The course server could not save the submission (' + String(err && err.message ? err.message : err).slice(0, 300) + ').' : err.message;
    if (code === 'server-error') Logger.log('Error: ' + (err && err.stack ? err.stack : err));
    return json_({ ok: false, code: code, message: message });
  }
}

// ------------------------------------------------------------------ the submission

function handleSubmission_(e) {
  if (!e || !e.postData || typeof e.postData.contents !== 'string' || !e.postData.contents) {
    throw error_('invalid', 'The request is empty.');
  }
  var raw = e.postData.contents;
  if (raw.length > MAX_REQUEST_CHARS) throw error_('too-large', 'The submission is too large.');
  var envelope = parseJson_(raw, 'The request is not a bomcheck submission.');
  if (!envelope || envelope.bomcheck !== 'submission') throw error_('invalid', 'The request is not a bomcheck submission.');
  if (envelope.v !== FORMAT_VERSION) {
    throw error_('outdated', 'This page is an older version of bomcheck than the course server expects. Reload the page (Ctrl+Shift+R, or Cmd+Shift+R on a Mac) and submit again.');
  }
  var p = decodeEnvelope_(envelope);
  var sub = validate_(p);

  var s = storage_();
  var groups = knownGroups_(s.index);
  var group = normalizeGroup_(p.group);
  var isDemo = isDemo_(group);
  if (!isDemo && !groups.set[group]) {
    throw error_('unknown-group', '"' + String(p.group).slice(0, 50) + '" is not a group ID of this course. Check your group\'s colour and number (written like BLUE_4), then submit again.');
  }

  // Reserve a number, unless this exact submission was already saved (a retry after a lost answer).
  var cache = CacheService.getScriptCache();
  var cacheKey = 'sub:' + sub.clientId;
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS)) throw error_('busy', 'The course server is busy. Wait a moment, then try again.');
  var seq;
  var groupFolder;
  try {
    var prior = cache.get(cacheKey);
    if (prior === 'pending') throw error_('busy', 'This submission is still being saved. Wait a few seconds, then try again.');
    if (prior) {
      var again = JSON.parse(prior);
      again.repeated = true;
      return again;
    }
    var props = PropertiesService.getScriptProperties();
    var seqKey = 'SEQ:' + group;
    seq = Number(props.getProperty(seqKey) || '0') + 1;
    props.setProperty(seqKey, String(seq));
    groupFolder = childFolder_(isDemo ? s.demo : s.study, group);
    cache.put(cacheKey, 'pending', 600);
  } finally {
    lock.releaseLock();
  }

  var now = new Date();
  var tz = Session.getScriptTimeZone() || 'Etc/UTC';
  var local = Utilities.formatDate(now, tz, 'yyyy-MM-dd HH:mm:ss');
  var folder = groupFolder.createFolder(Utilities.formatDate(now, tz, 'yyyy-MM-dd HH.mm.ss') + ' #' + pad3_(seq));
  var receipt = { ok: true, group: group, seq: seq, receipt: group + ' #' + seq, receivedAt: now.toISOString(), receivedAtLocal: local, timeZone: tz };
  try {
    var files = [];
    var put = function (name, text, type) {
      folder.createFile(textBlob_(text, type || 'text/plain', name));
      files.push(name);
    };
    put('group.txt', group);
    var originalName = 'bom-original_' + safeName_(sub.file.name);
    folder.createFile(sub.file.blob.setName(originalName));
    files.push(originalName);
    if (sub.signed) put('bom-signed.cdx.json', sub.signed.text, 'application/json');
    put('change.txt', sub.form.change);
    put('produced-by.txt', PRODUCED_BY[sub.form.producedBy]);
    if (sub.form.producedBy === 'llm') {
      put('llm.txt', sub.form.llm);
      put('llm-version.txt', sub.form.llmVersion);
      put('conversation-link.txt', sub.form.link);
      put('conversation.txt', sub.form.conversation);
    }
    put('result.json', JSON.stringify(p.result, null, 2), 'application/json');
    put('result-summary.txt', 'bomcheck result for ' + group + ', submission #' + seq + '\nReceived: ' + local + ' (' + tz + ')\n\n' + sub.summaryText);
    var isLlm = sub.form.producedBy === 'llm';
    var record = {
      format: 'bomcheck-submission-record',
      v: 2,
      group: group,
      seq: seq,
      receivedAt: receipt.receivedAt,
      receivedAtLocal: local,
      timeZone: tz,
      clientId: sub.clientId,
      typedGroup: String(p.group),
      checkedAt: p.checkedAt || null,
      checkMs: typeof p.ms === 'number' ? p.ms : null,
      form: {
        change: sub.form.change,
        producedBy: sub.form.producedBy,
        llm: isLlm ? sub.form.llm : null,
        llmVersion: isLlm ? sub.form.llmVersion : null,
        link: isLlm ? sub.form.link : null,
        conversationChars: isLlm ? sub.form.conversation.length : null,
      },
      file: { name: sub.file.name, bytes: sub.file.bytes, sha256: sub.file.sha256, storedAs: originalName },
      signed: sub.signed ? { bytes: sub.signed.bytes, sha256: sub.signed.sha256, storedAs: 'bom-signed.cdx.json' } : null,
      notSigned: Array.isArray(p.notSigned) ? p.notSigned : null,
      tool: p.tool || null,
      summary: p.summary || null,
      service: { name: 'bomcheck-submissions', version: SERVICE_VERSION },
      files: files.concat(['submission.json']),
    };
    folder.createFile(textBlob_(JSON.stringify(record, null, 2), 'application/json', 'submission.json'));

    var summary = p.summary || {};
    var stage = summary.stoppedAt === 'json' ? '1 · not valid JSON' : summary.stoppedAt === 'standard' ? '2 · not valid CycloneDX 1.7' : '3 · CISA fields checked';
    var tool = p.tool || {};
    var build = tool.build || {};
    var sheet = s.index.getSheetByName(isDemo ? SHEET_DEMO : SHEET_SUBMISSIONS) || ensureSheet_(s.index, isDemo ? SHEET_DEMO : SHEET_SUBMISSIONS, COLUMNS);
    ensureHeader_(sheet, COLUMNS);
    sheet.appendRow([
      group,
      seq,
      local,
      stage,
      summary.stoppedAt ? '–' : summary.compliant ? 'yes' : 'no',
      typeof summary.compliance === 'number' ? summary.compliance : '',
      typeof summary.completeness === 'number' ? summary.completeness : '',
      sub.form.producedBy === 'llm' ? 'LLM' : 'By hand',
      text_(sub.form.change),
      isLlm ? text_(sub.form.llm) : '',
      isLlm ? text_(sub.form.llmVersion) : '',
      isLlm ? text_(sub.form.link) : '',
      isLlm ? sub.form.conversation.length : '',
      text_(sub.file.name),
      sub.file.bytes,
      text_(sub.file.sha256),
      sub.signed ? 'yes' : 'no',
      sub.signed ? text_(sub.signed.sha256) : '',
      text_(tool.version || ''),
      text_(tool.rules || ''),
      text_(build.commit ? String(build.commit).slice(0, 12) + (build.builtAt ? ' (' + build.builtAt + ')' : '') : ''),
      '=HYPERLINK("' + folder.getUrl() + '","open")',
    ]);
  } catch (err) {
    cache.remove(cacheKey);
    try {
      folder.setName(folder.getName() + ' (not saved)');
    } catch (ignored) {}
    throw err;
  }
  cache.put(cacheKey, JSON.stringify(receipt), 21600);
  return receipt;
}

/** The payload inside the envelope: gzip-compressed JSON in base64, or plain JSON. */
function decodeEnvelope_(envelope) {
  if (envelope.encoding === 'gzip+base64' && typeof envelope.data === 'string') {
    var text;
    try {
      text = Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(envelope.data), 'application/x-gzip')).getDataAsString('UTF-8');
    } catch (err) {
      throw error_('invalid', 'The submission could not be decompressed.');
    }
    return parseJson_(text, 'The submission is not valid JSON.');
  }
  if (envelope.encoding === 'json' && envelope.data && typeof envelope.data === 'object') return envelope.data;
  throw error_('invalid', 'The submission uses an unknown encoding.');
}

/** Checks the payload and returns the parts to store. Errors are worded for students. */
function validate_(p) {
  if (!p || typeof p !== 'object') throw error_('invalid', 'The submission is empty.');
  var clientId = String(p.clientId || '');
  if (!/^[A-Za-z0-9-]{8,100}$/.test(clientId)) throw error_('invalid', 'The submission has no valid identifier.');
  if (typeof p.group !== 'string' || !p.group.trim()) throw error_('invalid', 'The group ID is missing.');
  if (p.group.length > 50) throw error_('unknown-group', 'The group ID is too long. Write it like BLUE_4.');

  var f = p.form || {};
  var change = typeof f.change === 'string' ? f.change.trim() : '';
  if (!change) throw error_('invalid', 'Say what you changed since your previous check and why (or that this is your first check).');
  if (change.length > MAX_CHANGE_CHARS) throw error_('invalid', 'The description of the change is longer than ' + MAX_CHANGE_CHARS + ' characters.');
  var producedBy = f.producedBy;
  if (!PRODUCED_BY.hasOwnProperty(producedBy)) throw error_('invalid', 'Say how this version was produced: by the LLM, or edited by hand.');
  // The LLM fields belong only to versions produced by the LLM; for a hand edit they are ignored.
  var llm = '';
  var llmVersion = '';
  var link = '';
  var conversation = '';
  if (producedBy === 'llm') {
    llm = typeof f.llm === 'string' ? f.llm.trim() : '';
    llmVersion = typeof f.llmVersion === 'string' ? f.llmVersion.trim() : '';
    link = typeof f.link === 'string' ? f.link.trim() : '';
    conversation = typeof f.conversation === 'string' ? f.conversation : '';
    if (!llm) throw error_('invalid', 'Say which LLM you used.');
    if (llm.length > MAX_LLM_CHARS) throw error_('invalid', 'The name of the LLM is longer than ' + MAX_LLM_CHARS + ' characters.');
    if (!llmVersion) throw error_('invalid', 'Say which version of the LLM you used.');
    if (llmVersion.length > MAX_LLM_CHARS) throw error_('invalid', 'The LLM version is longer than ' + MAX_LLM_CHARS + ' characters.');
    if (!link) throw error_('invalid', 'The link to the LLM conversation is missing.');
    if (link.length > MAX_LINK_CHARS || !/^https?:\/\/\S+$/i.test(link)) throw error_('invalid', 'The link to the LLM conversation must be a web address starting with https://.');
    if (!conversation.trim()) throw error_('invalid', 'The LLM conversation is missing.');
    if (utf8Length_(conversation) > MAX_CONVERSATION_BYTES) throw error_('too-large', 'The conversation is larger than ' + mb_(MAX_CONVERSATION_BYTES) + '.');
  }
  var summaryText = typeof p.summaryText === 'string' ? p.summaryText.slice(0, MAX_SUMMARY_CHARS) : '';

  var file = p.file || {};
  if (typeof file.name !== 'string' || !file.name || typeof file.data !== 'string' || !/^[0-9a-f]{64}$/.test(String(file.sha256))) {
    throw error_('invalid', 'The BOM file is missing from the submission.');
  }
  var bytes;
  try {
    var decoded = Utilities.base64Decode(file.data);
    if (file.encoding === 'gzip+base64') bytes = Utilities.ungzip(Utilities.newBlob(decoded, 'application/x-gzip')).getBytes();
    else if (file.encoding === 'base64') bytes = decoded;
    else throw new Error('encoding');
  } catch (err) {
    throw error_('invalid', 'The BOM file in the submission could not be read.');
  }
  if (bytes.length > MAX_BOM_BYTES) throw error_('too-large', 'The BOM file is larger than ' + mb_(MAX_BOM_BYTES) + '.');
  var sha = hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes));
  if (sha !== file.sha256 || bytes.length !== file.bytes) throw error_('invalid', 'The BOM file was damaged on the way to the server. Try again.');
  var blob = Utilities.newBlob(bytes, /\.json$/i.test(file.name) ? 'application/json' : 'application/octet-stream', 'original');

  var signed = null;
  if (p.signed) {
    if (typeof p.signed.text !== 'string' || !/^[0-9a-f]{64}$/.test(String(p.signed.sha256))) throw error_('invalid', 'The signed BOM in the submission is incomplete.');
    var signedSha = hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, p.signed.text, Utilities.Charset.UTF_8));
    if (signedSha !== p.signed.sha256) throw error_('invalid', 'The signed BOM was damaged on the way to the server. Try again.');
    signed = { text: p.signed.text, sha256: signedSha, bytes: utf8Length_(p.signed.text) };
  }
  if (!p.result || typeof p.result !== 'object') throw error_('invalid', 'The result of the check is missing from the submission.');

  return {
    clientId: clientId,
    form: { change: change, producedBy: producedBy, llm: llm, llmVersion: llmVersion, link: link, conversation: conversation },
    summaryText: summaryText,
    file: { name: file.name.slice(0, 255), bytes: bytes.length, sha256: sha, blob: blob },
    signed: signed,
  };
}

// ------------------------------------------------------------------ storage

/** The study folder, the demo folder and the index spreadsheet, created on first use. */
function storage_() {
  var props = PropertiesService.getScriptProperties();
  var study = folderById_(props.getProperty('STUDY_FOLDER_ID'));
  if (!study) {
    study = DriveApp.createFolder(STUDY_FOLDER_NAME);
    props.setProperty('STUDY_FOLDER_ID', study.getId());
  }
  var demo = folderById_(props.getProperty('DEMO_FOLDER_ID'));
  if (!demo) {
    demo = DriveApp.createFolder(DEMO_FOLDER_NAME);
    props.setProperty('DEMO_FOLDER_ID', demo.getId());
  }
  var index = null;
  var indexId = props.getProperty('INDEX_ID');
  if (indexId) {
    try {
      index = SpreadsheetApp.openById(indexId);
    } catch (err) {
      index = null;
    }
  }
  if (!index) {
    index = SpreadsheetApp.create(INDEX_NAME);
    DriveApp.getFileById(index.getId()).moveTo(study);
    var first = index.getSheets()[0];
    first.setName(SHEET_SUBMISSIONS);
    writeHeader_(first, COLUMNS);
    ensureSheet_(index, SHEET_DEMO, COLUMNS);
    ensureSheet_(index, SHEET_GROUPS, ['Group ID (COLOR_N, e.g. BLUE_4)', 'Notes (not read by bomcheck)']);
    props.setProperty('INDEX_ID', index.getId());
  }
  return { study: study, demo: demo, index: index };
}

function folderById_(id) {
  if (!id) return null;
  try {
    var f = DriveApp.getFolderById(id);
    return f.isTrashed() ? null : f;
  } catch (err) {
    return null;
  }
}

function childFolder_(parent, name) {
  var it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

function ensureSheet_(ss, name, header) {
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    writeHeader_(sheet, header);
  }
  return sheet;
}

function writeHeader_(sheet, header) {
  sheet.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold');
  sheet.setFrozenRows(1);
}

/** DEMO_0, DEMO_1, ...: always accepted, stored apart from the study data. */
function isDemo_(group) {
  return /^DEMO_\d+$/.test(group);
}

/** Rewrites the header row when the columns changed (for example after an update of this script). */
function ensureHeader_(sheet, header) {
  var current = sheet.getRange(1, 1, 1, header.length).getValues()[0];
  for (var i = 0; i < header.length; i++) {
    if (current[i] !== header[i]) {
      writeHeader_(sheet, header);
      return;
    }
  }
}

/** Group IDs from column A of the Groups sheet, normalized. */
function knownGroups_(index) {
  var sheet = index.getSheetByName(SHEET_GROUPS) || ensureSheet_(index, SHEET_GROUPS, ['Group ID (COLOR_N, e.g. BLUE_4)', 'Notes (not read by bomcheck)']);
  var last = sheet.getLastRow();
  var set = {};
  var list = [];
  if (last >= 2) {
    var values = sheet.getRange(2, 1, last - 1, 1).getValues();
    for (var i = 0; i < values.length; i++) {
      var id = normalizeGroup_(String(values[i][0]));
      if (id && !set[id]) {
        set[id] = true;
        list.push(id);
      }
    }
  }
  return { set: set, list: list };
}

// ------------------------------------------------------------------ helpers

/** "blue 4", "Blue-4", "BLUE_04" and "blue4" all become BLUE_4. */
function normalizeGroup_(s) {
  var t = String(s || '')
    .trim()
    .toUpperCase()
    .replace(/[\s\-]+/g, '_')
    .replace(/_+/g, '_');
  var m = /^([A-ZÀ-Þ]+)_?0*(\d+)$/.exec(t);
  return m ? m[1] + '_' + m[2] : t;
}

function error_(code, message) {
  var e = new Error(message);
  e.code = code;
  return e;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function parseJson_(text, message) {
  try {
    return JSON.parse(text);
  } catch (err) {
    throw error_('invalid', message);
  }
}

function textBlob_(text, type, name) {
  return Utilities.newBlob('', type, name).setDataFromString(text, 'UTF-8');
}

/** A value the spreadsheet must show as typed: never a formula, number or date. */
function text_(v) {
  var s = String(v === null || v === undefined ? '' : v);
  return s ? "'" + s : '';
}

function hex_(bytes) {
  var out = '';
  for (var i = 0; i < bytes.length; i++) out += ((bytes[i] + 256) % 256).toString(16).padStart(2, '0');
  return out;
}

function utf8Length_(s) {
  var n = 0;
  for (var i = 0; i < s.length; i++) {
    var c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}

function safeName_(name) {
  var s = String(name || '')
    .replace(/[\\\/:*?"<>|\u0000-\u001f]+/g, '_')
    .trim()
    .slice(0, 120);
  return s || 'bom.json';
}

function pad3_(n) {
  return ('00' + n).slice(-Math.max(3, String(n).length));
}

function mb_(bytes) {
  return Math.round(bytes / 1024 / 1024) + ' MB';
}
