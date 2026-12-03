"""Builds a small demo library (folders, multi-page docs, a scanned page, a broken file).

Usage:  python scripts/make_demo_library.py /tmp/demo/pdfs
Then:   LEXICON_LIBRARY=/tmp/demo/pdfs LEXICON_CONFIG=/tmp/demo/config PORT=8484 python -m app
"""
import pathlib
import random
import sys

import pymupdf

root = pathlib.Path(sys.argv[1]); random.seed(7)

BODY = ("The committee reviewed the quarterly figures and agreed that the timeline for the next phase should be "
        "extended by two weeks. Several members noted that the supplier contract includes a clause covering delays, "
        "and that the warranty terms remain unchanged. A follow-up meeting will confirm the final schedule. ")

def make(path, title, pages, accent=(0.2, 0.3, 0.55), band=True):
    path = root / path; path.parent.mkdir(parents=True, exist_ok=True)
    doc = pymupdf.open()
    for i, text in enumerate(pages):
        p = doc.new_page()
        if i == 0:
            if band: p.draw_rect(pymupdf.Rect(0, 0, 595, 150), color=None, fill=accent)
            p.insert_textbox(pymupdf.Rect(48, 48, 547, 140), title, fontsize=30, fontname="tiro", color=(1,1,1) if band else (0,0,0))
            p.insert_textbox(pymupdf.Rect(48, 180, 547, 800), text, fontsize=12, fontname="helv", lineheight=1.45)
        else:
            p.insert_textbox(pymupdf.Rect(48, 60, 547, 800), text, fontsize=12, fontname="helv", lineheight=1.45)
    doc.save(path)

def para(*extra): return (BODY * 3) + " ".join(extra) + " " + (BODY * 2)

make("Recipes/Lasagna.pdf", "Classic Lasagna", [para("Layer the noodles with béchamel and ragù."), para("Spread the ricotta between the layers, then finish with mozzarella.")], (0.72,0.25,0.2))
make("Recipes/Sourdough Starter.pdf", "Sourdough Starter Guide", [para("Feed the starter daily with equal parts flour and water."), para("A mature starter doubles within six hours and smells pleasantly sour.")], (0.55,0.4,0.15))
make("Recipes/Weeknight Dinners.pdf", "Weeknight Dinners", [para("Sheet pan chicken with lemon and potatoes.")]*3, (0.2,0.5,0.3))
make("Manuals/Dishwasher Manual.pdf", "Dishwasher Installation and Care", [para("Connect the drain hose before the water supply. The warranty is void if the unit is installed without a licensed plumber.")]*6, (0.15,0.4,0.6))
make("Manuals/Router Setup Guide.pdf", "Router Setup Guide", [para("Connect the modem to the WAN port and open the admin page at 192.168.1.1."), para("Change the default password and enable WPA3.")], (0.3,0.25,0.5))
make("Taxes/2023/Invoice Acme.pdf", "Invoice 2023-114", [para("Invoice from Acme Corporation for consulting services rendered in March.")], (0.25,0.25,0.28))
make("Taxes/2023/W-2 Summary.pdf", "W-2 Summary 2023", [para("Wages, tips and other compensation. Federal income tax withheld.")], (0.25,0.45,0.4))
make("Taxes/2024/Invoice Acme.pdf", "Invoice 2024-031", [para("Invoice from Acme Corporation for consulting services rendered in January.")], (0.25,0.25,0.28))
make("Taxes/2024/Receipts.pdf", "Receipts, Q1", [para("Office supplies, shipping and software subscriptions.")]*2, (0.5,0.3,0.3))
for n in (1, 2, 3, 10, 11):
    make(f"Books/Field Notes/Chapter {n}.pdf", f"Chapter {n}", [para(f"Notes for chapter {n}. The warranty of the old almanac is discussed here.")]*2, (0.35,0.3,0.2), band=False)
make("Warranty Card Dishwasher.pdf", "Warranty Card", [para("Keep this card with your proof of purchase. Warranty covers parts for two years.")], (0.4,0.2,0.4))

# a scanned page: only a picture of text, no text layer
src = pymupdf.open(); sp = src.new_page()
sp.insert_textbox(pymupdf.Rect(60, 90, 540, 700), "Quarterly widget shipment manifest\n\nPallets received: 14\nDamaged in transit: 2\nSigned: R. Alvarez", fontsize=26, fontname="cour")
pix = sp.get_pixmap(dpi=200)
(root / "Scans").mkdir(parents=True, exist_ok=True)
d = pymupdf.open(); np_ = d.new_page(); np_.insert_image(np_.rect, pixmap=pix); d.save(root / "Scans" / "Shipment Manifest.pdf")
(root / "broken.pdf").write_bytes(b"not a pdf")
