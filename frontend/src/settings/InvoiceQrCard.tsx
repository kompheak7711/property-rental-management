// DL-270 (owner 23/11/2026): Settings → Business → General, "ABA QR code for payments". The owner
// uploads the business's own ABA QR code (JPG, PNG or PDF); it is printed on every Invoice, in
// the app and in the PDF the Tenant bot sends, with no end date. DL-271 (owner 25/11/2026): the
// upload is the full ABA sticker, which the Tenant bot's Pay with ABA QR sends as it is; Invoices
// print only the QR code, which the server cuts out of it. The server keeps each upload and
// removal with who did it and when.

import { useCallback, useEffect, useRef, useState } from "react";

import {
  INVOICE_QR_MAX_BYTES,
  INVOICE_QR_TYPES,
  type InvoiceQr,
  type InvoiceQrApi,
  InvoiceQrError,
  invoiceQrFileType,
  invoiceQrPictureUrl,
} from "../invoiceQrClient";
import { momentText } from "../shell/format";
import { Dialog } from "../shell/ui";
import type { Language } from "../signInText";
import { Card } from "./BusinessTab";
import { type SettingsTextKey, sst } from "./text";

const PROBLEMS: Record<string, SettingsTextKey> = {
  INVOICE_QR_FILE_TYPE_NOT_ALLOWED: "qr_e_type",
  INVOICE_QR_FILE_NOT_ITS_TYPE: "qr_e_type",
  INVOICE_QR_FILE_TOO_LARGE: "qr_e_big",
  INVOICE_QR_FILE_UNREADABLE: "qr_e_read",
  INVOICE_QR_PDF_NO_PAGE: "qr_e_read",
  INVOICE_QR_FILE_EMPTY: "qr_e_read",
  INVOICE_QR_PICTURE_TOO_LARGE: "qr_e_big",
  INVOICE_QR_PICTURE_TOO_SMALL: "qr_e_small",
  INVOICE_QR_PICTURE_BLANK: "qr_e_blank",
  INVOICE_QR_QR_NOT_FOUND: "qr_e_none",
};

function problemOf(error: unknown): SettingsTextKey {
  if (!(error instanceof InvoiceQrError)) return "qr_e_failed";
  if (error.status === 401 || error.status === 403) return "qr_e_allowed";
  return (
    (error.code !== null ? PROBLEMS[error.code] : undefined) ?? "qr_e_failed"
  );
}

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
  // undefined while it is read; "failed" when it could not be read.
  const [qr, setQr] = useState<InvoiceQr | null | undefined | "failed">(
    undefined,
  );
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const shown = useRef(propertyId);

  const load = useCallback(() => {
    const asked = propertyId;
    shown.current = asked;
    api.load(asked).then(
      (found) => {
        if (shown.current === asked) setQr(found);
      },
      () => {
        if (shown.current === asked) setQr("failed");
      },
    );
  }, [api, propertyId]);

  useEffect(() => {
    setQr(undefined);
    if (propertyId !== "") load();
  }, [load, propertyId]);

  function upload(file: File) {
    const type = invoiceQrFileType(file);
    if (!(INVOICE_QR_TYPES as readonly string[]).includes(type)) {
      onDone(false, sst(language, "qr_e_type"));
      return;
    }
    if (file.size > INVOICE_QR_MAX_BYTES) {
      onDone(false, sst(language, "qr_e_big"));
      return;
    }
    setBusy(true);
    api.upload(propertyId, file).then(
      (saved) => {
        setBusy(false);
        setQr(saved);
        onDone(true, sst(language, "qr_saved"));
      },
      (error: unknown) => {
        setBusy(false);
        onDone(false, sst(language, problemOf(error)));
      },
    );
  }

  function remove() {
    setBusy(true);
    api.remove(propertyId).then(
      () => {
        setBusy(false);
        setRemoving(false);
        setQr(null);
        onDone(true, sst(language, "qr_removed"));
      },
      (error: unknown) => {
        setBusy(false);
        setRemoving(false);
        onDone(false, sst(language, problemOf(error)));
      },
    );
  }

  const saved = qr !== undefined && qr !== null && qr !== "failed" ? qr : null;

  return (
    <Card
      action={
        <span className="ui-actions">
          {saved !== null && (
            <button
              className="ui-btn link"
              disabled={busy}
              onClick={() => {
                setRemoving(true);
              }}
              type="button"
            >
              {sst(language, "qr_remove")}
            </button>
          )}
          <button
            className="ui-btn"
            disabled={busy || qr === undefined}
            onClick={() => picker.current?.click()}
            type="button"
          >
            {sst(language, saved === null ? "qr_upload" : "qr_replace")}
          </button>
        </span>
      }
      id="biz-invoice-qr"
      title={sst(language, "qr_title")}
    >
      <input
        accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf"
        aria-label={sst(language, "qr_upload")}
        data-testid="invoice-qr-file"
        hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file !== undefined) upload(file);
        }}
        ref={picker}
        type="file"
      />
      {qr === undefined ? (
        <p className="ui-muted">—</p>
      ) : qr === "failed" ? (
        <p className="ui-muted">{sst(language, "qr_cannot")}</p>
      ) : qr === null ? (
        <p>{sst(language, "qr_none")}</p>
      ) : (
        <div className="ui-invoice-qr">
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
          <p>
            {qr.saved_by_name === null
              ? sst(language, "qr_at", momentText(qr.saved_at))
              : sst(
                  language,
                  "qr_by",
                  momentText(qr.saved_at),
                  qr.saved_by_name,
                )}
            {qr.source_type === "application/pdf" && (
              <span className="ui-sub2">{sst(language, "qr_from_pdf")}</span>
            )}
          </p>
        </div>
      )}
      <p className="ui-small ui-muted">{sst(language, "qr_note")}</p>
      {removing && (
        <Dialog
          actions={
            <button
              className="ui-btn danger"
              disabled={busy}
              onClick={remove}
              type="button"
            >
              {sst(language, "qr_remove")}
            </button>
          }
          busy={busy}
          closeLabel={sst(language, "cancel")}
          onClose={() => {
            if (!busy) setRemoving(false);
          }}
          title={sst(language, "qr_title")}
        >
          <p>{sst(language, "qr_remove_q")}</p>
        </Dialog>
      )}
    </Card>
  );
}
