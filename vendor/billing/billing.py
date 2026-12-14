"""Social Desk Canadian quote / invoice PDF. No network, sending, or payment."""
import argparse
import base64
import binascii
import sys
from datetime import date
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from html import escape
from io import BytesIO
import json
from pathlib import Path
import re

import fitz
from PIL import Image as PILImage, ImageOps, UnidentifiedImageError
from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import (Image, KeepTogether, LongTable, Paragraph, SimpleDocTemplate,
                                Spacer, Table, TableStyle, Flowable)

CENT = Decimal(".01")
NAVY = colors.HexColor("#14263F")
TEAL = colors.HexColor("#07645D")
RULE = colors.HexColor("#CDDAD9")
PALE = colors.HexColor("#EDF6F4")
TAXES = {"GST", "HST", "PST", "QST", "RST"}
STATUS = {"taxable": "Taxable", "exempt": "Exempt", "zero_rated": "Zero-rated",
          "not_collected": "No tax collected"}


def money(x):
    return x.quantize(CENT, rounding=ROUND_HALF_UP)


def cad(x):
    return f"${x:,.2f}"


def number(val, places=2):
    raw = str(val)
    if len(raw) > 20 or not re.fullmatch(r"[0-9]+(?:\.[0-9]{1,%d})?" % places, raw):
        raise ValueError("Use non-negative decimal amounts with the permitted precision.")
    d = Decimal(raw)
    if d > Decimal("10000000"):
        raise ValueError("Amount exceeds the supported range.")
    return d


def label(value, description, limit=360, required=True):
    if value is None and not required:
        return ""
    if not isinstance(value, str):
        raise ValueError(f"Enter {description}.")
    value = " ".join(value.split())
    if len(value) > limit or (not value and required):
        raise ValueError(f"Enter {description} (maximum {limit} characters).")
    return value


def day(raw, name):
    s = label(raw, name, 10)
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", s):
        raise ValueError(f"Enter {name} as YYYY-MM-DD.")
    return date.fromisoformat(s)


def party(obj):
    return {k: label(obj.get(k), k, 220, k != "contact")
            for k in ("name", "address", "contact")}


def validate(d):
    kind = d.get("kind")
    if kind not in ("quote", "invoice") or d.get("currency") != "CAD":
        raise ValueError("Choose quote or invoice and currency CAD.")
    issued = day(d.get("issued"), "issue date")
    end = day(d.get("until"), "valid-until or payment due date")
    if end < issued:
        raise ValueError("The expiry or due date cannot precede the issue date.")
    ref = label(d.get("number"), "document number", 40)
    seller, buyer = party(d["seller"]), party(d["buyer"])
    if d.get("tax_confirmed") is not True:
        raise ValueError("Confirm tax treatment for the actual transaction; no default taxes are applied.")
    registration = {}
    raw_regs = d.get("registrations", {})
    for key, value in raw_regs.items():
        if key not in ("GST/HST", "PST", "QST", "RST"):
            raise ValueError("Unknown tax registration label.")
        reg = label(value, key + " registration", 36)
        if key == "GST/HST":
            reg = reg.replace(" ", "").upper()
            if not re.fullmatch(r"\d{9}(?:RT\d{4})?", reg):
                raise ValueError("Use a verified 9-digit GST/HST registration or full RT account number.")
        registration[key] = reg

    if not isinstance(d["items"], list) or not 1 <= len(d["items"]) <= 60:
        raise ValueError("Provide 1 to 60 item rows.")
    rows, tax_totals = [], {}
    subtotal = Decimal(0)
    for item in d["items"]:
        desc = label(item.get("description"), "item description")
        qty, price = number(item["quantity"], 3), number(item["unit_price"])
        status = item.get("tax_status")
        taxes = item.get("taxes", {})
        discount = number(item.get("discount", "0"))
        net = money(qty * price) - discount
        if qty <= 0 or net < 0 or net > Decimal("10000000"):
            raise ValueError("Check quantity, line total and discount.")
        if status not in STATUS or bool(taxes) != (status == "taxable"):
            raise ValueError("Choose explicit tax status for every item; taxable items require confirmed rates.")
        if "HST" in taxes and "GST" in taxes:
            raise ValueError("Do not charge both GST and HST on the same item.")
        shown = []
        for tax, raw in sorted(taxes.items()):
            if tax not in TAXES:
                raise ValueError("Unknown tax type.")
            key = "GST/HST" if tax in ("GST", "HST") else tax
            if key not in registration:
                raise ValueError(f"Enter the applicable verified {key} registration before charging it.")
            rate = number(raw, 4)
            if not 0 < rate <= 100:
                raise ValueError("Enter a confirmed positive percentage.")
            mark = f"{tax} {format(rate.normalize(), 'f')}%"
            shown.append(mark)
            tax_totals[mark] = tax_totals.get(mark, Decimal(0)) + money(net * rate / 100)
        rows.append((desc, qty, price, discount, net, ", ".join(shown) or STATUS[status]))
        subtotal += net
    total = subtotal + sum(tax_totals.values(), Decimal(0))
    paid = number(d.get("payments_received", "0"))
    if paid > total or (kind == "quote" and paid):
        raise ValueError("Recorded invoice payments must not exceed the total; quotes do not record payments.")
    sign = d.get("signatures", [])
    if not isinstance(sign, list) or any(s not in ("supplier", "customer") for s in sign) or len(set(sign)) != len(sign):
        raise ValueError("Choose optional supplier and/or customer signature fields.")
    return dict(kind=kind, issued=issued, end=end, ref=ref, seller=seller, buyer=buyer,
                registration=registration, rows=rows, taxes=tax_totals, subtotal=subtotal,
                total=total, paid=paid, balance=total-paid, sign=sign,
                terms=label(d.get("terms"), "scope and payment terms", 1200),
                payment=label(d.get("payment_instructions"), "payment instructions", 520, kind=="invoice"),
                place=label(d.get("place_of_supply"), "confirmed place of supply", 100),
                quote=label(d.get("quote_reference"), "accepted quote number and revision", 80, False),
                delivery=label(d.get("delivery"), "estimated delivery or service period", 180, False),
                revision=label(d.get("revision", "1"), "revision", 20),
                demo=d.get("demo") is True)


