// Ledger design 5 (DL-345, LD-1 and LD-7, mock-up of 04/12/2026): the Ledger Overview, the first
// Ledger page. It answers "where is the money, and what needs me today" on one screen, as the
// best accounting apps open (Xero, QuickBooks, Zoho Books): Bank and cash, To do, Money customers
// owe, Bills to pay, This month, Cash in and out for 6 months, and Month end. Each card reads on
// its own and shows its own "Try again", so one slow or refused read never hides the others.
// Before the Ledger starts (or while its Opening balances wait) Getting started lists the setup.
// The page only reads; every number comes from the server's own reads and reports.

import "../shell/screens.css";
import "../reports/reports.css";

import { type ReactNode, useCallback } from "react";

import { PairedColumns } from "../reports/charts";
import { dayText, momentText } from "../shell/format";
import { Icon } from "../shell/icons";
import {
  hashForPage,
  isPageId,
  type PageId,
  pageAllowed,
} from "../shell/navigation";
import { PageHead } from "../shell/pageHead";
import { Chip } from "../shell/ui";
import { hashForShow } from "../shell/useHashPage";
import type { Language } from "../signInText";
import {
  type BooksCheck,
  type BooksCheckApi,
  booksCheckApi as defaultBooksCheckApi,
} from "./booksCheckClient";
import {
  type BankCash,
  type CashApi,
  cashApi as defaultCashApi,
} from "./cashClient";
import { accountName, money, useRead, Waiting } from "./LedgerPage";
import {
  type LedgerApi,
  ledgerApi as defaultLedgerApi,
  type MethodAccount,
  type PostingProblem,
  type Report,
  type ReportRow,
} from "./ledgerClient";
import {
  type MonthEnd,
  type MonthEndApi,
  monthEndApi as defaultMonthEndApi,
} from "./monthEndClient";
import {
  type OpeningApi,
  type OpeningSheet,
  openingApi as defaultOpeningApi,
} from "./openingClient";
import {
  type LedgerOverview,
  type LedgerOverviewApi,
  ledgerOverviewApi as defaultOverviewApi,
  type OverviewTodo,
} from "./overviewClient";
import {
  type ExpenseRequest,
  type SpendingApi,
  type SpendingForm,
  spendingApi as defaultSpendingApi,
  type SupplierBill,
} from "./spendingClient";
import { isLate } from "./spendingParts";
import { type LedgerTextKey, lt, monthLabel, monthShort } from "./text";

export interface LedgerOverviewPageProps {
  language: Language;
  propertyId: string;
  active: boolean;
  capabilities: ReadonlySet<string> | null;
  api?: LedgerOverviewApi;
  ledgerApi?: LedgerApi;
  cashApi?: CashApi;
  monthEndApi?: MonthEndApi;
  spendingApi?: SpendingApi;
  openingApi?: OpeningApi;
  booksCheckApi?: BooksCheckApi;
}

interface Read<T> {
  data: T | null;
  failed: boolean;
  reload: () => void;
}

/** A dollar amount; a minus amount is red with its minus (owner 04/12/2026, PRD answer 1). */
function Amount({ cents, big }: { cents: number; big?: boolean }) {
  const kind = big === true ? "ui-num ld-ov-big" : "ui-num";
  return (
    <span className={cents < 0 ? `${kind} ui-neg` : kind}>{money(cents)}</span>
  );
}

function shortNumber(value: number): string {
  return String(value >= 100 ? Math.round(value) : Math.round(value * 10) / 10);
}

/** "$25k", "$1.2M", "$800": the chart's axis and the change in cash under each month. */
export function compactMoney(cents: number, signed = false): string {
  const dollars = Math.abs(cents) / 100;
  const sign = cents < 0 ? "-" : signed && cents > 0 ? "+" : "";
  if (dollars >= 1_000_000)
    return `${sign}$${shortNumber(dollars / 1_000_000)}M`;
  if (dollars >= 1_000) return `${sign}$${shortNumber(dollars / 1_000)}k`;
  return `${sign}$${String(Math.round(dollars))}`;
}

function cents(value: ReportRow[string] | undefined): number {
  return typeof value === "number" ? value : 0;
}

/** A total line of a report, by the English name the server gives it (ledger_reports.py). */
function totalLine(report: Report, name: string): ReportRow | undefined {
  return report.rows.find((row) => row.line === "total" && row.name === name);
}

