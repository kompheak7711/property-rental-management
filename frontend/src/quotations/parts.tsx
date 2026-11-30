// R1 (DL-297): the Quotation status chip, shared by the Quotations list and one Quotation, kept
// out of QuotationsPage.tsx so the detail never imports the page.

import type { ShellIcon } from "../shell/icons";
import { Chip, type Tone } from "../shell/ui";
import type { Language } from "../signInText";
import type { QuotationState } from "./quotationsClient";
import { qt } from "./text";

const CHIPS: Record<QuotationState, [Tone, ShellIcon | undefined]> = {
  WAITING: ["warn", "clock"],
  SIGNED: ["ok", "check"],
  REPLACED: ["neutral", undefined],
  REFUSED: ["neutral", "x"],
  EXPIRED: ["err", "alert"],
};

export function QuotationChip({
  language,
  state,
}: {
  language: Language;
  state: QuotationState;
}) {
  const [tone, icon] = CHIPS[state];
  return (
    <Chip icon={icon} tone={tone}>
      {qt(language, `st_${state}`)}
    </Chip>
  );
}