class SignatureBoxes(Flowable):
    def __init__(self, roles, result, purpose):
        super().__init__()
        self.roles, self.result, self.purpose = roles, result, purpose
        self.width, self.height = 520, 69

    def draw(self):
        c = self.canv
        for i, role in enumerate(self.roles):
            x = i * 265
            c.setFont("Helvetica-Bold", 10)
            c.setFillColor(NAVY)
            caption = "Supplier authorization" if role=="supplier" else self.purpose
            c.drawString(x, 56, caption)
            c.setStrokeColor(RULE)
            c.roundRect(x, 7, 245, 41, 5, stroke=1, fill=0)
            c.setFillColor(TEAL)
            c.setFont("Helvetica", 8)
            c.drawString(x+8, 13, "Signature / date")
            x0, y0 = c.absolutePosition(x+5, 23)
            x1, y1 = c.absolutePosition(x+240, 47)
            self.result.append((c.getPageNumber()-1, role, x0, y0, x1, y1))


def read_logo(path):
    path = Path(path)
    if not path.is_file():
        raise ValueError("Choose an uploaded local PNG or JPEG logo.")
    with path.open("rb") as f:
        payload = f.read(5 * 1024 * 1024 + 1)
    if len(payload) > 5 * 1024 * 1024:
        raise ValueError("Logo must be 5 MiB or smaller.")
    return prepare_logo(payload)


def prepare_logo(payload):
    try:
        with PILImage.open(BytesIO(payload), formats=["PNG", "JPEG"]) as original:
            if original.width * original.height > 8_000_000 or getattr(original, "is_animated", False):
                raise ValueError("Use a still logo of at most 8 million pixels.")
            img = ImageOps.exif_transpose(original).convert("RGBA")
            img.thumbnail((864, 336), PILImage.Resampling.LANCZOS)
            img.info.clear()
            buf = BytesIO()
            img.save(buf, format="PNG")
            buf.seek(0)
            return buf, img.width, img.height
    except (UnidentifiedImageError, OSError, PILImage.DecompressionBombError) as e:
        raise ValueError("Use a valid local PNG or JPEG logo.") from e


POSITIONS = ("left", "centre", "center", "right")
PROFILE_LIMIT = 4 * 1024 * 1024


def make_profile(company, logo, position):
    if position not in POSITIONS:
        raise ValueError("Choose left, centre, or right for the company logo.")
    name = label(company, "company name", 220)
    buf, _, _ = read_logo(logo)
    return {"schema": 1, "company": name, "position": position,
            "logo_png": base64.b64encode(buf.getvalue()).decode("ascii")}


