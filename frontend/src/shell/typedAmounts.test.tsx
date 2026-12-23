// T67: how a typed number is written is checked first, and nothing is deleted before that. An
// unclear form is refused (null). No number is read as larger than what was typed. TEST-FE-2899.
import { describe, expect, it } from "vitest";

import { centsOf } from "../hr/common";
import { basisPointsFromText, centsFromText } from "../products/productsClient";
import {
  type RuleUnit,
  ruleValueFromText,
} from "../settings/businessSettingsClient";
import { parseReading } from "../utilities/utilitiesData";

/** What was typed, and what it is read as; null when it is refused. */
type Forms = readonly (readonly [typed: string, expected: number | null])[];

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

describe("Typed amounts", () => {
  it("TEST-FE-2899 a typed amount is never read as larger than what was typed: dollars, percent, counts and meter readings check how the number is written, and refuse an unclear form", () => {
    const rule =
      (unit: RuleUnit) =>
      (typed: string): number | null =>
        ruleValueFromText(unit, typed);
    const readers: readonly (readonly [
      call: (typed: string) => string,
      read: (typed: string) => number | null,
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
      // The mark-up of a Product. A comma in it is another task: it is refused, never too large.
      [
        (typed) => `basisPointsFromText("${typed}")`,
        basisPointsFromText,
        [
          ["1%2", null],
          ["20%", 2_000],
          ["12.5", 1_250],
        ],
      ],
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
