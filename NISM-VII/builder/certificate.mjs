// Makes the public copy of Parvez's NISM VII certificate for site/certificate/.
//
// Usage (from the repo root; node_modules/ is git-ignored):
//   npm install --no-save --no-package-lock mupdf@1.28.6
//   $env:NISM_PDF_PASSWORD = "<PAN>"          # only if the PDF is password-protected (NISM uses your PAN)
//   node NISM-VII/builder/certificate.mjs "<path to the certificate PDF from NISM>"
//
// The original PDF stays where it is (outside the repo, untouched). This writes:
//   ../site/certificate/nism-vii-certificate.pdf   the full certificate, no password, personal fields removed
//   ../site/certificate/certificate.jpg            the whole page as a picture, for the page itself
// Hidden: PAN (NISM prints it part-masked; the visible digits are removed too) and the enrolment number.
// The photo and registration number stay, as on the provisional copy. The redaction removes the text
// itself, not just covers it, and the script checks the saved PDF no longer contains those values.
// Page size and orientation are kept exactly (A4, shown landscape). Written for the final certificate
// issued 20 Nov 2026; the provisional one had a different layout. Stops if it can't find a field.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as mupdf from "mupdf";

const FIELDS = [["PAN number", /PAN Number\s*:\s*(\S+)/], ["enrolment number", /Enrol+ment Number\s*:\s*(\S+)/]];
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "site", "certificate");
const LABELS = ["Hidden for privacy", "Hidden"];   // the longest that fits inside the value's own box

const src = process.argv[2];
if (!src) { console.error("Usage: node NISM-VII/builder/certificate.mjs <certificate.pdf>"); process.exit(1); }

const doc = mupdf.Document.openDocument(fs.readFileSync(src), "application/pdf");
if (doc.needsPassword() && !doc.authenticatePassword(process.env.NISM_PDF_PASSWORD || "")) {
  console.error("The PDF is password-protected: set NISM_PDF_PASSWORD (your PAN, in capitals).");
  process.exit(1);
}
const pdf = doc.asPDF();
if (pdf.countPages() !== 1) { console.error(`Expected 1 page, found ${pdf.countPages()}.`); process.exit(1); }
const page = pdf.loadPage(0);
const sizeBefore = page.getBounds().join(" ");

// 1. Find each value and redact it. Coordinates here are as the page is shown (landscape, y down).
const lines = JSON.parse(page.toStructuredText().asJSON()).blocks.flatMap((b) => b.lines || []);
const secrets = [];
const boxes = [];
for (const [name, re] of FIELDS) {
  const line = lines.find((l) => re.test(l.text));
  if (!line) { console.error(`Field not found: ${name}. The layout has changed; redact by hand and check the output.`); process.exit(1); }
  const value = line.text.match(re)[1];
  const hits = page.search(value);
  if (hits.length !== 1) { console.error(`Expected one match for the ${name}, found ${hits.length}.`); process.exit(1); }
  const xs = hits[0].flatMap((q) => [q[0], q[2], q[4], q[6]]);
  const ys = hits[0].flatMap((q) => [q[1], q[3], q[5], q[7]]);
  const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  page.createAnnotation("Redact").setRect(box);
  // what must survive on that line: everything except the value (labels, ":" and ")")
  secrets.push({ name, value, keep: line.text.replace(value, "").replace(/\s+/g, "") });
  boxes.push(box);
  console.log(`redacting ${name} (${value.length} chars)`);
}
// remove text under the boxes; leave the background image and the table lines alone; no black boxes
page.applyRedactions(false, mupdf.PDFPage.REDACT_IMAGE_NONE, mupdf.PDFPage.REDACT_LINE_ART_NONE, mupdf.PDFPage.REDACT_TEXT_REMOVE);