function previousMonth(day: string): string {
  const [year = 0, month = 1] = day.split("-").map(Number);
  return month === 1
    ? `${String(year - 1)}-12-01`
    : `${String(year)}-${String(month - 1).padStart(2, "0")}-01`;
}

function more(language: Language, first: string, count: number): string {
  return count > 1 ? lt(language, "ov_more", first, String(count - 1)) : first;
}

/** The card's content once every read it needs has come; its own "Try again" otherwise. */
function Loaded({
  language,
  reads,
  children,
}: {
  language: Language;
  reads: readonly Read<unknown>[];
  children: () => ReactNode;
}) {
  const failed = reads.filter((read) => read.failed);
  if (failed.length > 0 || reads.some((read) => read.data === null)) {
    return (
      <Waiting
        failed={failed.length > 0}
        language={language}
        onRetry={() => {
          for (const read of failed) read.reload();
        }}
      />
    );
  }
  return <>{children()}</>;
}

function Card({
  id,
  title,
  go,
  goText,
  wide,
  full,
  children,
}: {
  id: string;
  title: string;
  go?: string;
  goText?: string;
  /** Two columns wide from an iPad up. */
  wide?: boolean;
  /** The whole row (Getting started above the money cards). */
  full?: boolean;
  children: ReactNode;
}) {
  const size = full === true ? " full" : wide === true ? " wide" : "";
  return (
    <section aria-labelledby={id} className={`ui-card ld-ov-card${size}`}>
      <header className="ld-ov-h">
        <h2 id={id}>{title}</h2>
        {go !== undefined && (
          <a className="ui-btn link" href={go}>
            {goText}
          </a>
        )}
      </header>
      {children}
    </section>
  );
}

// ---------- Bank and cash ----------