def load_profile(path, seller):
    with Path(path).open("rb") as f:
        raw = f.read(PROFILE_LIMIT + 1)
    if len(raw) > PROFILE_LIMIT:
        raise ValueError("Branding profile is too large.")
    profile = json.loads(raw)
    if not isinstance(profile, dict) or profile.get("schema") != 1:
        raise ValueError("Use a Social Desk branding profile.")
    name = label(profile.get("company"), "branding company name", 220)
    if name.casefold() != seller.casefold():
        raise ValueError("This branding profile belongs to a different issuer.")
    position = profile.get("position")
    if position not in POSITIONS:
        raise ValueError("Invalid saved logo position.")
    try:
        image = base64.b64decode(profile["logo_png"], validate=True)
    except (KeyError, ValueError, TypeError, binascii.Error) as e:
        raise ValueError("The saved logo is not readable.") from e
    if not image.startswith(b"\x89PNG\r\n\x1a\n"):
        raise ValueError("The saved logo is not a PNG.")
    return prepare_logo(image), position


def build(data, logo=None, logo_position=None, branding=None):
    if branding is not None and logo is not None:
        raise ValueError("Choose a saved branding profile or a one-off logo, not both.")
    align = {"left": "LEFT", "centre": "CENTER", "center": "CENTER", "right": "RIGHT"}
    d = validate(data)
    if branding is not None:
        prepared, saved_position = load_profile(branding, d["seller"]["name"])
    else:
        prepared = read_logo(logo) if logo is not None else None
        saved_position = "left"
    position = saved_position if logo_position is None else logo_position
    if position not in align:
        raise ValueError("Choose left, centre, or right for the company logo.")
    raw = BytesIO()
    doc = SimpleDocTemplate(raw, pagesize=letter, leftMargin=42, rightMargin=42,
                            topMargin=43, bottomMargin=45, title=f"{d['kind'].title()} {d['ref']}")
    styles = {
        "title": ParagraphStyle("title", fontName="Helvetica-Bold", fontSize=32, leading=35, textColor=NAVY),
        "tag": ParagraphStyle("tag", fontName="Helvetica-Bold", fontSize=10, leading=13, textColor=TEAL),
        "body": ParagraphStyle("body", fontName="Helvetica", fontSize=10, leading=14, textColor=NAVY),
        "small": ParagraphStyle("small", fontName="Helvetica", fontSize=8, leading=11, textColor=NAVY),
    }

    def p(s, style="body"):
        return Paragraph(escape(str(s)), styles[style])

    def part(role, details):
        return [p(role, "tag"), p(details["name"]), p(details["address"], "small"),
                p(details["contact"], "small")] if details["contact"] else [
                p(role, "tag"), p(details["name"]), p(details["address"], "small")]

    quote = d["kind"]=="quote"
    intro = "Price proposal • not a request for payment" if quote else "Payment request • amounts in Canadian dollars"
    flow = []
    if prepared is not None:
        image_data, w, h = prepared
        scale = min(144 / w, 56 / h)
        mark = Image(image_data, width=w * scale, height=h * scale)
        mark.hAlign = align[position]
        flow += [mark, Spacer(1,10)]
    flow += [p(d["seller"]["name"], "tag"), Spacer(1,8),
            p("Quote" if quote else "Invoice", "title"), p(intro),
            Spacer(1,10), p(f"{d['ref']}   |   Revision {d['revision']}   |   CAD", "tag"),
            p(f"Issued: {d['issued']}   •   {'Valid until' if quote else 'Payment due'}: {d['end']}"),
            p("Place of supply: " + d["place"], "small")]
    if d["demo"]:
        flow += [p("FICTIONAL SAMPLE — NOT FOR PAYMENT", "tag")]
    if d["quote"]:
        flow += [p("Related quote: " + d["quote"], "small")]
    if d["delivery"]:
        flow += [p("Delivery / service: " + d["delivery"], "small")]
    flow += [Spacer(1,15)]
    sides = Table([[part("FROM", d["seller"]), part("PREPARED FOR" if quote else "BILL TO", d["buyer"])]],
                  colWidths=[260,260], hAlign="LEFT")
    sides.setStyle(TableStyle([("VALIGN",(0,0),(-1,-1),"TOP"),
                               ("BACKGROUND",(0,0),(-1,-1),PALE),
                               ("BOX",(0,0),(-1,-1),.5,RULE),
                               ("TOPPADDING",(0,0),(-1,-1),9),("BOTTOMPADDING",(0,0),(-1,-1),9)]))
    flow += [sides, Spacer(1,15)]
    lines = [[p(h,"tag") for h in ["Description / tax status", "Qty", "Unit price", "Discount", "Line net"]]]
    for desc,qty,price,discount,net,status in d["rows"]:
        lines.append([[p(desc),p(status,"small")],p(format(qty.normalize(),"f")),p(cad(price)),
                      p(cad(discount)),p(cad(net))])
    grid = LongTable(lines, colWidths=[231,43,81,75,90], repeatRows=1,hAlign="LEFT")
    grid.setStyle(TableStyle([("VALIGN",(0,0),(-1,-1),"TOP"),
                              ("BACKGROUND",(0,0),(-1,0),PALE),
                              ("LINEBELOW",(0,0),(-1,-1),.4,RULE),
                              ("TOPPADDING",(0,0),(-1,-1),7),("BOTTOMPADDING",(0,0),(-1,-1),7)]))
    flow += [grid,Spacer(1,11)]
    totals = [("Net subtotal",d["subtotal"]),*d["taxes"].items(),("Quoted total" if quote else "Invoice total",d["total"])]
    if not quote:
        totals += [("Payments received",d["paid"]),("Balance due",d["balance"])]
    sums = Table([[p(k,"tag" if i==len(totals)-1 else "body"),p(cad(v),"tag" if i==len(totals)-1 else "body")]
                  for i,(k,v) in enumerate(totals)],colWidths=[160,110],hAlign="RIGHT")
    sums.setStyle(TableStyle([("BACKGROUND",(0,-1),(-1,-1),PALE)]))
    flow += [KeepTogether([sums,Spacer(1,8)])]
    for k,v in d["registration"].items():
        if any(t.startswith(k+" ") for t in d["taxes"]) or (k=="GST/HST" and any(t.startswith(("GST ","HST ")) for t in d["taxes"])):
            flow += [p(k+" registration: "+v,"small")]
    flow += [Spacer(1,8),p("SCOPE & TERMS" if quote else "PAYMENT TERMS", "tag"),p(d["terms"])]
    if d["payment"]:
        flow += [Spacer(1,6),p("HOW TO PAY", "tag"),p(d["payment"])]
    boxes = []
    if d["sign"]:
        purpose = "Customer acceptance" if quote else "Customer acknowledgement"
        footer = ("Sign only if you accept this quote and revision."
                  if quote else "Acknowledgement is not a payment receipt or a new agreement.")
        flow += [KeepTogether([Spacer(1,17),p(footer,"small"),SignatureBoxes(d["sign"],boxes,purpose)])]

    def page(c, document):
        c.setStrokeColor(RULE)
        c.line(42,35,570,35)
        c.setFillColor(NAVY)
        c.setFont("Helvetica",8)
        c.drawString(42,23,f"{d['ref']}  |  CAD")
        c.drawRightString(570,23,f"Page {document.page}")
    doc.build(flow,onFirstPage=page,onLaterPages=page)
    with fitz.open(stream=raw.getvalue(),filetype="pdf") as pdf:
        for index, role, x0, y0, x1, y1 in boxes:
            p0 = pdf[index]
            h = p0.rect.height
            w = fitz.Widget()
            w.field_name = "SupplierSignature" if role=="supplier" else "CustomerSignature"
            w.field_type = fitz.PDF_WIDGET_TYPE_SIGNATURE
            w.rect = fitz.Rect(x0,h-y1,x1,h-y0)
            p0.add_widget(w)
        return pdf.tobytes()


