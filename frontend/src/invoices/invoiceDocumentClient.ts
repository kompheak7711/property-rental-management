// U9 (DL-303, owner 29/11 and 2/12/2026): the Invoice page comes from the server. It is the same
// page the Tenant bot sends as a PDF (DL-302), so the screen, the paper and Telegram never
// differ. The page is read with the signed-in cookie; Print Invoice opens its PDF.

export interface InvoiceDocumentApi {
  /** The Invoice page as HTML, for a frame where no script runs. */
  page: (invoiceId: string) => Promise<string>;
  /** The address of the same page as a PDF, opened in a new tab to print. */
  pdfUrl: (invoiceId: string) => string;
}

export class InvoiceDocumentError extends Error {
  constructor(readonly status: number | null = null) {
    super("The Invoice page could not be read.");
    this.name = "InvoiceDocumentError";
  }
}

function base(invoiceId: string): string {
  return `/api/v1/invoices/${encodeURIComponent(invoiceId)}/document`;
}

export const invoiceDocumentApi: InvoiceDocumentApi = {
  page: async (invoiceId) => {
    let response: Response;
    try {
      response = await fetch(base(invoiceId), {
        credentials: "include",
        headers: { Accept: "text/html" },
      });
    } catch {
      throw new InvoiceDocumentError();
    }
    if (!response.ok) throw new InvoiceDocumentError(response.status);
    return response.text();
  },
  pdfUrl: (invoiceId) => `${base(invoiceId)}.pdf`,
};
