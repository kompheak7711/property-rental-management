// DL-299 (owner 29/11/2026, plan item F1, step 2): Settings → Business → General, "ABA QR code for
// the Tenant bot", under the Invoice QR card. The Tenant bot's Pay with ABA QR sends this picture
// whole; with none saved it sends the Invoice QR sticker, and with neither it asks the tenant to
// pay at the office. When its QR code is not the one on Invoices, the card warns (the upload is
// still saved). It is read again when the Invoice QR changes (`refresh`), so the warning is current.

import {
  type TenantBotQr,
  type TenantBotQrApi,
  tenantBotQrPictureUrl,
} from "../invoiceQrClient";
import type { Language } from "../signInText";
import { QrPictureCard } from "./QrPictureCard";
import { sst } from "./text";

export function TenantBotQrCard({
  language,
  propertyId,
  api,
  onDone,
  refresh,
}: {
  language: Language;
  propertyId: string;
  api: TenantBotQrApi;
  /** The page's message line: what was saved, or why not. */
  onDone: (ok: boolean, text: string) => void;
  /** A new number (the Invoice QR changed) reads the card again. */
  refresh?: number;
}) {
  return (
    <QrPictureCard<TenantBotQr>
      api={api}
      fileTestId="tenant-bot-qr-file"
      id="biz-tenant-bot-qr"
      language={language}
      onDone={onDone}
      pictures={(qr) => (
        <figure>
          <img
            alt={sst(language, "bq_alt")}
            height={160}
            src={tenantBotQrPictureUrl(propertyId, qr.id)}
          />
        </figure>
      )}
      propertyId={propertyId}
      refresh={refresh}
      texts={{
        title: "bq_title",
        none: "bq_none",
        note: "bq_note",
        saved: "bq_saved",
        removed: "bq_removed",
        removeQuestion: "bq_remove_q",
      }}
      warning={(qr) =>
        qr.same_code_as_invoice_qr === false
          ? sst(language, "bq_differs")
          : null
      }
    />
  );
}
