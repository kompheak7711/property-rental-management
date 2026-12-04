// Ledger design 5 (DL-345): the one read the Ledger Overview needs that no other page gives
// (backend ledger_overview.py, API-GL-017): cash in and out for this month and the 5 months
// before it, the suppliers added this month, and the To-do items. This client only reads.

import { list, maybeText, record, request, text, whole } from "./ledgerClient";

export interface CashFlowMonth {
  /** The first day of the month, "2027-09-01". */
  month: string;
  cash_in_cents: number;
  cash_out_cents: number;
}

export interface NewSupplier {
  id: string;
  name: string;
  added_on: string;
  added_by_name: string | null;
  /** The Expenses recorded with this supplier this month, not voided. */
  spent_cents: number;
}

/** One kind of waiting work. The card ignores a key it does not know. */
export interface OverviewTodo {
  key: string;
  count: number;
  total_cents: number;
  /** The page id that shows it, such as "expenses". */
  link: string;
}

export interface LedgerOverview {
  today: string;
  months: CashFlowMonth[];
  new_suppliers: NewSupplier[];
  todo: OverviewTodo[];
}

export interface LedgerOverviewApi {
  read: (propertyId: string) => Promise<LedgerOverview>;
}

export const ledgerOverviewApi: LedgerOverviewApi = {
  async read(propertyId) {
    const data = record(
      await request(
        `/api/v1/properties/${encodeURIComponent(propertyId)}/ledger/overview`,
      ),
    );
    return {
      today: text(data.today),
      months: list(data.months).map((item) => {
        const row = record(item);
        return {
          month: text(row.month),
          cash_in_cents: whole(row.cash_in_cents),
          cash_out_cents: whole(row.cash_out_cents),
        };
      }),
      new_suppliers: list(data.new_suppliers).map((item) => {
        const row = record(item);
        return {
          id: text(row.id),
          name: text(row.name),
          added_on: text(row.added_on),
          added_by_name: maybeText(row.added_by_name),
          spent_cents: whole(row.spent_cents),
        };
      }),
      todo: list(data.todo).map((item) => {
        const row = record(item);
        return {
          key: text(row.key),
          count: whole(row.count),
          total_cents: whole(row.total_cents),
          link: text(row.link),
        };
      }),
    };
  },
};
