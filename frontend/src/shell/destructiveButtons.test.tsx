// U2 (DL-306): every button that deletes, cancels, ends, removes or disables something is red
// (the `.ui-btn.danger` style of DL-277), at every width. DL-277 made the first ones red and
// listed these as still plain; this test keeps each of them red.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/** File, the text key of the button's words, and the button as people know it. */
const DESTRUCTIVE: readonly (readonly [string, string, string])[] = [
  ["invoices/InvoiceDetail.tsx", "act_delete_draft", "Invoice Delete Draft"],
  ["leases/LeaseDetail.tsx", "cancel_draft", "Lease Cancel draft"],
  ["reservations/ReservationDetail.tsx", "cancel_res", "Cancel Reservation"],
  ["customers/CustomerDetail.tsx", "deactivate", "Customer Deactivate"],
  ["leases/LeaseParkingCard.tsx", "pe_end", "Parking End agreement"],
  ["settings/UsersTab.tsx", "dis_btn", "Users Disable"],
  ["settings/UsersTab.tsx", "se_revoke", "Users End all sessions"],
  ["telegram/LinkedTenantsPage.tsx", "remove", "Telegram Remove link"],
  ["shortstays/StaySteps.tsx", "can_b", "Short stay Cancel the booking"],
  ["letters/LettersPage.tsx", "term", "Letters End the Lease"],
];

/** The class of each button or button-styled link whose words use the key. */
function classesOf(file: string, key: string): string[] {
  const source = readFileSync(join(import.meta.dirname, "..", file), "utf8");
  const found: string[] = [];
  for (const match of source.matchAll(
    /<(button|a)\b([^>]*)>([\s\S]{0,400}?)<\/\1>/g,
  )) {
    const [, , attributes = "", body = ""] = match;
    if (!body.includes(`"${key}")`)) continue;
    if (body.includes("ui-sr")) continue; // a column heading for screen readers
    found.push(/className="([^"]*)"/.exec(attributes)?.[1] ?? "");
  }
  return found;
}

describe("Destructive buttons are red (U2, DL-306)", () => {
  it("TEST-FE-2562 Delete Draft, Cancel draft, Cancel Reservation, Deactivate, End agreement, Disable, End all sessions, Remove link, Cancel the booking and End the Lease are red", () => {
    for (const [file, key, name] of DESTRUCTIVE) {
      const classes = classesOf(file, key);
      expect(classes.length, name).toBeGreaterThan(0);
      for (const found of classes) {
        expect(found.split(" "), name).toContain("danger");
      }
    }
  });
});
