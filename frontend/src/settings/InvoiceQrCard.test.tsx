// DL-270 (owner 23/11/2026): the business's own ABA QR code in Settings and on the printed Invoice.

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  type InvoiceQr,
  type InvoiceQrApi,
  InvoiceQrError,
  invoiceQrApi,
} from "../invoiceQrClient";
import { useInvoiceQr } from "../invoices/InvoiceDocument";
import { InvoiceQrCard } from "./InvoiceQrCard";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, "cookie");
});

const PROPERTY = "11111111-1111-4111-8111-111111111111";
const SAVED: InvoiceQr = {
  id: "22222222-2222-4222-8222-222222222222",
  source_type: "application/pdf",
  bytes: 42_000,
  saved_at: "2026-11-23T09:40:00+00:00",
  saved_by_name: "Kompheak",
};

function fakeApi(first: InvoiceQr | null): InvoiceQrApi & {
  upload: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
} {
  return {
    load: vi.fn(() => Promise.resolve(first)),
    upload: vi.fn(() => Promise.resolve(SAVED)),
    remove: vi.fn(() => Promise.resolve()),
  };
}

function file(name: string, type: string, size = 2_000): File {
  const made = new File([new Uint8Array(8)], name, { type });
  Object.defineProperty(made, "size", { value: size });
  return made;
}

function show(api: InvoiceQrApi, onDone = vi.fn()) {
  render(
    <InvoiceQrCard
      api={api}
      language="en"
      onDone={onDone}
      propertyId={PROPERTY}
    />,
  );
  return onDone;
}

