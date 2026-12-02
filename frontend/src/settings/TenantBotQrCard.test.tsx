// DL-299 (owner 29/11/2026, plan item F1, step 2): Settings has a second QR card, for the QR the
// Tenant bot's Pay with ABA QR sends; it warns when its QR code is not the Invoices' one.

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
  InvoiceQrError,
  type TenantBotQr,
  type TenantBotQrApi,
  tenantBotQrApi,
} from "../invoiceQrClient";
import { TenantBotQrCard } from "./TenantBotQrCard";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, "cookie");
});

const PROPERTY = "11111111-1111-4111-8111-111111111111";
const SAME: TenantBotQr = {
  id: "33333333-3333-4333-8333-333333333333",
  source_type: "image/png",
  bytes: 52_000,
  saved_at: "2026-12-02T09:40:00+00:00",
  saved_by_name: "Kompheak",
  same_code_as_invoice_qr: true,
};
const OTHER: TenantBotQr = {
  ...SAME,
  id: "44444444-4444-4444-8444-444444444444",
  same_code_as_invoice_qr: false,
};
const WARNING =
  "This QR code is not the same as the one on Invoices. Tenants who use the Tenant bot will pay into a different account. Check that both are right.";
const NONE =
  "None saved. The Tenant bot sends the sticker from the card above, or asks the tenant to pay at the office when there is none.";

function fakeApi(
  first: TenantBotQr | null,
  saved: TenantBotQr = SAME,
): TenantBotQrApi & {
  load: ReturnType<typeof vi.fn>;
  upload: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
} {
  return {
    load: vi.fn(() => Promise.resolve(first)),
    upload: vi.fn(() => Promise.resolve(saved)),
    remove: vi.fn(() => Promise.resolve()),
  };
}

function file(name: string, type: string, size = 2_000): File {
  const made = new File([new Uint8Array(8)], name, { type });
  Object.defineProperty(made, "size", { value: size });
  return made;
}

function show(api: TenantBotQrApi, onDone = vi.fn(), refresh = 0) {
  const shown = render(
    <TenantBotQrCard
      api={api}
      language="en"
      onDone={onDone}
      propertyId={PROPERTY}
      refresh={refresh}
    />,
  );
  return { onDone, rerender: shown.rerender };
}

