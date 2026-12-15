// Explanations shown next to each CISA 2026 element: the CISA text (quoted verbatim from the
// 2026 Minimum Elements for a Software Bill of Materials, TLP:CLEAR), what bomcheck accepts,
// where the value goes in CycloneDX 1.7 JSON, and a small example.
import type { ElementId } from './types.js';

export const CISA_DOCUMENT = {
  title: '2026 Minimum Elements for a Software Bill of Materials (SBOM)',
  url: 'https://www.ic3.gov/CSA/2026/260729.pdf',
};

const CDX = 'https://cyclonedx.org/docs/1.7/json/#';

export interface ElementGuide {
  /** CISA text, verbatim: the definition and the sentences that say what to record. */
  cisa: { page: number; definition: string; text: string[] };
  /** What bomcheck accepts, in plain words. */
  accepts: string[];
  /** How to say that the value is unknown, when CycloneDX allows it. */
  unknown?: string;
  /** Where the value goes in a CycloneDX 1.7 JSON file. */
  where: string[];
  /** A minimal valid fragment. */
  example: string;
  links: { label: string; url: string }[];
}

const SENTINEL = 'Write NOASSERTION (or UNKNOWN) as the value; CISA counts an explicitly unknown value as satisfied. If you know the value but choose not to disclose it, write WITHHELD instead (a bomcheck convention: CycloneDX has no standard value for it).';