// 2. Draw a grey "Hidden for privacy" box in each gap. Drawn in shown-page coordinates through the
//    inverse of the page transform, so it lands in the right place on the rotated page.
const res = page.getObject().getInheritable("Resources");
let fonts = res.get("Font");
if (fonts.isNull()) { fonts = pdf.newDictionary(); res.put("Font", fonts); }
const helv = new mupdf.Font("Helvetica");
fonts.put("FHidden", pdf.addSimpleFont(helv, "Latin"));
const em = (s) => [...s].reduce((w, c) => w + helv.advanceGlyph(helv.encodeCharacter(c.codePointAt(0)), 0), 0);
const inv = mupdf.Matrix.invert(page.getTransform()).map((n) => +n.toFixed(6)).join(" ");
let ops = `q ${inv} cm\n`;
for (const [x0, y0, x1, y1] of boxes) {
  const w = x1 - x0, h = y1 - y0, pad = 2;
  // the box stays exactly over the removed value, so nothing around it is covered
  const label = LABELS.find((l) => em(l) * Math.min(7, h * 0.6) <= w - 2 * pad) || LABELS.at(-1);
  const size = Math.min(7, h * 0.6, (w - 2 * pad) / em(label));
  const tx = x0 + (w - em(label) * size) / 2;
  const ty = y0 + h / 2 + size * 0.35;
  ops += `0.92 0.93 0.93 rg ${x0.toFixed(2)} ${y0.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f\n`;
  ops += `0.25 0.29 0.27 rg BT /FHidden ${size.toFixed(2)} Tf 1 0 0 -1 ${tx.toFixed(2)} ${ty.toFixed(2)} Tm (${label}) Tj ET\n`;
}
ops += "Q\n";
const pageObj = page.getObject();
const old = pageObj.get("Contents");
const contents = pdf.newArray();
contents.push(pdf.addStream("q\n", {}));
if (old.isArray()) for (let i = 0; i < old.length; i++) contents.push(old.get(i)); else contents.push(old);
contents.push(pdf.addStream("Q\n" + ops, {}));
pageObj.put("Contents", contents);

// 3. Metadata: a plain title, nothing else; drop any XMP copy.
const info = pdf.newDictionary();
info.put("Title", "NISM Series VII certificate of Parvez Ahmed (personal details hidden)");
pdf.getTrailer().put("Info", pdf.addObject(info));
pdf.getTrailer().get("Root").delete("Metadata");

fs.mkdirSync(OUT, { recursive: true });
const pdfOut = path.join(OUT, "nism-vii-certificate.pdf");
fs.writeFileSync(pdfOut, pdf.saveToBuffer("encrypt=none,garbage=4,compress,clean").asUint8Array());

// 4. Check the saved file, then draw the picture from it (so the picture shows exactly what's published).
const check = mupdf.Document.openDocument(fs.readFileSync(pdfOut), "application/pdf");
const cpage = check.loadPage(0);
const text = cpage.toStructuredText().asText();
const flat = text.replace(/\s+/g, "").replaceAll(LABELS[0].replace(/\s+/g, ""), "").replaceAll(LABELS[1], "");
for (const s of secrets) {
  if (text.includes(s.value) || text.includes(s.value.replace(/X/g, ""))) { console.error(`Redaction failed; do not publish. The ${s.name} is still in the PDF text.`); process.exit(1); }
  if (!flat.includes(s.keep)) { console.error(`Too much was removed around the ${s.name}; check the PDF.`); process.exit(1); }
}
if (!text.includes("Registration Number") || !text.includes("PARVEZ")) { console.error("Too much was removed; check the PDF."); process.exit(1); }
if (cpage.getBounds().join(" ") !== sizeBefore) { console.error("Page size changed; do not publish."); process.exit(1); }
const pix = cpage.toPixmap(mupdf.Matrix.scale(2, 2), mupdf.ColorSpace.DeviceRGB, false, true);
fs.writeFileSync(path.join(OUT, "certificate.jpg"), pix.asJPEG(85, false));
console.log(`ok: ${pdfOut} and certificate.jpg (${pix.getWidth()}x${pix.getHeight()}); hidden values are gone from the PDF text; page size unchanged`);
