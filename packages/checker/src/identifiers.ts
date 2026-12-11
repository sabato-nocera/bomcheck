// Identifier syntax checks: PURL (ECMA-427), CPE 2.3 / 2.2 (NISTIR 7695), SWHID, OmniBOR.
import { PackageURL } from 'packageurl-js';

export interface PurlCheck {
  ok: boolean;
  error?: string;
  type?: string;
  name?: string;
  version?: string;
}

export function checkPurl(value: string): PurlCheck {
  try {
    const p = PackageURL.fromString(value.trim());
    return { ok: true, type: p.type, name: p.name, version: p.version ?? undefined };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message.replace(/^Invalid purl:\s*/i, '') : String(e) };
  }
}

// CPE 2.3 formatted string binding, as given in the official CPE 2.3 schema (NISTIR 7695).
const CPE23 =
  /^cpe:2\.3:[aho*-](:(((\?*|\*?)([a-zA-Z0-9\-._]|(\\[\\*?!"#$%&'()+,/:;<=>@[\]^`{|}~]))+(\?*|\*?))|[*-])){5}(:(([a-zA-Z]{2,3}(-([a-zA-Z]{2}|[0-9]{3}))?)|[*-]))(:(((\?*|\*?)([a-zA-Z0-9\-._]|(\\[\\*?!"#$%&'()+,/:;<=>@[\]^`{|}~]))+(\?*|\*?))|[*-])){4}$/;
// CPE 2.2 URI binding.
const CPE22 = /^[cC][pP][eE]:\/[AHOaho]?(:[A-Za-z0-9._\-~%]*){0,6}$/;

export interface CpeCheck {
  ok: boolean;
  binding?: '2.3' | '2.2';
  /** a = application, h = hardware, o = operating system */
  part?: string;
}

export function checkCpe(value: string): CpeCheck {
  const v = value.trim();
  if (CPE23.test(v)) return { ok: true, binding: '2.3', part: v.split(':')[2]?.toLowerCase() };
  if (CPE22.test(v)) {
    const part = v.slice(5, 6).toLowerCase();
    return { ok: true, binding: '2.2', part: /[aho]/.test(part) ? part : undefined };
  }
  return { ok: false };
}

/** The CPE part expected for a CycloneDX component type, when there is a clear one. */
export function expectedCpePart(type: string | undefined): string | undefined {
  switch (type) {
    case 'device':
      return 'h';
    case 'operating-system':
      return 'o';
    case 'application':
    case 'framework':
    case 'library':
    case 'container':
    case 'platform':
    case 'firmware':
    case 'device-driver':
    case 'file':
      return 'a';
    default:
      return undefined;
  }
}

export function checkSwhid(value: string): boolean {
  return /^swh:1:(cnt|dir|rel|rev|snp):[0-9a-f]{40}(;.*)?$/.test(value.trim());
}

export function checkOmnibor(value: string): boolean {
  return /^gitoid:(blob|tree|commit|tag):sha(1|256):[a-f0-9]+$/.test(value.trim());
}

/** Official CycloneDX device properties that identify a hardware part (cdx:device taxonomy). */
export function isDeviceIdentifierProperty(name: string): boolean {
  const n = name.trim();
  return n === 'cdx:device:sku' || n === 'cdx:device:serialNumber' || n.startsWith('cdx:device:gs1:');
}

export const PART_NUMBER_PROPERTY = 'bomcheck:part-number';