export const GUIDE: Record<ElementId, ElementGuide> = {
  // ------------------------------------------------------------------ document level
  sbomAuthor: {
    cisa: {
      page: 8,
      definition: 'The name of the entity that creates the SBOM data for the target component.',
      text: [
        'This element captures the entity operating the tool to generate the SBOM, not the tool itself.',
        'Inputs for this field should use full names and should not use acronyms (unless the official name of the entity that generated the SBOM includes an acronym).',
      ],
    },
    accepts: [
      'The name of a person or organization in metadata.authors[].name, or the organization in metadata.manufacturer.name.',
      'A tool in metadata.tools or a supplier in metadata.supplier is not an author.',
    ],
    unknown: SENTINEL,
    where: ['metadata.authors[].name', 'metadata.manufacturer.name'],
    example: '"metadata": {\n  "authors": [{ "name": "Team Thermo" }]\n}',
    links: [{ label: 'CycloneDX: metadata.authors', url: `${CDX}metadata_authors` }],
  },
  sbomAuthorSignature: {
    cisa: {
      page: 8,
      definition: 'A digital signature attributable to the SBOM author.',
      text: [
        'The SBOM Author Signature element provides assurance that the claimed signatory signed the information and that the information was not modified after signature generation.',
        'Digital signatures should use a signature algorithm approved for secure use, according to regulations or recommendations from relevant authorities, such as the U.S. National Institute of Standards and Technology (NIST) Digital Signature Standard (DSS), the International Organization for Standardization (ISO)/International Electrotechnical Commission (IEC) 14888-4:2024, or the European Union Agency for Cybersecurity (ENISA) Agreed Cryptographic Mechanisms.',
      ],
    },
    accepts: [
      'A signature object at the top level of the BOM, in the JSON Signature Format (JSF) CycloneDX uses. Signatures on single components do not count.',
      'An approved algorithm (NIST FIPS 186-5): RS256/384/512 or PS256/384/512 with a key of at least 2048 bits, ES256/384/512, Ed25519 or Ed448. HS256/384/512 are not digital signatures.',
      'The public key (publicKey) or the signing certificate (certificatePath) inside the signature, so that anyone can verify it. A keyId alone cannot be verified.',
      'The signature must verify: if anything in the BOM changes after signing, it fails.',
      'bomcheck signs every BOM you submit that is valid CycloneDX 1.7 (ES256, with the public key embedded), and stores the signed copy with your submission. Any signature already in the file is replaced.',
    ],
    where: ['signature (top level, next to bomFormat and metadata)'],
    example: '"signature": {\n  "algorithm": "ES256",\n  "publicKey": { "kty": "EC", "crv": "P-256", "x": "…", "y": "…" },\n  "value": "…"\n}',
    links: [
      { label: 'CycloneDX: signature', url: `${CDX}signature` },
      { label: 'JSON Signature Format (JSF)', url: 'https://cyberphone.github.io/doc/security/jsf.html' },
    ],
  },
  dataFormatName: {
    cisa: {
      page: 9,
      definition: 'The name of the data format used to represent the SBOM data.',
      text: ['The SBOM Data Format Name element identifies the data format used to generate and consume the SBOM.'],
    },
    accepts: ['bomFormat with the value "CycloneDX".'],
    where: ['bomFormat'],
    example: '"bomFormat": "CycloneDX"',
    links: [{ label: 'CycloneDX: bomFormat', url: `${CDX}bomFormat` }],
  },
  dataFormatVersion: {
    cisa: {
      page: 9,
      definition: 'Identifier designated by the SBOM data format to specify the version of the data format.',
      text: ['Versions declared to be deprecated by the organizations maintaining the data format should not be used.'],
    },
    accepts: ['specVersion "1.7" (bomcheck checks CycloneDX 1.7).'],
    where: ['specVersion'],
    example: '"specVersion": "1.7"',
    links: [{ label: 'CycloneDX: specVersion', url: `${CDX}specVersion` }],
  },
  generationContext: {
    cisa: {
      page: 9,
      definition: 'The relative software lifecycle phase and data available at the time the SBOM author generated the SBOM.',
      text: [
        'General software lifecycle references such as “before build,” “build,” and “after build,” as well as more specific identifiers, can satisfy this element.',
      ],
    },
    accepts: [
      'At least one entry in metadata.lifecycles: a phase (design, pre-build, build, post-build, operations, discovery, decommission) or a named custom phase.',
    ],
    unknown: 'Write the entry with "name" instead of "phase": { "name": "NOASSERTION" } (or WITHHELD, if you choose not to disclose it). "phase" accepts only the seven CycloneDX phases, so "phase": "NOASSERTION" is not valid CycloneDX.',
    where: ['metadata.lifecycles[].phase', 'metadata.lifecycles[].name'],
    example: '"metadata": {\n  "lifecycles": [{ "phase": "build" }]\n}',
    links: [{ label: 'CycloneDX: metadata.lifecycles', url: `${CDX}metadata_lifecycles` }],
  },
  timestamp: {
    cisa: {
      page: 9,
      definition: 'Record of the date and time of the most recent update to the SBOM data.',
      text: ['Each version of an SBOM will have a new timestamp. The content of this field should adhere to RFC 9557.'],
    },
    accepts: ['A date and time with a time zone (RFC 3339, the profile of RFC 9557 CycloneDX uses), not in the future. Update it at every change.'],
    where: ['metadata.timestamp'],
    example: '"metadata": {\n  "timestamp": "2026-12-12T13:52:00+01:00"\n}',
    links: [{ label: 'CycloneDX: metadata.timestamp', url: `${CDX}metadata_timestamp` }],
  },
  toolName: {
    cisa: {
      page: 9,
      definition: 'The name of the tool used by the SBOM author to generate or amend the SBOM.',
      text: ['Inputs for this field should use full names and should not use acronyms (unless the tool’s official name includes an acronym).'],
    },
    accepts: ['The name of at least one tool in metadata.tools.components[] (or metadata.tools.services[]). If you edited the BOM by hand, name the editor you used.'],
    unknown: SENTINEL,
    where: ['metadata.tools.components[].name'],
    example: '"metadata": {\n  "tools": { "components": [{ "type": "application", "name": "cdxgen", "version": "12.1.0" }] }\n}',
    links: [{ label: 'CycloneDX: metadata.tools', url: `${CDX}metadata_tools` }],
  },
  toolVersion: {
    cisa: {
      page: 10,
      definition: 'Identifier for the version of the tool identified in the SBOM Tool Name element.',
      text: ['If no version identifier is available, the SBOM author should indicate that the information is unknown.'],
    },
    accepts: ['The version of the named tool, in the same metadata.tools entry.'],
    unknown: SENTINEL,
    where: ['metadata.tools.components[].version'],
    example: '{ "type": "application", "name": "cdxgen", "version": "12.1.0" }',
    links: [{ label: 'CycloneDX: metadata.tools', url: `${CDX}metadata_tools` }],
  },
  sbomVersion: {
    cisa: {
      page: 10,
      definition:
        'Identifier designated by the SBOM author to specify a change in the SBOM document from a previously identified version or to indicate that it is the first version.',
      text: [
        'If using an identifier such as a serial number to differentiate between versions of an SBOM, use of the identifier should conform to relevant standards (for example, RFC 9562 for unique identifiers).',
      ],
    },
    accepts: ['version: an integer of at least 1, increased at every change; or serialNumber: a urn:uuid (RFC 9562).'],
    where: ['version', 'serialNumber'],
    example: '"serialNumber": "urn:uuid:3e671687-395b-41f5-a30f-a58921a69b79",\n"version": 1',
    links: [
      { label: 'CycloneDX: version', url: `${CDX}version` },
      { label: 'CycloneDX: serialNumber', url: `${CDX}serialNumber` },
    ],
  },

  // ------------------------------------------------------------------ component level
  producer: {
    cisa: {
      page: 10,
      definition: 'The name of an entity that creates, defines, and identifies components.',
      text: [
        'Only one organization should be identified as the component producer for a given component.',
        'If there is no clear indication of component producer, the SBOM author should explicitly indicate that the component is of unknown provenance to acknowledge the lack of traceability.',
      ],
    },
    accepts: [
      'The organization that made the component in manufacturer.name, or the people in authors[].name.',
      'A supplier (supplier) is not the producer: CISA replaced “Supplier Name” because distributors made it ambiguous.',
    ],
    unknown: SENTINEL,
    where: ['components[].manufacturer.name', 'components[].authors[].name'],
    example: '"manufacturer": { "name": "Trusted Firmware" }',
    links: [{ label: 'CycloneDX: component manufacturer', url: `${CDX}components_items_manufacturer` }],
  },
  name: {
    cisa: {
      page: 12,
      definition: 'The name assigned by the component producer to a software component.',
      text: ['Inputs for this field should use full names and should not use acronyms (unless the component’s official name includes an acronym).'],
    },
    accepts: ['A real name in name (not a placeholder such as "TBD").'],
    where: ['components[].name'],
    example: '"name": "mbedtls"',
    links: [{ label: 'CycloneDX: component name', url: `${CDX}components_items_name` }],
  },
  version: {
    cisa: {
      page: 13,
      definition:
        'Identifier used by the component producer to specify a change in a software component from a previously identified version or to indicate that it is the first version.',
      text: ['If the component producer does not provide a version, then the SBOM author should indicate that the information is unknown.'],
    },
    accepts: ['A version in version. A range (versionRange) or a placeholder such as "latest" is not a version.'],
    unknown: SENTINEL,
    where: ['components[].version'],
    example: '"version": "3.6.2"',
    links: [{ label: 'CycloneDX: component version', url: `${CDX}components_items_version` }],
  },
  identifiers: {
    cisa: {
      page: 12,
      definition: 'Identifiers used to identify a component or serve as a look-up key for relevant databases.',
      text: [
        'The Component Identifiers element contains at least one software identifier associated with the target component.',
        'This field should use common software identifiers, such as Common Platform Enumeration (CPE) and Package-URL (PURL). This field may also include universally unique identifiers (UUID), organization-specific identifiers, commit hashes, and intrinsic identifiers such as OmniBOR and Software Hash Identifier (SWHID).',
      ],
    },
    accepts: [
      'At least one valid identifier: purl, cpe (2.2 or 2.3), swid.tagId, omniborId[], swhid[], or a commit hash (40 or 64 hexadecimal digits) in pedigree.commits[].uid.',
      'For hardware, CycloneDX’s own device properties: cdx:device:sku, cdx:device:serialNumber or cdx:device:gs1:*.',
      'CycloneDX has no field for a UUID or an organization-specific identifier, so bomcheck cannot recognise those.',
    ],
    where: ['components[].purl', 'components[].cpe', 'components[].swid.tagId', 'components[].omniborId[]', 'components[].swhid[]', 'components[].pedigree.commits[].uid'],
    example: '"purl": "pkg:github/mbed-tls/mbedtls@3.6.2"',
    links: [
      { label: 'CycloneDX: purl', url: `${CDX}components_items_purl` },
      { label: 'PURL specification', url: 'https://github.com/package-url/purl-spec' },
    ],
  },
  hashValue: {
    cisa: {
      page: 11,
      definition: 'The output generated from applying a cryptographic hash algorithm to an executable component artifact.',
      text: [
        'The Component Hash Value element contains an American Standard Code for Information Interchange (ASCII), hexadecimal encoded value that is the result of providing the executable component artifact as input to a cryptographic hash algorithm.',
        'If the SBOM author does not have access to the executable component artifact, then the SBOM author should indicate the value is unknown.',
      ],
    },
    accepts: [
      'A hexadecimal digest of the right length for its algorithm in hashes[].content (64 digits for SHA-256).',
      'A made-up digest (all zeros, a repeated pattern) counts as a placeholder.',
      'A component with no hashes key at all fails: CISA asks you to say explicitly that the value is unknown.',
    ],
    unknown:
      'Write an empty list: "hashes": []. CycloneDX accepts only hexadecimal digests, so NOASSERTION cannot be written here; the empty list is how bomcheck reads “unknown” (e.g. hardware, or software whose executable you do not have). Hash Algorithm is then unknown too.',
    where: ['components[].hashes[].content'],
    example: '"hashes": [\n  { "alg": "SHA-256", "content": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08" }\n]',
    links: [{ label: 'CycloneDX: component hashes', url: `${CDX}components_items_hashes` }],
  },
  hashAlgorithm: {
    cisa: {
      page: 11,
      definition: 'The cryptographic algorithm used to compute the Component Hash Value of the software component.',
      text: [
        'The SBOM author should identify the algorithm using Internet Assigned Numbers Authority (IANA) Hash Function Textual Names. The algorithm should be approved by a relevant authority, such as NIST.',
      ],
    },
    accepts: ['The algorithm of a valid hash in hashes[].alg, and it must be NIST-approved: SHA-256, SHA-384, SHA-512, SHA3-256, SHA3-384 or SHA3-512. MD5 and SHA-1 are not approved.'],
    unknown: 'When the hash is unknown ("hashes": []), the algorithm is unknown too: nothing more to write.',
    where: ['components[].hashes[].alg'],
    example: '{ "alg": "SHA-256", "content": "…" }',
    links: [{ label: 'CycloneDX: component hashes', url: `${CDX}components_items_hashes` }],
  },
  license: {
    cisa: {
      page: 12,
      definition: 'The identifier(s) for the license(s) under which the software component is available.',
      text: [
        'When possible, the SBOM author should convey this information in a machine-processable fashion, such as by using System Package Data eXchange (SPDX) license identifiers. If no identifier is available, the contents should indicate through other means where the full license details are available, such as via a URL.',
        'If the SBOM author is not aware of the license information, then the SBOM author should indicate that license information is unknown.',
      ],
    },
    accepts: [
      'An SPDX identifier in licenses[].license.id (e.g. "MIT") or an SPDX expression in licenses[].expression (e.g. "Apache-2.0 OR GPL-2.0-or-later").',
      'A licence without an SPDX identifier: its name together with a url (or the licence text). A bare name such as "MIT License" says neither, so it is invalid.',
    ],
    unknown: 'Write NOASSERTION as the licence name, { "license": { "name": "NOASSERTION" } }, or as the expression; or WITHHELD if you know the licence but choose not to disclose it (a bomcheck convention). Not as the id: "id" accepts only SPDX identifiers, so { "id": "NOASSERTION" } is not valid CycloneDX.',
    where: ['components[].licenses[].license.id', 'components[].licenses[].expression', 'components[].licenses[].license.name + url'],
    example: '"licenses": [{ "license": { "id": "MIT" } }]',
    links: [
      { label: 'CycloneDX: component licenses', url: `${CDX}components_items_licenses` },
      { label: 'SPDX License List', url: 'https://spdx.org/licenses/' },
    ],
  },
  dependencies: {
    cisa: {
      page: 11,
      definition: 'The relationship between two components, where one component is necessary for the operation of the other.',
      text: [
        'This information specifies the relationship between the target component and one of its subcomponents and supports the capability to build a dependency graph.',
      ],
    },
    accepts: [
      'The component has a bom-ref and an entry in dependencies (its dependsOn may be empty when it depends on nothing), or another component lists it in dependsOn.',
      'Dependencies not yet known: list the component in compositions with an aggregate other than "complete" (e.g. "unknown").',
    ],
    unknown: 'Add a compositions entry with "aggregate": "unknown" listing the component’s bom-ref under dependencies.',
    where: ['components[].bom-ref', 'dependencies[].ref', 'dependencies[].dependsOn[]'],
    example: '"dependencies": [\n  { "ref": "fw", "dependsOn": ["mbedtls"] },\n  { "ref": "mbedtls", "dependsOn": [] }\n]',
    links: [{ label: 'CycloneDX: dependencies', url: `${CDX}dependencies` }],
  },
};
