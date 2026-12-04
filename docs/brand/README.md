# The owner's brand files (DL-300)

## invoice-template.html

The owner's approved Invoice sample of the Brand kit (`brand-kit/05_Templates/invoice-template.html`,
approved on 12 and 17 October 2026), copied here unchanged on 2 December 2026 from the owner's
"Property Rental Management" project. It holds two A4 sample Invoices: one for Rent and Trash
Collection, and one for Utilities with a part payment. Do not edit it here: when the owner sends
a newer version, replace the file as it is and record the change in `docs/010_DECISION_LOG.md`.

- Its font and picture paths (`../04_Typography/...` and `assets/...`) point into the Brand kit
  folders, which are not in this repository. Opened from here, it shows the default fonts and
  no logo or QR picture.
- The QR picture it names (`ABA_KHQR_CHETANA_APARTMENT.png`) is no longer used. Every Invoice
  prints the Invoice QR saved in Settings, or asks the tenant to pay at the office when none is
  saved (DL-270, DL-295).
- The "SAMPLE" mark, the tenant "Sok Dara", the phone number and the amounts are sample data.
- The server's working copy of this page is `backend/src/property_rental/invoice_pdf.py` with
  `backend/src/property_rental/invoice_pdf_assets/invoice.css`. It keeps the template's markup,
  words and sizes, with the grid layouts drawn as tables and flex boxes so the PDF maker
  (WeasyPrint) draws them the same way. Plan item U9 makes it the only Invoice page, for both the
  Invoices screen and the PDF the Tenant bot sends.

## DESIGN.md is not in this repository

The owner's design file DESIGN.md (version 0.62, 4 November 2026) is kept in the owner's
"Property Rental Management" project, not here. This repository is public, and the file also
records private business details. Code comments that cite "DESIGN.md" with a version number
(for example "DESIGN.md 0.29") refer to versions of that file. A change that needs a rule from
it quotes the rule in the decision log.
