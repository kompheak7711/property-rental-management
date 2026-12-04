// General Ledger phase 6 step 6: the Chart of accounts tab; every address is the chart or one
// account. Ledger design 6 (DL-346): Opening balances is its own tab under Accounting
// ("#/lopening"); its old address "#/chart/opening" still opens it.

import { useEffect } from "react";

import { hashForPage } from "../shell/navigation";
import { useHashDetail } from "../shell/useHashPage";
import type { Language } from "../signInText";
import type { LedgerApi } from "./ledgerClient";
import { LedgerPage, OPENING } from "./LedgerPage";
import type { OpeningApi } from "./openingClient";
import { OpeningBalances } from "./OpeningPage";

export function ChartPage({
  language,
  propertyId,
  active,
  capabilities,
  api,
}: {
  language: Language;
  propertyId: string;
  active: boolean;
  capabilities: ReadonlySet<string> | null;
  api?: LedgerApi;
}) {
  const detail = useHashDetail("chart");
  const old = detail === OPENING;
  useEffect(() => {
    if (active && old) window.location.replace(hashForPage("lopening"));
  }, [active, old]);
  if (old) return null;
  return (
    <LedgerPage
      active={active}
      api={api}
      capabilities={capabilities}
      language={language}
      propertyId={propertyId}
      tab="chart"
    />
  );
}

/** Ledger design 6 (DL-346): the Opening balances tab. Everyone with ledger.read sees the
 *  lines; only ledger.opening_balances (the Owner) types and posts them. */
export function OpeningTab({
  language,
  propertyId,
  active,
  capabilities,
  api,
}: {
  language: Language;
  propertyId: string;
  active: boolean;
  capabilities: ReadonlySet<string> | null;
  api?: OpeningApi;
}) {
  if (propertyId === "") return null;
  return (
    <OpeningBalances
      active={active}
      api={api}
      canEdit={
        capabilities === null || capabilities.has("ledger.opening_balances")
      }
      language={language}
      propertyId={propertyId}
    />
  );
}
