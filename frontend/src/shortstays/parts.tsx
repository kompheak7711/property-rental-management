// R1 (DL-297): the parts of the Short stays page that its booking, calendar and form screens
// share, kept out of ShortStaysPage.tsx so no screen imports the page.

import { Chip, type Tone } from "../shell/ui";
import type { Language } from "../signInText";
import type { BookingStatus } from "./shortStaysClient";
import { hasText, st } from "./text";

const CHIPS: Record<BookingStatus, Tone> = {
  BOOKED: "info",
  CHECKED_IN: "ok",
  CHECKED_OUT: "neutral",
  CANCELLED: "neutral",
  NO_SHOW: "warn",
};

export function BookingChip({
  language,
  status,
}: {
  language: Language;
  status: BookingStatus;
}) {
  return <Chip tone={CHIPS[status]}>{st(language, `st_${status}`)}</Chip>;
}

/** "Studio", "1 bedroom"; a type the app does not know shows its code. */
export function unitTypeText(language: Language, type: string): string {
  const key = `t_${type}`;
  return hasText(key) ? st(language, key) : type;
}

export function nightsText(language: Language, nights: number): string {
  return nights === 1
    ? st(language, "nights1")
    : st(language, "nights", nights);
}