describe("Settings, ABA QR code for the Tenant bot (DL-299)", () => {
  it("TEST-FE-2552 uploads the Tenant bot's QR and shows it whole, with who uploaded it", async () => {
    const api = fakeApi(null);
    const { onDone } = show(api);
    expect(
      await screen.findByRole("region", {
        name: "ABA QR code for the Tenant bot",
      }),
    ).toBeTruthy();
    expect(await screen.findByText(NONE)).toBeTruthy();
    fireEvent.change(screen.getByTestId("tenant-bot-qr-file"), {
      target: { files: [file("sticker.png", "image/png")] },
    });
    await waitFor(() => {
      expect(api.upload).toHaveBeenCalledTimes(1);
    });
    expect(api.upload.mock.calls[0]?.[0]).toBe(PROPERTY);
    expect(onDone).toHaveBeenCalledWith(
      true,
      "Tenant bot QR code saved. The Tenant bot sends it now.",
    );
    const picture = await screen.findByRole("img", {
      name: "Your Tenant bot QR code",
    });
    expect(picture.getAttribute("src")).toBe(
      `/properties/${PROPERTY}/tenant-bot-qr/picture?v=${SAME.id}`,
    );
    // The bot sends the picture whole: no QR code cut out of it.
    expect(screen.getAllByRole("img")).toHaveLength(1);
    expect(screen.getByText(/Uploaded .* by Kompheak/)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Upload a new one" }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        /The Tenant bot sends this picture as it is when a tenant taps Pay with ABA QR\. Invoices still print the QR code from the card above\./,
      ),
    ).toBeTruthy();
  });

  it("TEST-FE-2553 warns, and still saves, when the QR code is not the one on Invoices", async () => {
    const api = fakeApi(SAME, OTHER);
    const { onDone } = show(api);
    await screen.findByRole("img", { name: "Your Tenant bot QR code" });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.change(screen.getByTestId("tenant-bot-qr-file"), {
      target: { files: [file("other.jpg", "image/jpeg")] },
    });
    expect((await screen.findByRole("alert")).textContent).toBe(WARNING);
    expect(onDone).toHaveBeenCalledWith(
      true,
      "Tenant bot QR code saved. The Tenant bot sends it now.",
    );
    // Nothing to compare (no Invoice QR, or a code that cannot be read): no warning.
    api.upload.mockResolvedValueOnce({
      ...OTHER,
      same_code_as_invoice_qr: null,
    });
    fireEvent.change(screen.getByTestId("tenant-bot-qr-file"), {
      target: { files: [file("again.png", "image/png")] },
    });
    await waitFor(() => {
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });

  it("TEST-FE-2554 says why a file was refused, before sending or from the server's TENANT_BOT_QR code", async () => {
    const api = fakeApi(null);
    const { onDone } = show(api);
    await screen.findByText(NONE);
    const input = screen.getByTestId("tenant-bot-qr-file");
    fireEvent.change(input, {
      target: { files: [file("qr.gif", "image/gif")] },
    });
    expect(onDone).toHaveBeenLastCalledWith(
      false,
      "Use a JPG, PNG or PDF file.",
    );
    fireEvent.change(input, {
      target: { files: [file("qr.pdf", "application/pdf", 11 * 1024 * 1024)] },
    });
    expect(onDone).toHaveBeenLastCalledWith(
      false,
      "The file is larger than 10 MB.",
    );
    expect(api.upload).not.toHaveBeenCalled();
    api.upload.mockRejectedValueOnce(
      new InvoiceQrError(422, "TENANT_BOT_QR_QR_NOT_FOUND"),
    );
    fireEvent.change(input, {
      target: { files: [file("qr.png", "image/png")] },
    });
    await waitFor(() => {
      expect(onDone).toHaveBeenLastCalledWith(
        false,
        "No QR code can be read in this file. Try a clearer picture of the sticker.",
      );
    });
    api.upload.mockRejectedValueOnce(
      new InvoiceQrError(422, "TENANT_BOT_QR_PICTURE_TOO_SMALL"),
    );
    fireEvent.change(input, {
      target: { files: [file("qr.png", "image/png")] },
    });
    await waitFor(() => {
      expect(onDone).toHaveBeenLastCalledWith(
        false,
        "The picture is too small for a QR code.",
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

  it("TEST-FE-2555 removes the Tenant bot's QR after asking", async () => {
    const api = fakeApi(OTHER);
    const { onDone } = show(api);
    expect(await screen.findByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByText(
        "Remove the Tenant bot's QR code? The Tenant bot then sends the sticker from the card above, or asks the tenant to pay at the office when there is none.",
      ),
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
    await waitFor(() => {
      expect(api.remove).toHaveBeenCalledWith(PROPERTY);
    });
    expect(onDone).toHaveBeenCalledWith(true, "Tenant bot QR code removed.");
    expect(await screen.findByText(NONE)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("TEST-FE-2556 reads the card again when the Invoice QR changes, without blanking it", async () => {
    const api = fakeApi(SAME);
    const { rerender } = show(api);
    await screen.findByRole("img", { name: "Your Tenant bot QR code" });
    expect(api.load).toHaveBeenCalledTimes(1);
    api.load.mockResolvedValueOnce(OTHER);
    rerender(
      <TenantBotQrCard
        api={api}
        language="en"
        onDone={vi.fn()}
        propertyId={PROPERTY}
        refresh={1}
      />,
    );
    // The picture stays while it is read again.
    expect(
      screen.getByRole("img", { name: "Your Tenant bot QR code" }),
    ).toBeTruthy();
    expect((await screen.findByRole("alert")).textContent).toBe(WARNING);
    expect(api.load).toHaveBeenCalledTimes(2);
  });

  it("TEST-FE-2557 the client reads and sends the Tenant bot's QR at its own address", async () => {
    Object.defineProperty(document, "cookie", {
      configurable: true,
      value: "__Host-prm_csrf=token-1",
      writable: true,
    });
    const answer = (body: unknown, status = 200) =>
      Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { "Content-Type": "application/json" },
        }),
      );
    const fetchMock = vi.fn(() => answer({ data: OTHER, meta: {} }));
    vi.stubGlobal("fetch", fetchMock);
    const sent = file("sticker.pdf", "");
    expect(await tenantBotQrApi.upload(PROPERTY, sent)).toEqual(OTHER);
    const [path, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(path).toBe(`/properties/${PROPERTY}/tenant-bot-qr/picture`);
    expect(init.method).toBe("PUT");
    expect(init.body).toBe(sent);
    expect(init.headers).toEqual({
      "Content-Type": "application/pdf",
      "X-CSRF-Token": "token-1",
    });
    fetchMock.mockImplementationOnce(() =>
      answer({ data: { ...SAME, same_code_as_invoice_qr: null }, meta: {} }),
    );
    expect(await tenantBotQrApi.load(PROPERTY)).toEqual({
      ...SAME,
      same_code_as_invoice_qr: null,
    });
    const [loadPath] = fetchMock.mock.calls[1] as unknown as [string];
    expect(loadPath).toBe(`/properties/${PROPERTY}/tenant-bot-qr`);
    // An answer without the comparison is not the Tenant bot's QR.
    fetchMock.mockImplementationOnce(() =>
      answer({ data: { ...SAME, same_code_as_invoice_qr: "yes" }, meta: {} }),
    );
    await expect(tenantBotQrApi.load(PROPERTY)).rejects.toBeInstanceOf(
      InvoiceQrError,
    );
    fetchMock.mockImplementationOnce(() =>
      answer({ error: { code: "TENANT_BOT_QR_PICTURE_BLANK" } }, 422),
    );
    await expect(tenantBotQrApi.upload(PROPERTY, sent)).rejects.toMatchObject({
      status: 422,
      code: "TENANT_BOT_QR_PICTURE_BLANK",
    });
    fetchMock.mockImplementationOnce(() => answer({ data: null, meta: {} }));
    await tenantBotQrApi.remove(PROPERTY);
    const [removePath, removeInit] = fetchMock.mock.calls[4] as unknown as [
      string,
      RequestInit,
    ];
    expect(removePath).toBe(`/properties/${PROPERTY}/tenant-bot-qr/picture`);
    expect(removeInit.method).toBe("DELETE");
  });
});