def save_branding(argv):
    parser = argparse.ArgumentParser(description="Save a reusable private company logo profile.")
    parser.add_argument("--company", required=True)
    parser.add_argument("--logo", required=True, type=Path)
    parser.add_argument("--logo-position", choices=POSITIONS, default="left")
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args(argv)
    try:
        if args.output.suffix.lower() != ".json":
            raise ValueError("Choose a new .json branding profile path.")
        profile = make_profile(args.company, args.logo, args.logo_position)
        with args.output.open("x", encoding="utf-8") as f:
            json.dump(profile, f, ensure_ascii=False, separators=(",", ":"))
    except (ValueError, TypeError, OSError) as e:
        parser.exit(1, f"{e}\n")
    print(args.output)


def main():
    if sys.argv[1:2] == ["save-branding"]:
        return save_branding(sys.argv[2:])
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--logo", type=Path, help="Issuer's local PNG or JPEG.")
    parser.add_argument("--branding", type=Path, help="Saved company-specific logo profile.")
    parser.add_argument("--logo-position", choices=POSITIONS, help="Override saved placement for this PDF.")
    args = parser.parse_args()
    try:
        if args.input.stat().st_size > 250_000:
            raise ValueError("Input is too large.")
        if args.output.suffix.lower() != ".pdf":
            raise ValueError("Output must have a .pdf extension.")
        data = json.loads(args.input.read_text("utf-8"),parse_float=Decimal)
        payload = build(data, args.logo, args.logo_position, args.branding)
        with args.output.open("xb") as output:
            output.write(payload)
    except (ValueError, KeyError, TypeError, OSError, InvalidOperation) as e:
        parser.exit(1, f"{e}\n")
    print(args.output)


if __name__ == "__main__":
    main()