function BankCashBody({
  language,
  cash,
}: {
  language: Language;
  cash: BankCash;
}) {
  if (cash.money_accounts.length === 0)
    return <p className="ui-muted">{lt(language, "ov_no_accounts")}</p>;
  // The last month whose bank statement lines were all ticked (Bank and cash, matched).
  const matched = [...cash.months]
    .reverse()
    .find((month) => month.matched)?.ends_on;
  const total = cash.money_accounts.reduce(
    (sum, account) => sum + account.balance_cents,
    0,
  );
  const rielOf = (code: string): number | null =>
    cash.riel?.code === code
      ? cash.riel.held_riel
      : cash.riel_bank?.code === code
        ? cash.riel_bank.held_riel
        : null;
  return (
    <>
      <ul className="ld-ov-rows">
        {cash.money_accounts.map((account) => {
          const bank = account.cash_kind.startsWith("BANK");
          const counted = cash.cash.find((book) => book.code === account.code)
            ?.count?.counted_on;
          const held = rielOf(account.code);
          return (
            <li className="ld-ov-acct" key={account.code}>
              <span className="ld-ov-name">
                <span className="ld-ov-code">{account.code}</span>
                {accountName(language, account)}
              </span>
              <Amount cents={account.balance_cents} />
              <span className="ld-ov-meta">
                {held !== null && (
                  <span className="ui-num">
                    {`${Math.round(held).toLocaleString("en-US")} ៛`}
                  </span>
                )}
                {bank ? (
                  matched === undefined ? (
                    <Chip tone="warn">{lt(language, "ov_not_matched")}</Chip>
                  ) : (
                    <Chip tone="ok">
                      {lt(language, "ov_matched", dayText(matched))}
                    </Chip>
                  )
                ) : counted === undefined ? (
                  <Chip tone="warn">{lt(language, "ov_not_counted")}</Chip>
                ) : (
                  <Chip tone="ok">
                    {lt(language, "ov_counted", dayText(counted))}
                  </Chip>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="ld-ov-foot">
        {lt(language, "ov_total")} <Amount cents={total} />
        {cash.rate !== null && (
          <>
            {" · "}
            {lt(
              language,
              "ov_rate",
              cash.rate.khr_per_usd.toLocaleString("en-US"),
            )}
          </>
        )}
      </p>
    </>
  );
}

// ---------- To do ----------

interface TodoLine {
  key: string;
  count: number;
  title: string;
  detail: string;
  href: string;
  tone: "err" | "warn" | "info";
  extra?: ReactNode;
}

function newSupplierLines(
  language: Language,
  overview: LedgerOverview,
  item: OverviewTodo,
  href: string,
): TodoLine {
  const shown = overview.new_suppliers.slice(0, 3);
  return {
    key: item.key,
    count: item.count,
    title: lt(language, "ov_td_new_sup"),
    detail: lt(language, "ov_td_new_sup_d", money(item.total_cents)),
    href,
    tone: "info",
    extra: (
      <ul className="ld-ov-sups">
        {shown.map((supplier) => (
          <li key={supplier.id}>
            {lt(
              language,
              "ov_sup_line",
              supplier.name,
              supplier.added_by_name ?? "—",
              dayText(supplier.added_on),
              money(supplier.spent_cents),
            )}
          </li>
        ))}
        {item.count > shown.length && (
          <li>
            {lt(language, "ov_n_more", String(item.count - shown.length))}
          </li>
        )}
      </ul>
    ),
  };
}

export function todoLines(
  language: Language,
  today: string,
  sources: {
    needs: readonly PostingProblem[] | null;
    requests: readonly ExpenseRequest[] | null;
    bills: readonly SupplierBill[] | null;
    overview: LedgerOverview | null;
  },
): TodoLine[] {
  const lines: TodoLine[] = [];
  const { needs, requests, bills, overview } = sources;
  if (needs !== null && needs.length > 0)
    lines.push({
      key: "needs",
      count: needs.length,
      title: lt(language, "ov_td_needs"),
      detail: lt(language, "ov_td_needs_d"),
      href: hashForPage("needscheck"),
      tone: "err",
    });
  if (requests !== null) {
    const waiting = requests.filter((request) => request.status === "WAITING");
    const first = waiting[0];
    if (first !== undefined)
      lines.push({
        key: "waiting",
        count: waiting.length,
        title: lt(language, "ov_td_wait"),
        detail: more(
          language,
          `${first.request_number} · ${first.description} · ${money(first.amount_cents)}`,
          waiting.length,
        ),
        href: hashForPage("exreqs"),
        tone: "warn",
      });
    const late = requests.filter(
      (request) => request.status !== "VOID" && isLate(request),
    );
    const oldest = late[0];
    if (oldest !== undefined)
      lines.push({
        key: "late",
        count: late.length,
        title: lt(language, "ov_td_late"),
        detail: more(
          language,
          `${oldest.request_number} · ${oldest.description}`,
          late.length,
        ),
        href: hashForPage("exreqs"),
        tone: "err",
      });
  }
  if (bills !== null && today !== "") {
    const overdue = bills
      .filter(
        (bill) =>
          bill.status !== "VOID" &&
          bill.still_to_pay_cents > 0 &&
          bill.due_date < today,
      )
      .sort((a, b) => a.due_date.localeCompare(b.due_date));
    const first = overdue[0];
    if (first !== undefined)
      lines.push({
        key: "bills",
        count: overdue.length,
        title: lt(language, "ov_td_bills"),
        detail: more(
          language,
          lt(
            language,
            "ov_td_due",
            first.supplier_name,
            money(first.still_to_pay_cents),
            dayText(first.due_date),
          ),
          overdue.length,
        ),
        href: hashForPage("bills"),
        tone: "err",
      });
  }
  // The server's own items (agreed with the thread "Tighten ledger money controls"): a key
  // this card does not know yet is left out, so the server can add kinds before the screen.
  for (const item of overview?.todo ?? []) {
    if (item.count <= 0 || !isPageId(item.link)) continue;
    const href = hashForPage(item.link);
    if (item.key === "new_suppliers" && overview !== null)
      lines.push(newSupplierLines(language, overview, item, href));
    // DL-377: records waiting for a decision (DL-372 to DL-374).
    else if (item.key === "expenses_waiting")
      lines.push({
        key: item.key,
        count: item.count,
        title: lt(language, "ov_td_exp_wait"),
        detail: lt(language, "ov_td_exp_wait_d", money(item.total_cents)),
        href,
        tone: "warn",
      });
    else if (item.key === "drafts_to_confirm")
      lines.push({
        key: item.key,
        count: item.count,
        title: lt(language, "ov_td_drafts"),
        detail: lt(language, "ov_td_drafts_d"),
        href,
        tone: "warn",
      });
    else if (item.key === "cash_counts_waiting")
      lines.push({
        key: item.key,
        count: item.count,
        title: lt(language, "ov_td_counts"),
        detail: lt(language, "ov_td_counts_d", money(item.total_cents)),
        href,
        tone: "warn",
      });
  }
  return lines;
}

function TodoBody({
  language,
  lines,
  partFailed,
  onRetry,
}: {
  language: Language;
  lines: readonly TodoLine[];
  partFailed: boolean;
  onRetry: () => void;
}) {
  return (
    <>
      {lines.length === 0 && !partFailed && (
        <p className="ld-ov-none">
          <Icon name="check" small /> {lt(language, "ov_todo_none")}
        </p>
      )}
      {lines.length > 0 && (
        <ul className="ld-ov-todo">
          {lines.map((line) => (
            <li className={line.tone} key={line.key}>
              <a href={line.href}>
                <span className="ld-ov-n ui-num">{line.count}</span>
                <span className="ld-ov-tt">
                  <b>{line.title}</b>
                  <span className="ui-sub2">{line.detail}</span>
                </span>
                <Icon name="chevron" small />
              </a>
              {line.extra}
            </li>
          ))}
        </ul>
      )}
      {partFailed && (
        <div className="ui-notice warn" role="status">
          <Icon name="alert" />
          <p>{lt(language, "ov_todo_part")}</p>
          <button className="ui-btn" onClick={onRetry} type="button">
            {lt(language, "retry")}
          </button>
        </div>
      )}
    </>
  );
}

// ---------- Money customers owe and Bills to pay ----------

const AGES: readonly [string, LedgerTextKey][] = [
  ["days_1_30", "ov_age_1"],
  ["days_31_60", "ov_age_2"],
  ["days_61_90", "ov_age_3"],
  ["over_90", "ov_age_4"],
];

function OweBody({ language, aging }: { language: Language; aging: Report }) {
  const total = aging.rows.find((row) => row.line === "total");
  const ages = AGES.map(([key, label]) => ({
    key,
    label,
    cents: cents(total?.[key]),
  }));
  const overdue = ages.reduce((sum, age) => sum + age.cents, 0);
  const shown = ages.filter((age) => age.cents !== 0);
  return (
    <>
      <div className="ld-ov-split">
        <div>
          <span className="ui-sub2">{lt(language, "ov_not_due")}</span>
          <Amount big cents={cents(total?.not_due)} />
        </div>
        <div>
          <span className="ui-sub2">{lt(language, "ov_overdue")}</span>
          <Amount big cents={overdue} />
        </div>
      </div>
      {shown.length === 0 ? (
        <p className="ld-ov-none">
          <Icon name="check" small /> {lt(language, "ov_none_late")}
        </p>
      ) : (
        <ul aria-label={lt(language, "ov_age_label")} className="ld-ov-ages">
          {shown.map((age) => (
            <li key={age.key}>
              <span>{lt(language, age.label)}</span>
              <span aria-hidden="true" className="ld-ov-track">
                <i
                  style={{
                    width: `${String(
                      overdue > 0
                        ? Math.max(2, Math.round((age.cents / overdue) * 100))
                        : 0,
                    )}%`,
                  }}
                />
              </span>
              <Amount cents={age.cents} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function BillsBody({
  language,
  today,
  bills,
}: {
  language: Language;
  today: string;
  bills: readonly SupplierBill[];
}) {
  const open = bills
    .filter((bill) => bill.status !== "VOID" && bill.still_to_pay_cents > 0)
    .sort((a, b) => a.due_date.localeCompare(b.due_date));
  if (open.length === 0)
    return (
      <p className="ld-ov-none">
        <Icon name="check" small /> {lt(language, "ov_no_bills")}
      </p>
    );
  const late = open.filter((bill) => bill.due_date < today);
  const coming = open.filter((bill) => bill.due_date >= today);
  const sum = (items: readonly SupplierBill[]) =>
    items.reduce((total, bill) => total + bill.still_to_pay_cents, 0);
  const next = coming[0];
  return (
    <>
      <div className="ld-ov-split">
        <div>
          <span className="ui-sub2">{lt(language, "ov_not_due")}</span>
          <Amount big cents={sum(coming)} />
        </div>
        <div>
          <span className="ui-sub2">{lt(language, "ov_overdue")}</span>
          <Amount big cents={sum(late)} />
        </div>
      </div>
      {next !== undefined && (
        <p className="ld-ov-foot">
          {lt(
            language,
            "ov_next_due",
            next.supplier_name,
            money(next.still_to_pay_cents),
            dayText(next.due_date),
          )}
        </p>
      )}
    </>
  );
}

// ---------- This month ----------

function MonthBody({
  language,
  today,
  pnl,
}: {
  language: Language;
  today: string;
  pnl: Report;
}) {
  const profit = totalLine(pnl, "Profit (or loss)");
  const income = cents(totalLine(pnl, "Total income")?.this_month);
  const made = cents(profit?.this_month);
  // Spending is everything the month's income paid for: the cost of products sold and the
  // expenses, so income less spending is the profit.
  const spending = income - made;
  const widest = Math.max(income, spending, 1);
  const bar = (value: number) =>
    `${String(Math.max(0, Math.round((value / widest) * 100)))}%`;
  const last = previousMonth(today === "" ? "2000-02-01" : today);
  return (
    <>
      <div className="ld-ov-profit">
        <span className="ui-sub2">
          {today === ""
            ? lt(language, "ov_month_t")
            : lt(
                language,
                "ov_profit",
                dayText(`${today.slice(0, 8)}01`),
                dayText(today),
              )}
        </span>
        <Amount big cents={made} />
        {today !== "" && (
          <span className="ui-sub2">
            {lt(
              language,
              "ov_last",
              monthLabel(language, last),
              money(cents(profit?.last_month)),
            )}
          </span>
        )}
      </div>
      <ul className="ld-ov-bars">
        <li>
          <span>{lt(language, "ov_income")}</span>
          <span aria-hidden="true" className="ld-ov-track">
            <i className="rp-s1" style={{ width: bar(income) }} />
          </span>
          <Amount cents={income} />
        </li>
        <li>
          <span>{lt(language, "ov_spending")}</span>
          <span aria-hidden="true" className="ld-ov-track">
            <i className="rp-s2" style={{ width: bar(spending) }} />
          </span>
          <Amount cents={spending} />
        </li>
      </ul>
    </>
  );
}

// ---------- Cash in and out ----------

function CashChartBody({
  language,
  overview,
}: {
  language: Language;
  overview: LedgerOverview;
}) {
  const columns = overview.months.map((month) => ({
    label: monthShort(language, Number(month.month.slice(5, 7))),
    tip: monthLabel(language, month.month),
    values: [month.cash_in_cents, month.cash_out_cents],
  }));
  const current = overview.months.at(-1);
  return (
    <>
      <PairedColumns
        axisFormat={(value) => compactMoney(value)}
        columns={columns}
        format={money}
        head={lt(language, "month")}
        series={[lt(language, "ov_in"), lt(language, "ov_out")]}
        title={lt(language, "ov_cash_t")}
        under={(column) =>
          compactMoney((column.values[0] ?? 0) - (column.values[1] ?? 0), true)
        }
        underLabel={lt(language, "ov_change")}
      />
      {current !== undefined && (
        <p className="ld-ov-foot">
          {lt(language, "ov_cash_note", monthLabel(language, current.month))}
        </p>
      )}
    </>
  );
}

// ---------- Month end ----------

function MonthEndBody({
  language,
  close,
  books,
}: {
  language: Language;
  close: MonthEnd;
  books: BooksCheck | null;
}) {
  const closed = close.months
    .filter((month) => month.status === "CLOSED")
    .sort((a, b) => a.starts_on.localeCompare(b.starts_on))
    .at(-1);
  const open = close.month;
  // Ledger design 7 (DL-347, owner test 05/12/2026): the server's month is the earliest open
  // month that has ended. Such a month is the next to close, not the open month of today, and
  // the card says how many ended months are still not closed.
  const ended = open !== null && open.ends_on < close.today;
  const waiting = close.months.filter(
    (month) => month.status !== "CLOSED" && month.ends_on < close.today,
  ).length;
  const look =
    books === null
      ? 0
      : books.lines.filter((line) => line.group !== "INFO").length;
  return (
    <ul className="ld-ov-rows">
      <li className="ld-ov-row">
        <span>
          {closed === undefined
            ? lt(language, "ov_no_closed")
            : monthLabel(language, closed.starts_on)}
        </span>
        {closed !== undefined && (
          <Chip icon="check" tone="ok">
            {lt(
              language,
              "ov_closed_on",
              closed.closed_at === null
                ? ""
                : momentText(closed.closed_at).slice(0, 10),
            )}
          </Chip>
        )}
      </li>
      {open !== null && open.status !== "CLOSED" && (
        <li className="ld-ov-row">
          <span>
            {ended
              ? lt(
                  language,
                  "ov_next_close",
                  monthLabel(language, open.starts_on),
                )
              : monthLabel(language, open.starts_on)}
          </span>
          {!ended ? (
            <Chip tone="info">{lt(language, "ov_open")}</Chip>
          ) : waiting > 1 ? (
            <Chip icon="alert" tone="warn">
              {lt(language, "ov_not_closed_n", String(waiting))}
            </Chip>
          ) : (
            <Chip tone="info">{lt(language, "ov_not_closed")}</Chip>
          )}
        </li>
      )}
      {books !== null && (
        <li className="ld-ov-row">
          <span>{lt(language, "ov_bc_row")}</span>
          {books.last_run === null ? (
            <Chip tone="neutral">{lt(language, "ov_bc_none")}</Chip>
          ) : look > 0 ? (
            <Chip icon="alert" tone="warn">
              {lt(language, "ov_bc_n", String(look))}
            </Chip>
          ) : (
            <Chip icon="check" tone="ok">
              {lt(language, "ov_bc_ok")}
            </Chip>
          )}
        </li>
      )}
    </ul>
  );
}

// ---------- Getting started ----------

interface SetupItem {
  key: string;
  title: string;
  detail: string;
  done: boolean;
  page: PageId;
  href: string;
}

export function setupItems(
  language: Language,
  opening: OpeningSheet,
  cash: BankCash,
  methods: readonly MethodAccount[],
  form: SpendingForm | null,
): SetupItem[] {
  const start =
    opening.opening?.start_date ??
    (opening.first_year === null
      ? null
      : `${String(opening.first_year)}-01-01`);
  const missing = methods.filter(
    (method) => method.kind === "PAYMENT" && method.account_code === null,
  );
  return [
    {
      key: "opening",
      title: lt(language, "gs_opening"),
      detail:
        start === null
          ? lt(language, "gs_opening_d0")
          : lt(language, "gs_opening_d", dayText(start)),
      done: opening.opening?.status === "POSTED",
      page: "chart",
      href: hashForPage("lopening"),
    },
    {
      key: "bank",
      title: lt(language, "gs_bank"),
      detail:
        cash.money_accounts.length === 0
          ? lt(language, "gs_bank_none")
          : cash.money_accounts
              .map((account) => accountName(language, account))
              .join(", "),
      done: cash.money_accounts.length > 0,
      page: "bankcash",
      href: hashForPage("bankcash"),
    },
    {
      key: "methods",
      title: lt(language, "gs_methods"),
      detail:
        missing.length === 0
          ? lt(language, "gs_methods_d")
          : lt(
              language,
              "gs_methods_n",
              missing.map((method) => method.name).join(", "),
            ),
      done: methods.length > 0 && missing.length === 0,
      page: "needscheck",
      href: hashForPage("needscheck"),
    },
    {
      key: "limits",
      title: lt(language, "gs_limits"),
      detail: lt(language, "gs_limits_d"),
      done:
        (form === null || form.expense_limit_cents !== null) &&
        (cash.petty?.float_cents ?? null) !== null,
      page: "settings",
      href: hashForPage("settings"),
    },
  ];
}

function SetupBody({
  language,
  items,
  capabilities,
  started,
}: {
  language: Language;
  items: readonly SetupItem[];
  capabilities: ReadonlySet<string> | null;
  started: boolean;
}) {
  return (
    <>
      <p className="ui-muted">
        {lt(language, started ? "gs_after" : "gs_before")}
      </p>
      <ul className="ld-ov-rows">
        {items.map((item) => (
          <li className="ld-ov-setup" key={item.key}>
            <span
              aria-hidden="true"
              className={item.done ? "ld-ov-dot ok" : "ld-ov-dot no"}
            >
              <Icon name={item.done ? "check" : "alert"} small />
            </span>
            <span className="ld-ov-tt">
              <b>{item.title}</b>
              <span className="ui-sub2">{item.detail}</span>
            </span>
            {item.done ? (
              <Chip icon="check" tone="ok">
                {lt(language, "gs_done")}
              </Chip>
            ) : pageAllowed(item.page, capabilities) ? (
              <a
                aria-label={`${lt(language, "gs_set_up")} ${item.title}`}
                className="ui-btn"
                href={item.href}
              >
                {lt(language, "gs_set_up")}
              </a>
            ) : (
              <span className="ui-sub2">{lt(language, "gs_owner")}</span>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

// ---------- The page ----------

export function LedgerOverviewPage({
  language,
  propertyId,
  active,
  capabilities,
  api = defaultOverviewApi,
  ledgerApi = defaultLedgerApi,
  cashApi = defaultCashApi,
  monthEndApi = defaultMonthEndApi,
  spendingApi = defaultSpendingApi,
  openingApi = defaultOpeningApi,
  booksCheckApi = defaultBooksCheckApi,
}: LedgerOverviewPageProps) {
  const may = (capability: string) =>
    capabilities === null || capabilities.has(capability);
  const on = active && propertyId !== "";
  const mayRequests = may("expenses.request");
  const mayBooks = may("accountant_ai.books_check");

  const opening = useRead<OpeningSheet>(
    on,
    useCallback(() => openingApi.read(propertyId), [openingApi, propertyId]),
  );
  const overview = useRead<LedgerOverview>(
    on,
    useCallback(() => api.read(propertyId), [api, propertyId]),
  );
  const cash = useRead<BankCash>(
    on,
    useCallback(() => cashApi.read(propertyId, null), [cashApi, propertyId]),
  );
  const needs = useRead<PostingProblem[]>(
    on,
    useCallback(
      () => ledgerApi.needsCheck(propertyId),
      [ledgerApi, propertyId],
    ),
  );
  const requests = useRead<ExpenseRequest[]>(
    on && mayRequests,
    useCallback(
      () => spendingApi.requests(propertyId),
      [spendingApi, propertyId],
    ),
  );
  const bills = useRead<SupplierBill[]>(
    on,
    useCallback(() => spendingApi.bills(propertyId), [spendingApi, propertyId]),
  );
  const aging = useRead<Report>(
    on,
    useCallback(
      () => ledgerApi.report(propertyId, "customer-aging", {}),
      [ledgerApi, propertyId],
    ),
  );
  const pnl = useRead<Report>(
    on,
    useCallback(
      () => ledgerApi.report(propertyId, "profit-and-loss", {}),
      [ledgerApi, propertyId],
    ),
  );
  const close = useRead<MonthEnd>(
    on,
    useCallback(
      () => monthEndApi.read(propertyId, null),
      [monthEndApi, propertyId],
    ),
  );
  const books = useRead<BooksCheck>(
    on && mayBooks,
    useCallback(
      () => booksCheckApi.read(propertyId),
      [booksCheckApi, propertyId],
    ),
  );

  const sheet = opening.data;
  const firstYear = sheet?.first_year ?? null;
  const start =
    sheet === null || firstYear === null
      ? null
      : (sheet.opening?.start_date ?? `${String(firstYear)}-01-01`);
  const started = sheet === null || (start !== null && sheet.today >= start);
  const setup =
    opening.failed ||
    (sheet !== null && (!started || sheet.opening?.status !== "POSTED"));

  // Getting started also needs the payment methods and the Expense limit; read only then.
  const methods = useRead<MethodAccount[]>(
    on && setup,
    useCallback(
      () => ledgerApi.methodAccounts(propertyId),
      [ledgerApi, propertyId],
    ),
  );
  const form = useRead<SpendingForm>(
    on && setup && mayRequests,
    useCallback(() => spendingApi.form(propertyId), [spendingApi, propertyId]),
  );

  if (propertyId === "") {
    return (
      <div className="ui-notice warn" role="status">
        <Icon name="alert" />
        <p>{lt(language, "no_property")}</p>
      </div>
    );
  }

  const today =
    overview.data?.today ??
    cash.data?.today ??
    sheet?.today ??
    close.data?.today ??
    "";
  const head = (
    <PageHead active={active} sub={<p>{lt(language, "hd_loverview")}</p>} />
  );

  const setupCard = setup && (
    <Card full={started} id="ld-ov-gs" title={lt(language, "gs_t")} wide>
      {sheet !== null && (
        <p className="ld-ov-chip">
          <Chip tone="info">
            {start === null
              ? lt(language, "gs_no_year")
              : lt(language, "gs_starts", dayText(start))}
          </Chip>
        </p>
      )}
      <Loaded
        language={language}
        reads={[opening, cash, methods, ...(mayRequests ? [form] : [])]}
      >
        {() =>
          sheet !== null &&
          cash.data !== null &&
          methods.data !== null && (
            <SetupBody
              capabilities={capabilities}
              items={setupItems(
                language,
                sheet,
                cash.data,
                methods.data,
                mayRequests ? form.data : null,
              )}
              language={language}
              started={started}
            />
          )
        }
      </Loaded>
    </Card>
  );

  if (!started) {
    return (
      <>
        {head}
        <div className="ld-ov">
          <div className="ld-ov-grid">
            {setupCard}
            <Card id="ld-ov-will" title={lt(language, "gs_will_t")}>
              <p className="ui-muted">{lt(language, "gs_will")}</p>
            </Card>
          </div>
        </div>
      </>
    );
  }

  const todoReads: Read<unknown>[] = [
    overview,
    needs,
    bills,
    ...(mayRequests ? [requests] : []),
  ];
  const todoFailed = todoReads.filter((read) => read.failed);
  const todoWaiting =
    todoFailed.length === 0 && todoReads.some((read) => read.data === null);

  return (
    <>
      {head}
      <div className="ld-ov">
        <div className="ld-ov-grid">
          {setupCard}
          <Card
            go={hashForPage("bankcash")}
            goText={lt(language, "ov_bank_go")}
            id="ld-ov-bank"
            title={lt(language, "ov_bank_t")}
            wide
          >
            <Loaded language={language} reads={[cash]}>
              {() =>
                cash.data !== null && (
                  <BankCashBody cash={cash.data} language={language} />
                )
              }
            </Loaded>
          </Card>
          <Card id="ld-ov-todo" title={lt(language, "ov_todo_t")}>
            {todoWaiting ? (
              <Waiting
                failed={false}
                language={language}
                onRetry={overview.reload}
              />
            ) : (
              <TodoBody
                language={language}
                lines={todoLines(language, today, {
                  needs: needs.data,
                  requests: mayRequests ? requests.data : [],
                  bills: bills.data,
                  overview: overview.data,
                })}
                onRetry={() => {
                  for (const read of todoFailed) read.reload();
                }}
                partFailed={todoFailed.length > 0}
              />
            )}
          </Card>
          <Card
            go={hashForShow("statements", "customer-aging")}
            goText={lt(language, "ov_owe_go")}
            id="ld-ov-owe"
            title={lt(language, "ov_owe_t")}
          >
            <Loaded language={language} reads={[aging]}>
              {() =>
                aging.data !== null && (
                  <OweBody aging={aging.data} language={language} />
                )
              }
            </Loaded>
          </Card>
          <Card
            go={hashForPage("bills")}
            goText={lt(language, "ov_bills_go")}
            id="ld-ov-bills"
            title={lt(language, "ov_bills_t")}
          >
            <Loaded language={language} reads={[bills]}>
              {() =>
                bills.data !== null && (
                  <BillsBody
                    bills={bills.data}
                    language={language}
                    today={today}
                  />
                )
              }
            </Loaded>
          </Card>
          <Card
            go={hashForShow("statements", "profit-and-loss")}
            goText={lt(language, "ov_month_go")}
            id="ld-ov-month"
            title={lt(language, "ov_month_t")}
          >
            <Loaded language={language} reads={[pnl]}>
              {() =>
                pnl.data !== null && (
                  <MonthBody language={language} pnl={pnl.data} today={today} />
                )
              }
            </Loaded>
          </Card>
          <Card
            go={hashForShow("statements", "cash-flow")}
            goText={lt(language, "ov_cash_go")}
            id="ld-ov-cash"
            title={lt(language, "ov_cash_t")}
            wide
          >
            <Loaded language={language} reads={[overview]}>
              {() =>
                overview.data !== null && (
                  <CashChartBody language={language} overview={overview.data} />
                )
              }
            </Loaded>
          </Card>
          <Card
            go={hashForPage("lclose")}
            goText={lt(language, "ov_close_go")}
            id="ld-ov-close"
            title={lt(language, "ov_close_t")}
          >
            <Loaded
              language={language}
              reads={mayBooks ? [close, books] : [close]}
            >
              {() =>
                close.data !== null && (
                  <MonthEndBody
                    books={mayBooks ? books.data : null}
                    close={close.data}
                    language={language}
                  />
                )
              }
            </Loaded>
          </Card>
        </div>
      </div>
    </>
  );
}
