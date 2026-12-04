// DL-270 (owner 23/11/2026): Settings → Business → General, "ABA QR code for payments". The owner
// uploads the business's own ABA QR code (JPG, PNG or PDF); it is printed on every Invoice, in
// the app and in the PDF the Tenant bot sends, with no end date. DL-271 (owner 25/11/2026): the
// upload is the full ABA sticker, which the Tenant bot's Pay with ABA QR sends as it is; Invoices
// print only the QR code, which the server cuts out of it. The server keeps each upload and
// removal with who did it and when. DL-299 (owner 29/11/2026): the card is "ABA QR code on
// Invoices"; the Tenant bot sends this sticker only while it has no QR of its own (the card
// under this one).

import {
  type InvoiceQr,
  type InvoiceQrApi,
  invoiceQrPictureUrl,
} from "../invoiceQrClient";
import type { Language } from "../signInText";
import { QrPictureCard } from "./QrPictureCard";
import { sst } from "./text";

export function InvoiceQrCard({
  language,
  propertyId,
  api,
  onDone,
}: {
  language: Language;
  propertyId: string;
  api: InvoiceQrApi;
  /** The page's message line: what was saved, or why not. */
  onDone: (ok: boolean, text: string) => void;
}) {
  return (
    <QrPictureCard<InvoiceQr>
      api={api}
      fileTestId="invoice-qr-file"
      id="biz-invoice-qr"
      language={language}
      onDone={onDone}
      pictures={(qr) => (
        <>
          <figure>
            <img
              alt={sst(language, "qr_alt_full")}
              height={160}
              src={invoiceQrPictureUrl(propertyId, qr.id)}
            />
            <figcaption className="ui-small ui-muted">
              {sst(language, "qr_for_bot")}
            </figcaption>
          </figure>
          <figure>
            <img
              alt={sst(language, "qr_alt")}
              height={112}
              src={invoiceQrPictureUrl(propertyId, qr.id, "qr")}
              width={112}
            />
            <figcaption className="ui-small ui-muted">
              {sst(language, "qr_for_invoice")}
            </figcaption>
          </figure>
        </>
      )}
      propertyId={propertyId}
      texts={{
        title: "qr_title",
        none: "qr_none",
        note: "qr_note",
        saved: "qr_saved",
        removed: "qr_removed",
        removeQuestion: "qr_remove_q",
      }}
    />
  );
}
