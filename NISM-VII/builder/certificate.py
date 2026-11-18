"""Makes the public copy of Parvez's NISM VII certificate for site/certificate/.

Usage:  python NISM-VII/builder/certificate.py <path to the certificate PDF from NISM>

The original PDF stays where it is (outside the repo, untouched). This writes a redacted copy:
  ../site/certificate/nism-vii-certificate.pdf   the full PDF, personal fields removed
  ../site/certificate/certificate.png            page 1 from the header to the results table
Hidden: enrollment number, PAN and the candidate's address. The redaction removes the text itself,
not just covers it, and the script checks the saved PDF no longer contains those values.
When the final certificate arrives, run this on it and check the PNG: its layout may differ, and the
script stops if it can't find a label to redact.
"""
import os
import sys

import fitz  # PyMuPDF

LABELS = ["Enrollment Number:", "PAN Number:", "Address Of Candidate:"]
OUT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "site", "certificate"))


def value_rect(page, label):
    hits = page.search_for(label)
    if not hits:
        sys.exit(f"Label not found: {label!r}. The layout has changed; redact by hand and check the output.")
    lab = hits[0]
    # the value is the text block just below the label, starting at the same left edge
    for x0, y0, x1, y1, text, *_ in page.get_text("blocks"):
        if abs(x0 - lab.x0) < 6 and 0 <= y0 - lab.y1 < 20 and text.strip():
            return fitz.Rect(x0 - 2, y0 - 2, max(x1, x0 + 120) + 2, y1 + 2), text.strip()
    sys.exit(f"No value found under {label!r}.")


def main(src):
    doc = fitz.open(src)
    page = doc[0]
    secrets = []
    for label in LABELS:
        rect, text = value_rect(page, label)
        secrets.append(text)
        page.add_redact_annot(rect, text="Hidden for privacy", fontsize=7, fill=(0.92, 0.93, 0.93))
        print(f"redacting {label} ({len(text)} chars)")
    page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_NONE)
    doc.set_metadata({"title": "NISM Series VII certificate of Parvez Ahmed (personal details hidden)",
                      "author": "", "subject": "", "keywords": "", "creator": "", "producer": ""})

    os.makedirs(OUT, exist_ok=True)
    pdf_out = os.path.join(OUT, "nism-vii-certificate.pdf")
    doc.save(pdf_out, garbage=4, deflate=True, clean=True)

    # picture for the page: header to the end of the results table (the eLearning advert below is left out)
    table_bottom = max(b[3] for b in page.get_text("blocks") if "Pass" in b[4] or "Fail" in b[4])
    below = [r.y0 for im in page.get_images(full=True) for r in page.get_image_rects(im[0]) if r.y0 > table_bottom]
    bottom = min([table_bottom + 14] + [y - 3 for y in below])
    clip = fitz.Rect(26, 34, page.rect.width - 26, bottom)
    page.get_pixmap(matrix=fitz.Matrix(2, 2), clip=clip).save(os.path.join(OUT, "certificate.png"))

    check = fitz.open(pdf_out)
    text = "".join(p.get_text() for p in check)
    leaked = [s for s in secrets if s.split()[0] in text]
    if leaked:
        sys.exit("Redaction failed; do not publish. Still present: " + ", ".join(leaked))
    print("ok:", pdf_out, "and certificate.png; hidden values are gone from the PDF text")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
