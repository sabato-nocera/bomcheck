import { assessBom } from './index.js';
import { indexReferences } from './references.js';
import { asObject } from './text.js';
import type { CheckOptions, CheckResult, TrustedAuthor } from './types.js';

export interface CompanionFile { name: string; text: string }

// Assess direct document-level BOM-Links using only evidence supplied by the
// recipient. A filename or an arbitrary web URL does not establish identity.
export async function assessLinks(result: CheckResult, files: CompanionFile[], options: CheckOptions = {}, trusted?: TrustedAuthor) {
  if (!result.assessment?.linkedBoms.length) return;
  const byId = new Map<string, CompanionFile[]>();
  for (const file of files) {
    let doc;
    try { doc = asObject(JSON.parse(file.text.replace(/^\uFEFF/, ''))); } catch { continue; }
    if (typeof doc?.serialNumber !== 'string' || !doc.serialNumber.startsWith('urn:uuid:')) continue;
    const id = 'urn:cdx:' + doc.serialNumber.slice(9) + '/' + (doc.version ?? 1);
    if (!byId.has(id)) byId.set(id, []);
    byId.get(id)!.push(file);
  }
  const assessed = new Map<string, CheckResult>();
  const refSets = new Map<string, Set<string>>();
  result.assessment.linkedBoms = result.assessment.linkedBoms.map(({ path, url }) => ({ path, url, assessed: false }));
  for (const link of result.assessment.linkedBoms) {
    const hash = link.url.indexOf('#');
    const id = hash < 0 ? link.url : link.url.slice(0, hash);
    const matches = byId.get(id);
    if (!matches?.length) {
      link.detail = 'No unique document was supplied for this BOM-Link or URL. Reference unassessed.';
      continue;
    }
    if (matches.length > 1) {
      link.detail = 'Multiple supplied files claim this serial number and version. Identity is ambiguous.';
      continue;
    }
    const file = matches[0]!;
    let linked = assessed.get(id);
    if (!linked) {
      linked = await assessBom(file.text, { now: options.now }, trusted);
      assessed.set(id, linked);
    }
    link.file = file.name;
    if (hash >= 0 && linked.assessment) {
      if (!refSets.has(id)) {
        const document = JSON.parse(file.text.replace(/^\uFEFF/, ''));
        refSets.set(id, new Set(indexReferences(document).paths.keys()));
      }
      let ref: string;
      try { ref = decodeURIComponent(link.url.slice(hash + 1)); } catch { ref = ''; }
      if (!refSets.get(id)!.has(ref)) {
        link.detail = 'The supplied document does not contain the referenced bom-ref.';
        continue;
      }
    }
    link.assessed = !!linked.assessment;
    link.detail = linked.assessment ? 'Data Fields assessed in the supplied document.' : 'Supplied document failed the CycloneDX input checks.';
    if (linked.assessment) {
      link.fields = linked.assessment.fields;
      link.signature = linked.assessment.signature;
      link.target = linked.assessment.target?.name;
    }
  }
}
