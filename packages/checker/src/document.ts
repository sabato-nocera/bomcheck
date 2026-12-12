// Document-level CISA 2026 data fields: SBOM Author, SBOM Author Signature, SBOM Data Format
// Name and Version, SBOM Generation Context, SBOM Timestamp, SBOM Tool Name and Version,
// SBOM Version. Ported from sbom-tools (MIT) and sbomqs (Apache-2.0); see NOTICE.
import type { DocumentElementId, SignatureInfo } from './types.js';
import type { Built } from './field.js';
import { asArray, asObject, asString, isBlank, q } from './text.js';
import { best, empty, invalid, missing, result, textState } from './field.js';
import { DOCUMENT_LABELS, REQUIRED_SPEC_VERSION } from './meta.js';
import { shortFingerprint, verifyBomSignature } from './signature.js';

export { DOCUMENT_LABELS, REQUIRED_SPEC_VERSION };


// RFC 3339 date-time (the profile of RFC 9557 the CycloneDX schema accepts).
const RFC3339 =
  /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])[Tt]([01]\d|2[0-3]):[0-5]\d:([0-5]\d|60)(\.\d+)?([Zz]|[+-]([01]\d|2[0-3]):[0-5]\d)$/;

interface Tool {
  name?: string;
  version?: string;
  path: string;
  form: string;
}

function tools(meta: Record<string, unknown> | undefined): { list: Tool[]; present: boolean; empty: boolean } {
  const raw = meta?.tools;
  if (raw === undefined) return { list: [], present: false, empty: false };
  const list: Tool[] = [];
  if (Array.isArray(raw)) {
    raw.forEach((t, i) => {
      const o = asObject(t);
      list.push({ name: asString(o?.name), version: asString(o?.version), path: `metadata.tools[${i}]`, form: 'tools(legacy array)' });
    });
  } else {
    const o = asObject(raw);
    for (const key of ['components', 'services'] as const) {
      asArray(o?.[key])?.forEach((t, i) => {
        const to = asObject(t);
        list.push({ name: asString(to?.name), version: asString(to?.version), path: `metadata.tools.${key}[${i}]`, form: `tools.${key}` });
      });
    }
  }
  return { list, present: true, empty: list.length === 0 };
}

