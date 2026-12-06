// DL-381 (app test 06/12/2026 bug 1): a refused command shows its reason. The server sends
// {"error": {"code", "message"}}; the five clients used to read only `detail`, so the reason
// never reached the screen.
import { afterEach, describe, expect, it, vi } from "vitest";

import { namedRefusal } from "./namedRefusal";
import { serverWords } from "./serverText";
import { HrError, hrApi } from "../hr/hrClient";
import { JointError, jointApi } from "../joint/jointClient";
import { ProductsError, productsApi } from "../products/productsClient";
import {
  BusinessSettingsError,
  businessSettingsApi,
} from "../settings/businessSettingsClient";
import { ShortStaysError, shortStaysApi } from "../shortstays/shortStaysClient";

function refusal(status: number, code: string, message: string) {
  return new Response(
    JSON.stringify({
      error: { code, message, fields: [], rule_ids: [], current_version: null },
      meta: { request_id: "r-1" },
    }),
    { status, headers: { "Content-Type": "application/json" } },
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("a refusal's reason reaches the screen (DL-381)", () => {
  it("TEST-FE-2760 the reason is read from the error envelope; a general answer names no reason", () => {
    expect(
      namedRefusal({
        error: {
          code: "PRODUCT_NAME_IN_USE",
          message: "Another product already has this name",
        },
      }),
    ).toEqual({
      code: "PRODUCT_NAME_IN_USE",
      message: "Another product already has this name",
    });
    expect(
      namedRefusal({
        error: { code: "REFUSED", message: "The note is at most 500 letters" },
      }),
    ).toEqual({ code: "REFUSED", message: "The note is at most 500 letters" });
    // The general answers keep each screen's own words for the status.
    for (const code of ["CONFLICT", "VALIDATION_ERROR", "NOT_FOUND"])
      expect(
        namedRefusal({ error: { code, message: "General words." } }),
      ).toBeNull();
    expect(namedRefusal({ detail: "old shape" })).toBeNull();
    expect(namedRefusal(null)).toBeNull();
    expect(namedRefusal({ error: { code: "X", message: " " } })).toBeNull();
  });

  it("TEST-FE-2761 Products, HR, Settings, Joint Inspections and Short stays keep the code and the English words", async () => {
    const cases: [() => Promise<unknown>, new (...args: never[]) => Error][] = [
      [() => productsApi.catalogue("p-1"), ProductsError],
      [() => hrApi.employees("p-1"), HrError],
      [() => businessSettingsApi.numbers("p-1"), BusinessSettingsError],
      [() => jointApi.list("p-1", "l-1"), JointError],
      [() => shortStaysApi.calendar("p-1", "2026-12-06", 7), ShortStaysError],
    ];
    for (const [call, kind] of cases) {
      vi.stubGlobal(
        "fetch",
        vi.fn(() =>
          Promise.resolve(
            refusal(
              409,
              "PRODUCT_NAME_IN_USE",
              "Another product already has this name",
            ),
          ),
        ),
      );
      const caught = await call().catch((error: unknown) => error);
      expect(caught).toBeInstanceOf(kind);
      expect(caught).toMatchObject({
        status: 409,
        code: "PRODUCT_NAME_IN_USE",
        detail: "Another product already has this name",
      });
      // A general answer leaves no reason, as before.
      vi.stubGlobal(
        "fetch",
        vi.fn(() =>
          Promise.resolve(
            refusal(409, "CONFLICT", "The request conflicts with the current"),
          ),
        ),
      );
      const general = await call().catch((error: unknown) => error);
      expect(general).toMatchObject({ status: 409, code: null, detail: null });
    }
  });

  it("TEST-FE-2762 Khmer screens show Khmer words for a known code, and the English reason for any other", () => {
    expect(
      serverWords("en", {
        code: "PRODUCT_NAME_IN_USE",
        message: "Another product already has this name",
      }),
    ).toBe("Another product already has this name");
    expect(
      serverWords("km", {
        code: "PRODUCT_NAME_IN_USE",
        message: "Another product already has this name",
      }),
    ).toBe("ផលិតផលមួយផ្សេងទៀត មានឈ្មោះនេះរួចហើយ។ សូមប្រើឈ្មោះផ្សេង។");
    expect(
      serverWords("km", {
        code: "REFUSED",
        message: "The note is at most 500 letters",
      }),
    ).toContain("(The note is at most 500 letters)");
  });
});
