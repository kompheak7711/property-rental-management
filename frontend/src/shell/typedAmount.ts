// DL-407: the one way to read a number that a person typed. How the number is written is checked
// first, and nothing is deleted before that. An unclear form is refused (null), so no number is
// ever read as larger than what was typed. Money stays in whole minor units.

/** Every whole number up to this many digits is exact, also in cents. */
const MOST_DIGITS = 11;

// Groups have three digits and one kind of separator. A comma or a dot before exactly two last
// digits marks the cents, and a dot also before one. A dot between groups is clear only when a
// comma and two cents follow: 1.250 alone could be 1.25 or 1,250. A dollar sign stands before or
// after the number.
const DOLLARS =
  /^(?:\$ ?)?((?:\d+|[1-9]\d{0,2}(?: \d{3})+)(?:\.\d{1,2}|,\d{2})?|[1-9]\d{0,2}(?:,\d{3})+(?:\.\d{1,2})?|[1-9]\d{0,2}(?:\.\d{3})+,\d{2})(?: ?\$)?$/;

// No groups: 1,250 percent could be 1.25 or 1250.
const PERCENT = /^(\d+(?:\.\d{1,2}|,\d{2})?)(?: ?%)?$/;

const WHOLE = /^(?:\d+|[1-9]\d{0,2}(?:,\d{3})+)$/;

// Riel has no cents, so a dot or a space between groups of three digits is clear.
const RIEL = /^(?:\d+|[1-9]\d{0,2}(?:(?:,\d{3})+|(?:\.\d{3})+|(?: \d{3})+))$/;

/** The digits of a whole number whose form was checked; null when there are too many. */
function digitsOf(checked: string, mostDigits: number): number | null {
  const digits = checked.replace(/[., ]/g, "");
  return digits.length > mostDigits ? null : Number(digits);
}

/** A checked number in hundredths: "1,250.5" is 125050. */
function hundredthsOf(
  checked: string | undefined,
  mostDigits: number,
): number | null {
  if (checked === undefined) return null;
  const part = /[.,](\d{1,2})$/.exec(checked);
  const whole = digitsOf(
    part === null ? checked : checked.slice(0, part.index),
    mostDigits,
  );
  if (whole === null) return null;
  return whole * 100 + Number((part?.[1] ?? "").padEnd(2, "0"));
}

/** Typed dollars in cents: 12.50, 12,50, 1,250.00, 1.250,50 and 1 250; null when not clear. */
export function typedCents(
  typed: string,
  mostDigits = MOST_DIGITS,
): number | null {
  return hundredthsOf(DOLLARS.exec(typed.trim())?.[1], mostDigits);
}

/** A typed percent in basis points: 12.5, 12,50 and 12.5%; null when not clear. */
export function typedBasisPoints(typed: string): number | null {
  return hundredthsOf(PERCENT.exec(typed.trim())?.[1], MOST_DIGITS);
}

/** A typed count or meter reading: 1250 and 1,250; null when not clear. */
export function typedWhole(
  typed: string,
  mostDigits = MOST_DIGITS,
): number | null {
  const value = typed.trim();
  return WHOLE.test(value) ? digitsOf(value, mostDigits) : null;
}

/** Typed whole riel: 4100, 4,100, 4.100 and 4 100; null when not clear. */
export function typedRiel(typed: string): number | null {
  const value = typed.trim();
  return RIEL.test(value) ? digitsOf(value, MOST_DIGITS) : null;
}

// DL-409: a riel rate may have decimals after a dot. One to three digits, a dot and three digits
// are thousands: 4.100 is 4100, because 4.1 riel for a dollar is far outside the limits.
const RATE =
  /^([1-9]\d*|[1-9]\d{0,2}(?:(?:,\d{3})+|(?: \d{3})+))(?:\.(\d{1,6}))?$/;
const RATE_IN_THOUSANDS = /^[1-9]\d{0,2}\.\d{3}$/;

// The server has the same limits for a rate typed by hand (payway.py).
const LOWEST_RIEL_RATE = 3000;
const HIGHEST_RIEL_RATE = 6000;

export const RIEL_RATE_MESSAGE =
  "Enter the riel for one US dollar, from 3,000 to 6,000, for example 4,100 or 4,100.5.";

/**
 * A typed riel rate for one US dollar as plain text, its decimals as typed: 4,100.5 is "4100.5"
 * and 4.100 is "4100"; null when not clear or outside the limits.
 */
export function typedRielRate(typed: string): string | null {
  const value = typed.trim();
  const parts = RATE_IN_THOUSANDS.test(value)
    ? [value, value]
    : RATE.exec(value);
  if (parts === null) return null;
  const whole = (parts[1] ?? "").replace(/[., ]/g, "");
  const decimals = parts[2] ?? "";
  const riel = Number(whole);
  if (
    riel < LOWEST_RIEL_RATE ||
    riel > HIGHEST_RIEL_RATE ||
    (riel === HIGHEST_RIEL_RATE && /[1-9]/.test(decimals))
  )
    return null;
  return decimals === "" ? whole : `${whole}.${decimals}`;
}
