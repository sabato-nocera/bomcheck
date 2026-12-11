# Nine checks with an answer key

Extract the ZIP and open **bomcheck.html** in the parent directory. Choose a numbered BOM, enter a short note and click **Check**. The first two screens to read are the summary and **SBOM Metadata**. Click a component under **Components** for field-level evidence. Select optional key and companion files only in their labelled inputs.

The examples use a fictional product, an illustrative public key and synthetic component hashes. The trust record is for this exercise. In actual assessments, obtain an author’s public key through an independent trusted channel.

| BOM | Optional evidence | Expected finding |
|---|---|---|
| 01 unsigned | None | Target is temperature-controller. SBOM Author Signature is missing. The other 24 observations have asserted values. Sensor-reader has an explicit empty dependency list. |
| 02 signed | First run without a key, then select demo-trusted-author.json | Both runs verify the signature. Only the second establishes attribution to Thermal Systems Lab. All 25 observations then have asserted values. |
| 03 modified after signing | Demo author key | A component name changed after signing. Schema validation succeeds. Signature verification fails and attribution remains open. |
| 04 no target | None | Target component is unidentified. Sensor-reader still receives its eight Component Data findings. |
| 05 disclosures | None | On sensor-reader, Component License is unknown, Component Version is withheld with a reason, and Component Producer is missing. The summary shows 1 unknown, 1 withheld, and 2 missing. The second omission is the document signature. |
| 06 provides only | None | The target implements or provides sensor-reader. Its own operational dependencies are unstated. Sensor-reader has no operational dependency entry or incoming dependsOn edge. Neither is labelled dependency-free. |
| 07 dangling provides | None | JSON Schema validation succeeds. The unresolved provides reference stops the Data Fields assessment at stage 2. |
| 08 linked | First run alone. Then select 02-signed.cdx.json under Referenced SBOMs and the demo author key. | First run shows the link as unassessed. Second run shows the matching supplied document and its verified signature. The primary BOM remains unsigned. |
| 09 duplicate reference | None | A metadata tool and sensor-reader use the same bom-ref. Schema validation succeeds. The document-wide uniqueness check stops the assessment at stage 2. |

**For an assessment exercise**, give students 01, 04, 05 and 06 first. Ask them to identify the target, explain which values the author withheld or did not know, and draw the operational dependency edges. Use 02 and 03 together to check whether they distinguish an author name in metadata from verification of the signed content. Each numbered BOM is also covered by automated regression tests.
