# Quotes & Invoices | Canada

Create an English, CAD Quote or Invoice PDF from confirmed business details. The packaged generator is local and does not send paid requests, connect bank accounts, apply a saved signature, or mark anything as paid on its own.

## Start

1. Choose **Quote** to propose a price (not a request for payment), or **Invoice** to request payment. Record the document number and date, supplier and customer, scope and quantities, unit prices and discounts, and expiry or due date.
2. Confirm each item's actual tax status, the place of supply and applicable rates and verified registration numbers. Enter **tax-exclusive** prices; do not re-add tax to a tax-inclusive price. If treatment is uncertain, stop before issuing.
3. Review the PDF, attach it to a reviewed email or share it yourself. For an accepted quote, retain the exact signed or accepted revision and create a separate invoice number with its reference and current confirmed terms. Any change to price or scope after acceptance should be approved and kept separately.
4. Optional signature fields: supplier, customer, both, or neither. For a quote, the customer block records acceptance of that revision. For an invoice, it is an acknowledgement, not a receipt or a fresh contract. Each signer signs for themselves; with a certificate-compatible viewer, use the appropriate signature field, save an updated file without locking out the next signer, and pass that copy to the next signer. See [Acrobat e-signing](https://helpx.adobe.com/acrobat/desktop/e-sign-documents/learn-about-signatures/e-sign-overview.html). Alternatively, print and sign in the marked boxes. Keep a copy of the exact signed PDF and acceptance correspondence. A draft field is not a signature or identity verification.

## Canadian checks before issuing

- The CRA's [GST/HST documentation table](https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/gst-hst-businesses/calculate-prepare-report/input-tax-credit.html) uses total-sale bands below $100, $100–$499.99, and $500+. Its invoice/record requirements expand for GST/HST input tax credits: seller, date, total; then applicable tax disclosure and registration; then purchaser, description and payment terms. This form uses the fuller format throughout. A registration number format check does not establish CRA registration.
- The [CRA place-of-supply guide](https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/gst-hst-businesses/charge-collect-place-supply.html) explains why the rate depends on the nature and place of the supply, not just the seller's location. The generator calculates the rates expressly entered; it does not determine registration, exemptions, provincial taxes, effective dates, or place of supply. HST is shown as a single combined tax. Special regimes, complex deposits/credits, and provincial obligations (including Quebec language and tax rules) need local review; this English template is not a national compliance guarantee.
- For applicable Ontario consumer agreements, check [Ontario's consumer contract guidance](https://www.ontario.ca/page/your-rights-when-signing-or-cancelling-contract) before exceeding an included estimate or changing scope. A quote is not a replacement for a required written consumer contract. Check consent and transaction-specific requirements under the [Ontario Electronic Commerce Act](https://www.ontario.ca/laws/statute/00e17) or the law that governs the transaction. Signature widgets do not provide a hosted signing trail, signed status, or a legal guarantee.
- Keep issued and signed copies with invoices, credits and verified payment records under the [CRA recordkeeping guidance](https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/keeping-records/gst-hst-payroll-records.html). Keep changes separate. Do not collect bank credentials, card numbers, or SINs in this module.

## Run locally

Python 3.11+ with ReportLab, Pillow and PyMuPDF. Install dependencies in an isolated environment. Use a new output path; the generator refuses to overwrite. The samples use fictional parties and a placeholder-looking registration; never issue them or reuse it.

    python -m pip install reportlab pymupdf Pillow
    python billing.py sample-quote.json --output sample-quote.pdf
    python billing.py sample-invoice.json --output sample-invoice.pdf

### Company branding

The company named in `seller` is the issuer; no Social Desk or reseller logo is inserted.

**ChatGPT.** Use one private Project per company. Upload the logo once under **Sources**. Tell Social Desk the exact issuer name, logo filename, and placement (left, centre, or right); save the setup note to Project Sources. Use the same Project for future exports. Social Desk uses the saved source when accessible to the renderer. If unavailable or ambiguous, select the saved image before export. To replace it, update the saved source and note. A reusable branding JSON may also be uploaded as a project source if supported. No account-wide logo database or cross-project sharing is enabled.

**Local export from the GitHub edition.** Save a profile once, then reuse it for both document types:

    python billing.py save-branding --company "Northline Window Studio (fictional)" --logo company.png --logo-position right --output northline.branding.json
    python billing.py sample-quote.json --branding northline.branding.json --output branded-quote.pdf
    python billing.py sample-invoice.json --branding northline.branding.json --output branded-invoice.pdf

The profile contains the logo itself; the original image is not needed for later runs. Keep it with your private company files, not in source control. The renderer refuses a profile whose company name differs from the selected issuer. To use no logo, omit the profile. To change placement for one export, add `--logo-position`; to change it permanently, save a new profile and select it for future exports. You can still use `--logo` for one-off exports. No PDF is changed retroactively. Accepted logo input: PNG/JPEG up to 5 MiB and 8 million pixels; it is fitted without stretching and metadata is stripped.

Use a real number only if the owner confirms it. Use quote validity and scope/exclusions, delivery schedule, and payment terms; use invoice due date and payment instructions, and record only amounts actually received. Supported arithmetic: decimal quantities up to three places; prices and discounts in cents; additive, individually confirmed taxes rounded per discounted line. Exempt, zero-rated and not-collected are separately labelled. Template is Canadian English, CAD only. No unsigned rates or registrations are inferred. Prefer a review draft in chat if something is missing. No file means no PDF was generated.

Use **Create Quote** or **Create Invoice** in ChatGPT as a conversation instruction, not a payment operation. PDF generation needs a code execution session that can run the included tool. Email draft and attachment preparation are separate from sending; verify the exact document and recipient first. Secure online signature routing, live payment processing, automatic numbering across staff, accounting sync and multi-user history are not included.
