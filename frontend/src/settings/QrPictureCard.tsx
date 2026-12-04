// A Settings card for one saved ABA QR picture (DL-270, DL-271, DL-299): it reads the QR in use,
// uploads a JPG, PNG or PDF (the server makes it one PNG and keeps every upload and removal, with
// who did it and when), and removes it after asking. The Invoice QR card and the Tenant bot's QR
// card differ only in their words and in what they show of the saved picture.

import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import {
  INVOICE_QR_MAX_BYTES,
  INVOICE_QR_TYPES,
  type InvoiceQr,
  InvoiceQrError,
  type QrPictureApi,
  invoiceQrFileType,
} from "../invoiceQrClient";
import { momentText } from "../shell/format";
import { Icon } from "../shell/icons";
import { Dialog } from "../shell/ui";
import type { Language } from "../signInText";
import { Card } from "./parts";
import { type SettingsTextKey, sst } from "./text";

// The server's refusal codes, without their INVOICE_QR_ or TENANT_BOT_QR_ start.
const PROBLEMS: Record<string, SettingsTextKey> = {
  FILE_TYPE_NOT_ALLOWED: "qr_e_type",
  FILE_NOT_ITS_TYPE: "qr_e_type",
  FILE_TOO_LARGE: "qr_e_big",
  FILE_UNREADABLE: "qr_e_read",
  PDF_NO_PAGE: "qr_e_read",
  FILE_EMPTY: "qr_e_read",
  PICTURE_TOO_LARGE: "qr_e_big",
  PICTURE_TOO_SMALL: "qr_e_small",
  PICTURE_BLANK: "qr_e_blank",
  QR_NOT_FOUND: "qr_e_none",
};

function problemOf(error: unknown): SettingsTextKey {
  if (!(error instanceof InvoiceQrError)) return "qr_e_failed";
  if (error.status === 401 || error.status === 403) return "qr_e_allowed";
  const code = error.code?.match(/^(?:INVOICE_QR|TENANT_BOT_QR)_(.+)$/)?.[1];
  return (code !== undefined ? PROBLEMS[code] : undefined) ?? "qr_e_failed";
}

/** The words that differ between the cards. */
export interface QrCardTexts {
  title: SettingsTextKey;
  none: SettingsTextKey;
  note: SettingsTextKey;
  saved: SettingsTextKey;
  removed: SettingsTextKey;
  removeQuestion: SettingsTextKey;
}

export function QrPictureCard<Q extends InvoiceQr>({
  language,
  propertyId,
  api,
  onDone,
  id,
  fileTestId,
  texts,
  pictures,
  warning,
  refresh = 0,
}: {
  language: Language;
  propertyId: string;
  api: QrPictureApi<Q>;
  /** The page's message line: what was saved, or why not. */
  onDone: (ok: boolean, text: string) => void;
  id: string;
  fileTestId: string;
  texts: QrCardTexts;
  /** What the card shows of the saved picture. */
  pictures: (qr: Q) => ReactNode;
  /** A warning about the saved QR, or null for none. */
  warning?: (qr: Q) => string | null;
  /** A new number reads the QR again, keeping what is shown meanwhile. */
  refresh?: number;
}) {
  // undefined while it is read; "failed" when it could not be read.
  const [qr, setQr] = useState<Q | null | undefined | "failed">(undefined);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const shown = useRef(propertyId);
  const readFor = useRef<string | null>(null);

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
    // Another Property starts empty; a refresh keeps what is shown until the answer comes.
    if (readFor.current !== propertyId) setQr(undefined);
    readFor.current = propertyId;
    if (propertyId !== "") load();
  }, [load, propertyId, refresh]);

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
        onDone(true, sst(language, texts.saved));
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
        onDone(true, sst(language, texts.removed));
      },
      (error: unknown) => {
        setBusy(false);
        setRemoving(false);
        onDone(false, sst(language, problemOf(error)));
      },
    );
  }

  const saved = qr !== undefined && qr !== null && qr !== "failed" ? qr : null;
  const warned =
    saved !== null && warning !== undefined ? warning(saved) : null;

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
      id={id}
      title={sst(language, texts.title)}
    >
      <input
        accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf"
        aria-label={sst(language, "qr_upload")}
        data-testid={fileTestId}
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
        <p>{sst(language, texts.none)}</p>
      ) : (
        <div className="ui-invoice-qr">
          {pictures(qr)}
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
      {warned !== null && (
        <div className="ui-notice warn" role="alert">
          <Icon name="alert" />
          <p>{warned}</p>
        </div>
      )}
      <p className="ui-small ui-muted">{sst(language, texts.note)}</p>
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
          title={sst(language, texts.title)}
        >
          <p>{sst(language, texts.removeQuestion)}</p>
        </Dialog>
      )}
    </Card>
  );
}