export function checkDocument(
  bom: Record<string, unknown>,
  now: Date,
  signature: Built,
): { fields: Record<DocumentElementId, Built> } {
  const meta = asObject(bom.metadata);
  const L = DOCUMENT_LABELS;

  // SBOM Author: the entity operating the tool, not the tool itself.
  const authorCands: Built[] = [];
  asArray(meta?.authors)?.forEach((a, i) => {
    const o = asObject(a);
    const p = `metadata.authors[${i}]`;
    if (o?.name !== undefined) authorCands.push(textState(L.sbomAuthor, `${p}.name`, o.name, 'metadata.authors'));
    else if (o && !isBlank(o)) authorCands.push(invalid(L.sbomAuthor, p, a, 'the author has no name', 'author-without-name'));
    else authorCands.push(empty(L.sbomAuthor, p, a));
  });
  if (Array.isArray(meta?.authors) && meta.authors.length === 0) authorCands.push(empty(L.sbomAuthor, 'metadata.authors', []));
  const manufacturer = asObject(meta?.manufacturer);
  if (meta?.manufacturer !== undefined) {
    if (!manufacturer || isBlank(manufacturer)) authorCands.push(empty(L.sbomAuthor, 'metadata.manufacturer', meta.manufacturer));
    else if (manufacturer.name !== undefined) authorCands.push(textState(L.sbomAuthor, 'metadata.manufacturer.name', manufacturer.name, 'metadata.manufacturer'));
    else authorCands.push(invalid(L.sbomAuthor, 'metadata.manufacturer', manufacturer, 'the manufacturer has no name', 'manufacturer-without-name'));
  }
  let author = best(authorCands);
  if (author && author.state === 'asserted') {
    author.form = [...new Set(authorCands.filter((x) => x.state === 'asserted').map((x) => x.form))].join('+');
  }
  if (author) {
    for (const x of authorCands) if (x !== author && x.state !== 'asserted') author.messages.push(...x.messages);
  } else {
    const t = tools(meta);
    const sentence = t.list.length
      ? 'Only tools are named in metadata.tools; no person or organization in metadata.authors or metadata.manufacturer.'
      : asObject(meta?.supplier)
        ? 'Only metadata.supplier is given; no person or organization in metadata.authors or metadata.manufacturer.'
        : 'Neither metadata.authors nor metadata.manufacturer is present.';
    author = missing(L.sbomAuthor, 'metadata.authors', t.list.length ? 'tools-only' : 'absent', sentence);
  }

  // SBOM Data Format Name / Version.
  const bomFormat = bom.bomFormat;
  const formatName =
    bomFormat === undefined
      ? missing(L.dataFormatName, 'bomFormat')
      : bomFormat === 'CycloneDX'
        ? result('asserted', 'bomFormat', 'bomFormat', [], bomFormat)
        : invalid(L.dataFormatName, 'bomFormat', bomFormat, `${q(bomFormat)} is not "CycloneDX"`);
  const specVersion = bom.specVersion;
  const formatVersion =
    specVersion === undefined
      ? missing(L.dataFormatVersion, 'specVersion')
      : specVersion === REQUIRED_SPEC_VERSION
        ? result('asserted', 'specVersion', 'specVersion', [], specVersion)
        : invalid(L.dataFormatVersion, 'specVersion', specVersion, `${q(specVersion)} is not ${REQUIRED_SPEC_VERSION}, the CycloneDX version bomcheck accepts`);

  // SBOM Generation Context: metadata.lifecycles.
  let generation: Built;
  const lifecycles = meta?.lifecycles;
  if (lifecycles === undefined) generation = missing(L.generationContext, 'metadata.lifecycles');
  else if (!Array.isArray(lifecycles)) generation = invalid(L.generationContext, 'metadata.lifecycles', lifecycles, 'lifecycles is not a list');
  else if (lifecycles.length === 0) generation = empty(L.generationContext, 'metadata.lifecycles', lifecycles);
  else {
    const cands: Built[] = lifecycles.map((lc, i) => {
      const o = asObject(lc);
      const p = `metadata.lifecycles[${i}]`;
      if (o?.phase !== undefined) return textState(L.generationContext, `${p}.phase`, o.phase, 'phase');
      if (o?.name !== undefined) return textState(L.generationContext, `${p}.name`, o.name, 'custom-phase');
      return empty(L.generationContext, p, lc);
    });
    generation = best(cands)!;
    const phases = cands.filter((x) => x.state === 'asserted').map((x) => x.value);
    if (generation.state === 'asserted') generation.value = phases.join(', ');
  }

  // SBOM Timestamp.
  let timestamp: Built;
  const ts = meta?.timestamp;
  if (ts === undefined) timestamp = missing(L.timestamp, 'metadata.timestamp');
  else if (typeof ts !== 'string') timestamp = invalid(L.timestamp, 'metadata.timestamp', ts, 'the timestamp is not text');
  else if (isBlank(ts)) timestamp = empty(L.timestamp, 'metadata.timestamp', ts);
  else if (!RFC3339.test(ts.trim()) || Number.isNaN(Date.parse(ts))) {
    timestamp = invalid(L.timestamp, 'metadata.timestamp', ts, `${q(ts)} is not an RFC 3339 date-time with a time zone`);
  } else if (Date.parse(ts) > now.getTime() + 10 * 60 * 1000) {
    timestamp = invalid(L.timestamp, 'metadata.timestamp', ts, `${q(ts)} is in the future`, 'future');
  } else timestamp = result('asserted', 'timestamp', 'metadata.timestamp', [], ts);

  // SBOM Tool Name / Version.
  const t = tools(meta);
  let toolName: Built;
  let toolVersion: Built;
  if (!t.present) {
    toolName = missing(L.toolName, 'metadata.tools');
    toolVersion = missing(L.toolVersion, 'metadata.tools');
  } else if (t.empty) {
    toolName = empty(L.toolName, 'metadata.tools', meta?.tools);
    toolVersion = empty(L.toolVersion, 'metadata.tools', meta?.tools);
  } else {
    const names = t.list.map((x) =>
      x.name === undefined ? missing(L.toolName, `${x.path}.name`) : textState(L.toolName, `${x.path}.name`, x.name, x.form),
    );
    toolName = best(names)!;
    if (toolName.state === 'asserted') toolName.value = names.filter((x) => x.state === 'asserted').map((x) => x.value).join(', ');
    for (const x of names) if (x !== toolName && x.state !== 'asserted') toolName.messages.push(...x.messages);
    const named = t.list.filter((x, i) => names[i]!.state === 'asserted');
    const versions = (named.length ? named : t.list).map((x) =>
      x.version === undefined
        ? missing(L.toolVersion, `${x.path}.version`, 'absent', `${x.name ? `the tool "${x.name}"` : x.path} has no version.`)
        : textState(L.toolVersion, `${x.path}.version`, x.version, 'version', 'version'),
    );
    toolVersion = best(versions)!;
    for (const x of versions) if (x !== toolVersion && x.state !== 'asserted') toolVersion.messages.push(...x.messages);
  }

  // SBOM Version: bom.version (CycloneDX) or a serial number (CISA allows RFC 9562 identifiers).
  let sbomVersion: Built;
  const v = bom.version;
  const serial = asString(bom.serialNumber);
  const serialOk = !!serial && /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(serial);
  const versionOk = typeof v === 'number' && Number.isInteger(v) && v >= 1;
  if (versionOk || serialOk) {
    sbomVersion = result('asserted', [versionOk ? 'version' : '', serialOk ? 'serialNumber' : ''].filter(Boolean).join('+'), versionOk ? 'version' : 'serialNumber', [], versionOk ? v : serial);
    if (v !== undefined && !versionOk) sbomVersion.messages.push(`${L.sbomVersion}: ${q(v)} at version is not an integer of at least 1.`);
    if (serial !== undefined && !serialOk) sbomVersion.messages.push(`${L.sbomVersion}: ${q(serial)} at serialNumber is not a urn:uuid.`);
  } else if (v !== undefined) {
    sbomVersion = invalid(L.sbomVersion, 'version', v, 'the BOM version is not an integer of at least 1');
  } else if (serial !== undefined) {
    sbomVersion = invalid(L.sbomVersion, 'serialNumber', serial, 'the serial number is not a urn:uuid');
  } else {
    sbomVersion = missing(L.sbomVersion, 'version', 'absent', 'Neither version nor serialNumber is present.');
  }

  const fields: Record<DocumentElementId, Built> = {
    sbomAuthor: author,
    sbomAuthorSignature: signature,
    dataFormatName: formatName,
    dataFormatVersion: formatVersion,
    generationContext: generation,
    timestamp: timestamp,
    toolName: toolName,
    toolVersion: toolVersion,
    sbomVersion: sbomVersion,
  };
  return { fields };
}

