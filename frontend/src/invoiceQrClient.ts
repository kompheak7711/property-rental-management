// DL-270 (owner 23/11/2026): the business's own ABA QR code, uploaded in Settings as a JPG,
// PNG or PDF and printed on every Invoice (the app's printed Invoice and the Telegram PDF).
// The server makes every upload into one PNG; the picture is read at
// /properties/{id}/invoice-qr/picture with the signed-in cookie. DL-271 (owner 25/11/2026): the
// upload is the full ABA sticker; ?part=qr gives only the QR code for the Invoice. DL-299 (owner
// 29/11/2026): the Tenant bot's own QR, at /properties/{id}/tenant-bot-qr, is sent whole by its
// Pay with ABA QR; its details say whether its QR code is the same as the Invoice QR's.

export interface InvoiceQr {
  id: string;
  source_type: "image/jpeg" | "image/png" | "application/pdf";
  bytes: number;
  saved_at: string;
  saved_by_name: string | null;
}

/** The Tenant bot's own QR (DL-299). */
export interface TenantBotQr extends InvoiceQr {
  /** True when its QR code says the same as the Invoice QR's; null when there is nothing to compare. */
  same_code_as_invoice_qr: boolean | null;
}

/** A saved QR picture's commands: the QR in use (or null when none is saved), upload, remove. */
export interface QrPictureApi<Q extends InvoiceQr> {
  load: (propertyId: string) => Promise<Q | null>;
  upload: (propertyId: string, file: File) => Promise<Q | null>;
  remove: (propertyId: string) => Promise<void>;
}

export type InvoiceQrApi = QrPictureApi<InvoiceQr>;
export type TenantBotQrApi = QrPictureApi<TenantBotQr>;

export const INVOICE_QR_TYPES = [
  "image/jpeg",
  "image/png",
  "application/pdf",
] as const;
export const INVOICE_QR_MAX_BYTES = 10 * 1024 * 1024;

export class InvoiceQrError extends Error {
  /** The server's refusal code (such as INVOICE_QR_FILE_UNREADABLE), when it gave one. */
  constructor(
    readonly status: number | null = null,
    readonly code: string | null = null,
  ) {
    super("The Invoice QR code command was not completed.");
    this.name = "InvoiceQrError";
  }
}

/**
 * The address of the picture; `version` (the upload's id) makes a new upload show at once.
 * "full" is the sticker as uploaded (the Tenant bot sends it); "qr" is only the QR code cut out
 * of it, as every Invoice prints it (DL-271).
 */
export function invoiceQrPictureUrl(
  propertyId: string,
  version: string,
  part: "full" | "qr" = "full",
): string {
  const address = `/properties/${encodeURIComponent(propertyId)}/invoice-qr/picture?v=${encodeURIComponent(version)}`;
  return part === "qr" ? `${address}&part=qr` : address;
}

/** The Tenant bot's picture, whole as it sends it (DL-299). */
export function tenantBotQrPictureUrl(
  propertyId: string,
  version: string,
): string {
  return `/properties/${encodeURIComponent(propertyId)}/tenant-bot-qr/picture?v=${encodeURIComponent(version)}`;
}

/** The file's type from its name when the browser gives none (some iPad files). */
export function invoiceQrFileType(file: File): string {
  if (file.type !== "") return file.type;
  const name = file.name.toLowerCase();
  if (name.endsWith(".pdf")) return "application/pdf";
  if (name.endsWith(".png")) return "image/png";
  if (name.endsWith(".jpg") || name.endsWith(".jpeg")) return "image/jpeg";
  return "";
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function csrfToken(): string {
  const prefix = "__Host-prm_csrf=";
  const entry = document.cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix));
  const token =
    entry === undefined ? "" : decodeURIComponent(entry.slice(prefix.length));
  if (token === "") throw new InvoiceQrError();
  return token;
}

function tenantBotQrOf(value: unknown): TenantBotQr | null {
  const qr = qrOf(value);
  if (qr === null) return null;
  const same = (value as Record<string, unknown>).same_code_as_invoice_qr;
  if (same !== null && typeof same !== "boolean") throw new InvoiceQrError();
  return { ...qr, same_code_as_invoice_qr: same };
}

function qrOf(value: unknown): InvoiceQr | null {
  if (value === null) return null;
  if (
    !isObject(value) ||
    typeof value.id !== "string" ||
    !INVOICE_QR_TYPES.includes(value.source_type as InvoiceQr["source_type"]) ||
    typeof value.bytes !== "number" ||
    typeof value.saved_at !== "string" ||
    (value.saved_by_name !== null && typeof value.saved_by_name !== "string")
  ) {
    throw new InvoiceQrError();
  }
  return {
    id: value.id,
    source_type: value.source_type as InvoiceQr["source_type"],
    bytes: value.bytes,
    saved_at: value.saved_at,
    saved_by_name: value.saved_by_name,
  };
}

async function send<Q extends InvoiceQr>(
  path: string,
  init: RequestInit,
  read: (value: unknown) => Q | null,
): Promise<Q | null> {
  let response: Response;
  try {
    response = await fetch(path, { credentials: "include", ...init });
  } catch {
    throw new InvoiceQrError();
  }
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const code =
      isObject(payload) &&
      isObject(payload.error) &&
      typeof payload.error.code === "string"
        ? payload.error.code
        : null;
    throw new InvoiceQrError(response.status, code);
  }
  if (!isObject(payload) || !("data" in payload)) throw new InvoiceQrError();
  return read(payload.data);
}

function qrPictureApi<Q extends InvoiceQr>(
  route: "invoice-qr" | "tenant-bot-qr",
  read: (value: unknown) => Q | null,
): QrPictureApi<Q> {
  const base = (propertyId: string) =>
    `/properties/${encodeURIComponent(propertyId)}/${route}`;
  return {
    load: (propertyId) => send(base(propertyId), { method: "GET" }, read),
    upload: async (propertyId, file) =>
      send(
        `${base(propertyId)}/picture`,
        {
          method: "PUT",
          headers: {
            "Content-Type": invoiceQrFileType(file),
            "X-CSRF-Token": csrfToken(),
          },
          body: file,
        },
        read,
      ),
    remove: async (propertyId) => {
      await send(
        `${base(propertyId)}/picture`,
        { method: "DELETE", headers: { "X-CSRF-Token": csrfToken() } },
        read,
      );
    },
  };
}

export const invoiceQrApi: InvoiceQrApi = qrPictureApi("invoice-qr", qrOf);
export const tenantBotQrApi: TenantBotQrApi = qrPictureApi(
  "tenant-bot-qr",
  tenantBotQrOf,
);
