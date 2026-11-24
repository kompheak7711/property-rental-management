// Accountant AI step 3 (DL-281): a bill API for the Expense form tests. The Accountant AI is on,
// a photo uploads at once, and a reading is finished on the first ask unless a test says so.

import { vi } from "vitest";

import type { BillApi, BillRead, BillReading } from "../ledger/billClient";

export const READ: BillRead = {
  supplier_id: "sup-1",
  supplier_name: "Sok Heng Hardware",
  supplier_read: "SOK HENG HARDWARE",
  bill_date: "2027-02-14",
  bill_number: "A-1182",
  currency: "USD",
  total_minor: 250,
  items: ["Tap washer x2"],
  account_code: "6050",
  account_name: "Repairs and maintenance",
  account_name_km: null,
  account_reason: "tap washers are repair parts",
  unit_id: "u-204",
  unit_number: "U204",
};

export function reading(
  status: BillReading["status"],
  result: BillRead | null = null,
): BillReading {
  return { id: "rd-1", status, why: null, result };
}

export function fakeBillApi(extra: Partial<BillApi> = {}): BillApi {
  let photos = 0;
  return {
    state: vi.fn(() => Promise.resolve({ enabled: true, limit_used: false })),
    addPhoto: vi.fn(() => {
      photos += 1;
      return Promise.resolve({
        id: `ph-${String(photos)}`,
        width: 1200,
        height: 1600,
      });
    }),
    photoUrl: vi.fn(
      (propertyId: string, photoId: string) =>
        `/api/v1/properties/${propertyId}/ledger/bill-photos/${photoId}`,
    ),
    askReading: vi.fn(() => Promise.resolve(reading("DONE", READ))),
    reading: vi.fn(() => Promise.resolve(reading("DONE", READ))),
    repeated: vi.fn(() => Promise.resolve([])),
    billOf: vi.fn(() =>
      Promise.resolve({
        photos: [],
        no_bill_reason: null,
        bill_number: null,
        repeat_of: [],
        repeat_reason: null,
        ai_read: null,
      }),
    ),
    ...extra,
  };
}

/** A small JPEG-looking file for the hidden file input. */
export function billFile(name = "bill.jpg", type = "image/jpeg"): File {
  return new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])], name, {
    type,
  });
}
