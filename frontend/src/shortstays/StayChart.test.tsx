// Browser test 25/11/2026: the calendar bars of one Unit have different React keys.
import { describe, expect, it } from "vitest";

import type { CalendarUnit } from "./shortStaysClient";
import { segmentsOf } from "./StayChart";

describe("StayChart segments", () => {
  it("TEST-FE-2493 (browser test 25/11/2026) two Leases of one Unit with a free night between are two bars with different keys", () => {
    const unit: CalendarUnit = {
      unit_id: "unit-1",
      unit_number: "U101",
      unit_type: "STUDIO",
      status: "VACANT",
      for_rent: true,
      monthly_rent_usd_cents: 30000,
      bookings: [],
      leases: [
        { lease_id: "l-1", start_date: "2026-11-01", end_date: "2026-11-02" },
        { lease_id: "l-2", start_date: "2026-11-04", end_date: "2026-11-05" },
      ],
      reserved: false,
      site_holds: [],
    };
    const days = [
      "2026-11-01",
      "2026-11-02",
      "2026-11-03",
      "2026-11-04",
      "2026-11-05",
    ];
    const segments = segmentsOf(unit, days);
    expect(segments.map((one) => [one.night.kind, one.length])).toEqual([
      ["LEASE", 2],
      ["FREE", 1],
      ["LEASE", 2],
    ]);
    const ids = segments.map((one) => one.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("calendar day names", () => {
  it("TEST-FE-2493 (browser test 25/11/2026) the calendar's day names are Khmer in Khmer, whatever dates the browser knows", async () => {
    const { weekdayName } = await import("./StayDates");
    // 25/11/2026 is a Wednesday.
    expect(weekdayName("km", "2026-11-25")).toBe("ពុ");
    expect(weekdayName("en", "2026-11-25")).toBe("Wed");
    expect(weekdayName("km", "2026-11-29")).toBe("អា");
  });
});
