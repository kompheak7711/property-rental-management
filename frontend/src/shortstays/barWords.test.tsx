// U10 (DL-316; the owner's answer Q5 in DL-304): the booking colours stay, and every booking bar
// also has words, so no state is shown by colour alone: under the guest's name the bar says
// Booked, Checked in, Checked out or Booking site, and Not paid (the orange dot) and Also on
// <site> (the red outline) when they are true. A screen reader hears the same words.

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Language } from "../signInText";
import type {
  BookingSource,
  BookingStatus,
  CalendarUnit,
  StayCalendar,
} from "./shortStaysClient";
import { StayChart } from "./StayChart";

afterEach(() => {
  cleanup();
});

const DAYS = ["2026-11-04", "2026-11-05", "2026-11-06"];

function unit(
  number: string,
  guest: string,
  status: BookingStatus,
  source: BookingSource,
  paid: boolean,
  clash = false,
): CalendarUnit {
  return {
    unit_id: `u-${number}`,
    unit_number: number,
    unit_type: "STUDIO",
    status: "OCCUPIED",
    for_rent: true,
    monthly_rent_usd_cents: null,
    bookings: [
      {
        booking_id: `b-${number}`,
        booking_number: `ST${number}`,
        guest_name: guest,
        status,
        source,
        check_in_on: "2026-11-04",
        check_out_on: "2026-11-07",
        paid,
      },
    ],
    leases: [],
    reserved: false,
    site_holds: clash
      ? [
          {
            hold_id: `h-${number}`,
            site_name: "Agoda",
            start_on: "2026-11-04",
            end_on: "2026-11-07",
            clash: true,
          },
        ]
      : [],
  };
}

const CALENDAR: StayCalendar = {
  from: "2026-11-04",
  days: 3,
  today: "2026-11-04",
  units: [
    unit("101", "Paid Guest", "BOOKED", "WALK_IN", true),
    unit("102", "Unpaid Guest", "BOOKED", "PHONE", false),
    unit("103", "Staying Guest", "CHECKED_IN", "WALK_IN", true),
    unit("104", "Gone Guest", "CHECKED_OUT", "WALK_IN", true),
    unit("105", "Site Guest", "BOOKED", "BOOKING_SITE", true),
    unit("106", "Clash Guest", "BOOKED", "WALK_IN", true, true),
  ],
};

function draw(language: Language) {
  render(
    <StayChart
      calendar={CALENDAR}
      days={DAYS}
      language={language}
      mayBook
      onOpenBooking={vi.fn()}
    />,
  );
}

describe("Booking bar words", () => {
  it("TEST-FE-2568 every booking bar says its state in words under the guest's name, and its name says the same, in English and Khmer", () => {
    draw("en");
    for (const [guest, words, number] of [
      ["Paid Guest", "Booked", "101"],
      ["Unpaid Guest", "Booked · Not paid", "102"],
      ["Staying Guest", "Checked in", "103"],
      ["Gone Guest", "Checked out", "104"],
      ["Site Guest", "Booking site", "105"],
      ["Clash Guest", "Booked · Also on Agoda", "106"],
    ] as const) {
      const bar = screen.getByRole("link", {
        name: `${guest} · ${words} · ST${number}`,
      });
      // The words are drawn on the bar, not only read out.
      const state = bar.querySelector(".ss-bar-state");
      expect(state?.textContent).toBe(words);
      expect(bar.querySelector(".ss-bar-text")?.firstChild?.textContent).toBe(
        guest,
      );
    }
    cleanup();

    draw("km");
    const khmer = (guest: string) =>
      screen
        .getByRole("link", { name: new RegExp(`^${guest}`) })
        .querySelector(".ss-bar-state")?.textContent;
    expect(khmer("Paid Guest")).toBe("បានកក់");
    expect(khmer("Unpaid Guest")).toBe("បានកក់ · មិនទាន់បង់");
    expect(khmer("Staying Guest")).toBe("បានចូល");
    expect(khmer("Gone Guest")).toBe("បានចេញ");
    expect(khmer("Site Guest")).toBe("គេហទំព័រកក់");
    expect(khmer("Clash Guest")).toBe("បានកក់ · ក៏មាននៅ Agoda");
  });
});
