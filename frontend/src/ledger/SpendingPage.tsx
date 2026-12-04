// General Ledger phase 6 step 6 part 2 (mock-up v76, app24/app26): Office › Ledger tabs
// Expense requests, Expenses and Supplier bills. Every role sends requests and reports
// (expenses.request); approving needs expenses.approve, and above the Expense limit
// expenses.approve_over_limit (the Owner); advances, bills and paying back need expenses.record.
// The server checks every right and every amount again and makes each journal entry.

import "../shell/screens.css";

import { Icon } from "../shell/icons";
import { type Language } from "../signInText";
import { BillsTab } from "./BillsTab";
import { RequestsTab } from "./RequestsTab";
import { ExpensesTab } from "./ExpensesTab";
import {
  type SpendingApi,
  spendingApi as defaultSpendingApi,
} from "./spendingClient";
import { type Rights } from "./spendingParts";
import { lt } from "./text";

export type SpendingTab = "exreqs" | "expenses" | "bills";

export interface SpendingPageProps {
  language: Language;
  propertyId: string;
  active: boolean;
  tab: SpendingTab;
  capabilities: ReadonlySet<string> | null;
  /** The signed-in person: nobody approves their own request. */
  actorId: string | null;
  api?: SpendingApi;
}

export function SpendingPage({
  language,
  propertyId,
  active,
  tab,
  capabilities,
  actorId,
  api = defaultSpendingApi,
}: SpendingPageProps) {
  const may = (capability: string) =>
    capabilities === null || capabilities.has(capability);
  const rights: Rights = {
    send: may("expenses.request"),
    approve: may("expenses.approve"),
    overLimit: may("expenses.approve_over_limit"),
    pay: may("expenses.record"),
  };
  if (propertyId === "") {
    return (
      <div className="ui-notice warn" role="status">
        <Icon name="alert" />
        <p>{lt(language, "no_property")}</p>
      </div>
    );
  }
  if (tab === "exreqs")
    return (
      <RequestsTab
        active={active}
        actorId={actorId}
        api={api}
        language={language}
        propertyId={propertyId}
        rights={rights}
      />
    );
  if (tab === "expenses")
    return (
      <ExpensesTab
        active={active}
        api={api}
        language={language}
        propertyId={propertyId}
        rights={rights}
      />
    );
  return (
    <BillsTab
      active={active}
      api={api}
      language={language}
      propertyId={propertyId}
      rights={rights}
    />
  );
}