describe("Settings, ABA QR code on Invoices (DL-270)", () => {
  it("TEST-FE-2396 uploads a PDF of the QR and shows it with who uploaded it", async () => {
    const api = fakeApi(null);
    const onDone = show(api);
    expect(await screen.findByText(/No QR code uploaded yet/)).toBeTruthy();
    fireEvent.change(screen.getByTestId("invoice-qr-file"), {
      target: { files: [file("aba-qr.pdf", "application/pdf")] },
    });
    await waitFor(() => {
      expect(api.upload).toHaveBeenCalledTimes(1);
    });
    expect(api.upload.mock.calls[0]?.[0]).toBe(PROPERTY);
    expect(onDone).toHaveBeenCalledWith(
      true,
      "QR code saved. Every Invoice uses it now.",
    );
    const whole = await screen.findByRole("img", {
      name: "Your ABA QR sticker",
    });
    expect(whole.getAttribute("src")).toBe(
      `/properties/${PROPERTY}/invoice-qr/picture?v=${SAVED.id}`,
    );
    expect(
      screen.getByRole("img", { name: "Your ABA QR code" }).getAttribute("src"),
    ).toBe(`/properties/${PROPERTY}/invoice-qr/picture?v=${SAVED.id}&part=qr`);
    expect(
      screen.getByText("Tenant bot shows, while it has no QR of its own"),
    ).toBeTruthy();
    expect(screen.getByText("Invoices print")).toBeTruthy();
    expect(screen.getByText(/Uploaded .* by Kompheak/)).toBeTruthy();
    expect(screen.getByText("From a PDF (its first page)")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Upload a new one" }),
    ).toBeTruthy();
  });

  it("TEST-FE-2397 refuses another file type or a large file before sending, and says why the server refused", async () => {
    const api = fakeApi(null);
    const onDone = show(api);
    await screen.findByText(/No QR code uploaded yet/);
    const input = screen.getByTestId("invoice-qr-file");
    fireEvent.change(input, {
      target: { files: [file("qr.gif", "image/gif")] },
    });
    expect(onDone).toHaveBeenLastCalledWith(
      false,
      "Use a JPG, PNG or PDF file.",
    );
    fireEvent.change(input, {
      target: { files: [file("qr.jpg", "image/jpeg", 11 * 1024 * 1024)] },
    });
    expect(onDone).toHaveBeenLastCalledWith(
      false,
      "The file is larger than 10 MB.",
    );
    expect(api.upload).not.toHaveBeenCalled();

    api.upload.mockRejectedValueOnce(
      new InvoiceQrError(422, "INVOICE_QR_FILE_UNREADABLE"),
    );
    // An iPad file may come with no type: its name says it.
    fireEvent.change(input, { target: { files: [file("qr.PNG", "")] } });
    await waitFor(() => {
      expect(onDone).toHaveBeenLastCalledWith(
        false,
        "The file cannot be read. Try another picture of the QR code.",
      );
    });
    api.upload.mockRejectedValueOnce(new InvoiceQrError(403, null));
    fireEvent.change(input, {
      target: { files: [file("qr.png", "image/png")] },
    });
    await waitFor(() => {
      expect(onDone).toHaveBeenLastCalledWith(
        false,
        "Only a person who can change Settings can do this.",
      );
    });
  });

  it("TEST-FE-2398 removes the QR after asking", async () => {
    const api = fakeApi(SAVED);
    const onDone = show(api);
    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByText(/Invoices go back to how they were/),
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
    await waitFor(() => {
      expect(api.remove).toHaveBeenCalledWith(PROPERTY);
    });
    expect(onDone).toHaveBeenCalledWith(true, "QR code removed.");
    expect(await screen.findByText(/No QR code uploaded yet/)).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("TEST-FE-2399 the client sends the file as it is with the CSRF token and reads the server's code", async () => {
    Object.defineProperty(document, "cookie", {
      configurable: true,
      value: "__Host-prm_csrf=token-1",
      writable: true,
    });
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify({ data: SAVED, meta: {} }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const sent = file("qr.pdf", "");
    expect(await invoiceQrApi.upload(PROPERTY, sent)).toEqual(SAVED);
    const [path, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(path).toBe(`/properties/${PROPERTY}/invoice-qr/picture`);
    expect(init.method).toBe("PUT");
    expect(init.body).toBe(sent);
    expect(init.headers).toEqual({
      "Content-Type": "application/pdf",
      "X-CSRF-Token": "token-1",
    });

    fetchMock.mockImplementationOnce(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            error: { code: "INVOICE_QR_PICTURE_BLANK", message: "x" },
          }),
          { status: 422 },
        ),
      ),
    );
    await expect(invoiceQrApi.upload(PROPERTY, sent)).rejects.toMatchObject({
      status: 422,
      code: "INVOICE_QR_PICTURE_BLANK",
    });
    fetchMock.mockImplementationOnce(() =>
      Promise.resolve(
        new Response(JSON.stringify({ data: null, meta: {} }), { status: 200 }),
      ),
    );
    expect(await invoiceQrApi.load(PROPERTY)).toBeNull();
  });

  it("TEST-FE-2400 the printed Invoice takes only the QR cut out of the uploaded sticker; with none saved, or while it cannot be read, it has no QR picture (DL-295)", async () => {
    function Shown({ api }: { api: Pick<InvoiceQrApi, "load"> | undefined }) {
      const { view } = useInvoiceQr(api, PROPERTY);
      return (
        <p data-testid="qr">
          {view.kind === "ready" ? `${view.kind} ${view.src}` : view.kind}
        </p>
      );
    }
    const { rerender } = render(
      <Shown api={{ load: () => Promise.resolve(null) }} />,
    );
    await waitFor(() => {
      expect(screen.getByTestId("qr").textContent).toBe("none");
    });
    rerender(<Shown api={{ load: () => Promise.resolve(SAVED) }} />);
    await waitFor(() => {
      expect(screen.getByTestId("qr").textContent).toBe(
        `ready /properties/${PROPERTY}/invoice-qr/picture?v=${SAVED.id}&part=qr`,
      );
    });
    rerender(<Shown api={{ load: () => Promise.reject(new Error("down")) }} />);
    await waitFor(() => {
      expect(screen.getByTestId("qr").textContent).toBe("failed");
    });
    expect(document.querySelector("img")).toBeNull();
  });

  it("TEST-FE-2401 says so when the file has no QR code that can be read (DL-271)", async () => {
    const api = fakeApi(null);
    const onDone = show(api);
    await screen.findByText(/No QR code uploaded yet/);
    api.upload.mockRejectedValueOnce(
      new InvoiceQrError(422, "INVOICE_QR_QR_NOT_FOUND"),
    );
    fireEvent.change(screen.getByTestId("invoice-qr-file"), {
      target: { files: [file("sticker.pdf", "application/pdf")] },
    });
    await waitFor(() => {
      expect(onDone).toHaveBeenLastCalledWith(
        false,
        "No QR code can be read in this file. Try a clearer picture of the sticker.",
      );
    });
    expect(screen.getByText(/Upload the full ABA sticker/)).toBeTruthy();
  });
});