/**
 * SBOM Author Signature: the top-level JSF signature of the BOM. It passes only when every
 * signature uses an approved algorithm, carries its public key or certificate, and verifies.
 */
export async function checkSignature(bom: Record<string, unknown>): Promise<{ field: Built; info: SignatureInfo | null }> {
  const L = DOCUMENT_LABELS.sbomAuthorSignature;
  if (bom.signature === undefined) {
    return { field: missing(L, 'signature', 'absent', 'There is no signature object at the top level of the BOM.'), info: null };
  }
  const sig = asObject(bom.signature);
  if (!sig || isBlank(sig) || (Array.isArray(sig.signers) && sig.signers.length === 0) || (Array.isArray(sig.chain) && sig.chain.length === 0)) {
    return { field: empty(L, 'signature', bom.signature), info: null };
  }
  const report = await verifyBomSignature(bom);
  const info: SignatureInfo = {
    form: report.form,
    signers: report.checks.map((c) => ({
      ok: c.ok,
      verifiable: c.verifiable,
      algorithm: c.algorithm,
      fingerprint: c.fingerprint,
      subject: c.subject,
      problem: c.problem,
    })),
  };
  const where = (i: number) => (report.form === 'single' ? 'signature' : `signature.${report.form}[${i}]`);
  const describeKey = (c: (typeof report.checks)[number]) =>
    [c.algorithm, c.fingerprint ? `key ${shortFingerprint(c.fingerprint)}` : '', c.subject ? `certificate ${c.subject}` : ''].filter(Boolean).join(' · ');
  const failed = report.checks.map((c, i) => ({ c, i })).filter(({ c }) => !c.ok);
  if (failed.length === 0) {
    const form = report.form === 'single' ? 'jsf:verified' : `jsf:${report.form}:verified`;
    return { field: result('asserted', form, 'signature', [], report.checks.map(describeKey).join('; ')), info };
  }
  const first = failed[0]!;
  const msg = (c: (typeof report.checks)[number], i: number) => `${L} at ${where(i)}: ${c.problem ?? 'the signature is not valid'}.`;
  const out = result('invalid', first.c.verifiable ? 'jsf:invalid' : 'jsf:not-verifiable', where(first.i), failed.map(({ c, i }) => msg(c, i)));
  const val = report.checks.map(describeKey).filter(Boolean).join('; ');
  if (val) out.value = val;
  return { field: out, info };
}
