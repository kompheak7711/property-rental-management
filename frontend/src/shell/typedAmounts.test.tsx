// T67: how a typed number is written is checked first, and nothing is deleted before that. An
// unclear form is refused (null). No number is read as larger than what was typed. TEST-FE-2899.
import { describe, expect, it } from "vitest";

import { centsFromText as cardCentsFromText } from "../aimanager/aiManagerClient";
import { centsOf } from "../hr/common";
import { centsOf as invoiceCentsOf } from "../invoices/invoicesData";
import { centsOf as leaseCentsOf } from "../leases/LeaseDialogs";
import { centsOf as depositCentsOf } from "../payments/depositMoney";
import {
  basisPointsFromText,
  centsFromText,
  quantityFromText,
} from "../products/productsClient";
import {
  type RuleUnit,
  ruleValueFromText,
} from "../settings/businessSettingsClient";
import { centsOf as stayCentsOf } from "../shortstays/StaySteps";
import { parseReading } from "../utilities/utilitiesData";

/** What was typed, and what it is read as (a quantity is text); null when it is refused. */
type Forms = readonly (readonly [
  typed: string,
  expected: number | string | null,
])[];

/** Dollars, in cents. */
const DOLLARS: Forms = [
  ["12.50", 1_250],
  ["12,50", 1_250],
  ["12,5", null],
  ["0,50", 50],
  [",50", null],
  ["1,250", 125_000],
  ["1,250.50", 125_050],
  ["1.250,50", 125_050],
  ["1 250", 125_000],
  ["12 50", null],
  ["1.250", null],
  ["48,000", 4_800_000],
  ["48.000", null],
  ["1,25,000", null],
  // Good today, and still good.
  ["1250", 125_000],
  ["12.5", 1_250],
  [" 12.50 ", 1_250],
  ["$12.50", 1_250],
  ["$1,250.00", 125_000],
  ["1,234,567.89", 123_456_789],
  // Refused today, and still refused.
  ["", null],
  ["-5", null],
  ["12 USD", null],
];

/** The boxes that hold at most 7 digits before the cents. */
const SEVEN_DIGITS: Forms = [["12,345,678", null]];

/** Percent, in basis points. */
const PERCENT: Forms = [
  ["12.50", 1_250],
  ["12,50", 1_250],
  ["12,5", null],
  ["0,50", 50],
  [",50", null],
  ["1,250", null],
  ["1,250.50", null],
  ["1.250,50", null],
  ["1 250", null],
  ["12 50", null],
  ["1.250", null],
  ["48,000", null],
  ["48.000", null],
  ["1,25,000", null],
  // A percent sign is taken at the end only.
  ["1%2", null],
  // Good today, and still good.
  ["10", 1_000],
  ["12.5%", 1_250],
];

/** Whole numbers: counts, days, minutes and meter readings. */
const WHOLE: Forms = [
  ["12.50", null],
  ["12,50", null],
  ["12,5", null],
  ["0,50", null],
  [",50", null],
  ["1,250", 1_250],
  ["1,250.50", null],
  ["1.250,50", null],
  ["1 250", null],
  ["12 50", null],
  ["1.250", null],
  ["48,000", 48_000],
  ["48.000", null],
  ["1,25,000", null],
  // Good today, and still good.
  ["0", 0],
  ["1250", 1_250],
  ["1,234,567", 1_234_567],
];

/** The mark-up of a Product, in basis points: a percent of at most 1000%. */
const MARK_UP: Forms = [
  ...PERCENT,
  ["20%", 2_000],
  ["20 %", 2_000],
  ["0", 0],
  ["1000", 100_000],
  ["1000.01", null],
  ["1000,01", null],
  ["-5", null],
  ["", null],
];

// A quantity comes back as text. The stock forms compare and send that text, not the typed one,
// so it must never hold a comma.

/** A quantity in pieces, sets or boxes: at most 9 digits. */
const WHOLE_QUANTITY: Forms = [
  ["1,250", "1250"],
  ["48,000", "48000"],
  ["123,456,789", "123456789"],
  ["12.50", null],
  ["12,50", null],
  ["12,5", null],
  ["1,250.50", null],
  ["1.250", null],
  ["1.250,50", null],
  ["12 50", null],
  ["1 250", null],
  ["1,25,000", null],
  ["1,234,567,890", null],
  ["1234567890", null],
  ["0", null],
  ["-5", null],
  ["", null],
  // Good today, and still good.
  ["2", "2"],
  ["1250", "1250"],
];

/** A quantity in metres, kilograms, litres or hours: 1,250 could be 1.25 or 1250. */
const PART_QUANTITY: Forms = [
  ["12,50", "12.50"],
  ["0,50", "0.50"],
  ["12,5", null],
  [",50", null],
  ["1,250", null],
  ["1,250.50", null],
  ["1.250,50", null],
  ["12 50", null],
  ["1 250", null],
  ["1.2345", null],
  ["1234567890", null],
  ["1234567890,50", null],
  ["0", null],
  ["0,00", null],
  ["-5", null],
  ["", null],
  // Good today, and still good. A dot before three digits marks decimals here.
  ["12.50", "12.50"],
  ["1.250", "1.250"],
  ["2.5", "2.5"],
  ["1250", "1250"],
];

describe("Typed amounts", () => {
  it("TEST-FE-2899 a typed amount is never read as larger than what was typed: dollars, percent, counts and meter readings check how the number is written, and refuse an unclear form", () => {
    const rule =
      (unit: RuleUnit) =>
      (typed: string): number | null =>
        ruleValueFromText(unit, typed);
    const readers: readonly (readonly [
      call: (typed: string) => string,
      read: (typed: string) => number | string | null,
      forms: Forms,
    ])[] = [
      [
        (typed) => `centsFromText("${typed}")`,
        centsFromText,
        [...DOLLARS, ...SEVEN_DIGITS, ["0", 0]],
      ],
      [
        (typed) => `centsOf("${typed}") of HR`,
        centsOf,
        [...DOLLARS, ...SEVEN_DIGITS, ["0", null]],
      ],
      [
        (typed) => `ruleValueFromText("USD_CENTS", "${typed}")`,
        rule("USD_CENTS"),
        [...DOLLARS, ["0", 0]],
      ],
      [
        (typed) => `ruleValueFromText("PERCENT", "${typed}")`,
        rule("PERCENT"),
        PERCENT,
      ],
      ...(["DAYS", "COUNT", "MINUTES", "HOURS", "METRES"] as const).map(
        (unit) =>
          [
            (typed: string) => `ruleValueFromText("${unit}", "${typed}")`,
            rule(unit),
            WHOLE,
          ] as const,
      ),
      [
        (typed) => `ruleValueFromText("DAY_OF_MONTH", "${typed}")`,
        rule("DAY_OF_MONTH"),
        [
          ["2,5", null],
          ["25", 25],
        ],
      ],
      [(typed) => `parseReading("${typed}")`, parseReading, WHOLE],
      // T67c: the boxes that refused every comma.
      ...(
        [
          ["payments/depositMoney", depositCentsOf],
          ["invoices/invoicesData", invoiceCentsOf],
          ["leases/LeaseDialogs", leaseCentsOf],
          ["shortstays/StaySteps", stayCentsOf],
        ] as const
      ).map(
        ([place, read]) =>
          [
            (typed: string) => `centsOf("${typed}") of ${place}`,
            read,
            [...DOLLARS, ...SEVEN_DIGITS, ["0", null]],
          ] as const,
      ),
      [
        (typed) => `centsFromText("${typed}") of aimanager/aiManagerClient`,
        cardCentsFromText,
        [...DOLLARS, ...SEVEN_DIGITS, ["0", 0]],
      ],
      [
        (typed) => `basisPointsFromText("${typed}")`,
        basisPointsFromText,
        MARK_UP,
      ],
      ...(
        [
          ["PIECE", WHOLE_QUANTITY],
          ["SET", WHOLE_QUANTITY],
          ["BOX", WHOLE_QUANTITY],
          ["METRE", PART_QUANTITY],
          ["KILOGRAM", PART_QUANTITY],
          ["LITRE", PART_QUANTITY],
          ["HOUR", PART_QUANTITY],
        ] as const
      ).map(
        ([unit, forms]) =>
          [
            (typed: string) => `quantityFromText("${typed}", "${unit}")`,
            (typed: string) => quantityFromText(typed, unit),
            forms,
          ] as const,
      ),
    ];
    for (const [call, read, forms] of readers) {
      for (const [typed, expected] of forms) {
        const got = read(typed);
        expect
          .soft(
            got,
            `${call(typed)} gave ${String(got)}, expected ${String(expected)}`,
          )
          .toBe(expected);
      }
    }
  });
});
