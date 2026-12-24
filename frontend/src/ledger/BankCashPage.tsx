// General Ledger phase 6 step 6 part 3 (mock-up v76, app26 and app29): Office › Ledger tab
// Bank and cash. At each month end the bank book is matched to the ABA statement
// (ledger.reconcile) and the cash is counted (ledger.cash_count); Month-end close checks both.
// Move money (ledger.money_move), Top up petty cash (ledger.petty_cash) and Owner money
// (ledger.owner_money, the Owner) start here. The server checks every right and every amount
// again and makes each journal entry.

import "../shell/screens.css";

import { FormEvent, useCallback, useState } from "react";

import { centsFromText } from "../products/productsClient";
import { useCardLabels } from "../shell/cardLabels";
import { DateInput } from "../shell/DateInput";
import { dayText, momentText } from "../shell/format";
import { Icon } from "../shell/icons";
import { hashForPage } from "../shell/navigation";
import { typedRiel } from "../shell/typedAmount";
import { Chip, Dialog, SubTabPanel, SubTabs, useSubTab } from "../shell/ui";
import type { Language } from "../signInText";
import {
  type BankBook,
  type BankCash,
  type CashApi,
  cashApi as defaultCashApi,
  type CashBook,
  type CashMonth,
  type CountHold,
  type MoneyAccount,
  type MoneyRecordKind,
} from "./cashClient";
import { LedgerError } from "./ledgerClient";
import { accountName, money, useRead, Waiting } from "./LedgerPage";
import {
  AmountField,
  Done,
  Failure,
  FieldError,
  useBusy,
  useKeptFocus,
  useSave,
} from "./parts";
import { afterSave, savedText } from "./spendingParts";
import { lt, monthLabel } from "./text";
import { PageHeader } from "../shell/layouts";

export interface BankCashPageProps {
  language: Language;
  propertyId: string;
  active: boolean;
  capabilities: ReadonlySet<string> | null;
  api?: CashApi;
}

/** The open money dialog. It keeps the data it was opened with: a read of the page never takes the
 * dialog away, and never changes what a second press sends (DL-397). */
interface Opened {
  which: "move" | "owner" | "topup";
  data: BankCash;
}

const VIEWS = ["bank", "cash"] as const;

/** "410,000 ៛" */
function riel(amount: number): string {
  return `${Math.round(amount).toLocaleString("en-US")} ៛`;
}

/**
 * A statement balance can be below zero when the account is overdrawn
 * (owner 28/11/2026): a leading minus sign is allowed here only.
 */
function signedFromText(
  value: string,
  read: (text: string) => number | null,
): number | null {
  const plain = value.trim();
  if (!plain.startsWith("-")) return read(plain);
  const amount = read(plain.slice(1));
  return amount === null || amount === 0 ? null : -amount;
}

/** What riel is worth in cents at a rate of riel for one dollar. */
function rielCents(amount: number, rate: number): number {
  return Math.round((amount * 100) / rate);
}

/**
 * DL-411: true when dollars are more than 5%, and 1 cent for rounding, away from riel at a rate of
 * riel for one dollar. The same condition as `app.gl_move_money`, in whole numbers only.
 */
function farFromRate(cents: number, rielAmount: number, rate: number): boolean {
  const riel = BigInt(rielAmount);
  const perDollar = BigInt(rate);
  const away = BigInt(cents) * perDollar - riel * 100n;
  return (away < 0n ? -away : away) * 100n > 500n * riel + 100n * perDollar;
}

function EntryLink({ number }: { number: string | null }) {
  if (number === null) return <>—</>;
  return (
    <a className="ui-num" href={hashForPage("journal", number)}>
      {number}
    </a>
  );
}

function named(language: Language, account: MoneyAccount): string {
  return `${account.code} · ${accountName(language, account)}`;
}

export function BankCashPage({
  language,
  propertyId,
  active,
  capabilities,
  api = defaultCashApi,
}: BankCashPageProps) {
  const may = (capability: string) =>
    capabilities === null || capabilities.has(capability);
  const [month, setMonth] = useState<string | null>(null);
  // UX-16: Bank reconciliation and Cash count are underline tabs; the open one is kept in the
  // address ("?tab="), as on every other page with SubTabs.
  const [view, setView] = useSubTab(VIEWS, "bank");
  // Ledger design 2 (DL-342): one bank account is matched at a time, so the page shows one list
  // of bank lines, never two tables one under the other.
  const [bankCode, setBankCode] = useState<string | null>(null);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const { region, keepFocus } = useKeptFocus();
  // The newest read that has started. Until it ends the page shows the data of an older one, and no
  // money dialog can be opened with that (DL-397).
  const [newest, setNewest] = useState<symbol | null>(null);
  const read = useCallback(async () => {
    const round = Symbol();
    setNewest(round);
    return { page: await api.read(propertyId, month), round };
  }, [api, propertyId, month]);
  const answer = useRead(active && propertyId !== "", read);
  // DL-374: cash counts whose difference waits for the Owner, and the decided ones.
  const readHolds = useCallback(
    () => api.countHolds(propertyId),
    [api, propertyId],
  );
  const holdList = useRead<CountHold[]>(active && propertyId !== "", readHolds);
  // UX-45 (T53): null while the waiting counts are not known (still read, or the read failed).
  const holds = holdList.data;
  const owner = may("ledger.close");
  if (propertyId === "") {
    return (
      <div className="ui-notice warn" role="status">
        <Icon name="alert" />
        <p>{lt(language, "no_property")}</p>
      </div>
    );
  }
  const data = answer.data?.page ?? null;
  const upToDate = answer.data?.round === newest;
  const chosen = data?.month ?? null;
  const shownBank =
    data?.banks.find((bank) => bank.code === bankCode) ?? data?.banks[0];
  // Only a money dialog closes itself: a match or a count that is saved meanwhile never takes it
  // away.
  const saved = (text: string) => {
    setDone(text);
    answer.reload();
    holdList.reload();
  };
  const open = (which: Opened["which"]) => {
    if (data === null) return;
    setDone(null);
    setOpened({ which, data });
  };
  const shutDialog = () => {
    keepFocus();
    setOpened(null);
  };
  const dialog = {
    api,
    language,
    onClose: (notKnown: boolean) => {
      shutDialog();
      // The money may be recorded, so the old balances go until the page is read (DL-395).
      if (notKnown) answer.startOver();
    },
    onSaved: (text: string) => {
      shutDialog();
      saved(text);
    },
    propertyId,
  };
  return (
    <>
      <PageHeader
        actions={
          <>
            {may("ledger.petty_cash") && data?.petty !== null && (
              <button
                className="ui-btn"
                disabled={!upToDate}
                onClick={() => {
                  open("topup");
                }}
                aria-label={lt(language, "pt_t")}
                title={lt(language, "pt_t")}
                type="button"
              >
                <Icon name="plus" small />
                {lt(language, "b_topup")}
              </button>
            )}
            {may("ledger.owner_money") && (
              <button
                className="ui-btn"
                disabled={!upToDate}
                onClick={() => {
                  open("owner");
                }}
                aria-label={lt(language, "ow_t")}
                title={lt(language, "ow_t")}
                type="button"
              >
                <Icon name="customers" small />
                {lt(language, "b_capital")}
              </button>
            )}
            {/* DL-341: Transfer is the page's one filled button (owner rule DL-309). UI standard
                UX-10 (DL-388): the filled main button is the rightmost of the head. */}
            {may("ledger.money_move") && (
              <button
                className="ui-btn primary"
                disabled={!upToDate}
                onClick={() => {
                  open("move");
                }}
                aria-label={lt(language, "mm_t")}
                title={lt(language, "mm_t")}
                type="button"
              >
                <Icon name="swap" small />
                {lt(language, "b_transfer")}
              </button>
            )}
          </>
        }
        summary={lt(language, "hd_bankcash")}
      />
      <Done text={done} />
      {data !== null && (
        <>
          {(data.petty !== null ||
            data.riel !== null ||
            data.riel_bank !== null) && (
            <div className="ui-split bc-cards">
              {data.petty !== null && (
                <PettyCard language={language} petty={data.petty} />
              )}
              {data.riel !== null && (
                <RielCard language={language} riel={data.riel} />
              )}
              {data.riel_bank !== null && (
                <RielCard bank language={language} riel={data.riel_bank} />
              )}
            </div>
          )}
          {holds === null ? (
            // UX-45 (T53): the page says when the waiting counts are being read or cannot be read,
            // where their card goes.
            <Waiting
              failed={holdList.failed}
              failedText="cx_failed"
              language={language}
              onRetry={() => {
                keepFocus();
                holdList.reload();
              }}
            />
          ) : (
            <CountHoldsCard
              api={api}
              holds={holds.filter((hold) => hold.status === "WAITING")}
              language={language}
              onDone={saved}
              onNotKnown={() => {
                keepFocus();
                // The count may be refused, so the old page and its waiting counts go until they
                // are read (DL-395).
                answer.startOver();
                holdList.startOver();
              }}
              owner={owner}
              propertyId={propertyId}
            />
          )}
        </>
      )}
      <section
        aria-label={lt(language, "bc_t")}
        className="ui-card bc-work"
        ref={region}
        tabIndex={-1}
      >
        {data === null ? (
          <Waiting
            failed={answer.failed}
            language={language}
            onRetry={() => {
              keepFocus();
              answer.reload();
              if (holdList.failed) holdList.reload();
            }}
          />
        ) : (
          <>
            {chosen !== null && (
              <SubTabs
                current={view}
                idPrefix="bc-tab"
                label={lt(language, "bc_t")}
                onChange={(next) => {
                  setView(next === "cash" ? "cash" : "bank");
                }}
                tabs={VIEWS.map((which) => ({
                  id: which,
                  label: lt(language, which === "bank" ? "bc_bank" : "bc_cash"),
                }))}
              />
            )}
            {chosen === null ? (
              <p className="ui-empty">{lt(language, "bc_no_month")}</p>
            ) : (
              <SubTabPanel id={view} idPrefix="bc-tab">
                <div className="ui-field bc-narrow">
                  <label htmlFor="bc-month">{lt(language, "month")}</label>
                  <select
                    id="bc-month"
                    onChange={(event) => {
                      setDone(null);
                      setMonth(event.target.value);
                    }}
                    value={chosen.starts_on}
                  >
                    {data.months.map((item) => (
                      <option key={item.id} value={item.starts_on}>
                        {monthLabel(language, item.starts_on)}
                      </option>
                    ))}
                  </select>
                </div>
                {view === "bank" && data.banks.length > 1 && (
                  <div className="ui-field bc-narrow">
                    <label htmlFor="bc-bank">{lt(language, "bk_acct")}</label>
                    <select
                      id="bc-bank"
                      onChange={(event) => {
                        setDone(null);
                        setBankCode(event.target.value);
                      }}
                      value={shownBank?.code ?? ""}
                    >
                      {data.banks.map((bank) => (
                        <option key={bank.code} value={bank.code}>
                          {bank.code} · {accountName(language, bank)}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {view === "bank" ? (
                  shownBank === undefined ? (
                    <p className="ui-empty">{lt(language, "bc_no_bank")}</p>
                  ) : (
                    <BankPart
                      api={api}
                      bank={shownBank}
                      canMatch={may("ledger.reconcile")}
                      key={`${chosen.id}:${shownBank.code}`}
                      language={language}
                      month={chosen}
                      onDone={saved}
                      propertyId={propertyId}
                      showCode={data.banks.length > 1}
                    />
                  )
                ) : (
                  <CashPart
                    api={api}
                    canCount={may("ledger.cash_count")}
                    cash={data.cash}
                    holds={
                      holds === null
                        ? null
                        : holds.filter(
                            (hold) => hold.counted_on === chosen.ends_on,
                          )
                    }
                    limit={data.cash_count_limit_cents}
                    owner={owner}
                    key={chosen.id}
                    language={language}
                    month={chosen}
                    onDone={saved}
                    propertyId={propertyId}
                    rate={data.rate}
                  />
                )}
              </SubTabPanel>
            )}
          </>
        )}
      </section>
      {opened?.which === "move" && (
        <MoveDialog {...dialog} data={opened.data} />
      )}
      {opened?.which === "topup" && opened.data.petty !== null && (
        <TopUpDialog {...dialog} data={opened.data} petty={opened.data.petty} />
      )}
      {opened?.which === "owner" && (
        <OwnerDialog {...dialog} data={opened.data} />
      )}
    </>
  );
}

/* ---------- Petty cash and Riel cash ---------- */

function PettyCard({
  language,
  petty,
}: {
  language: Language;
  petty: NonNullable<BankCash["petty"]>;
}) {
  const room =
    petty.float_cents === null
      ? null
      : Math.max(0, petty.float_cents - petty.balance_cents);
  const waiting = petty.waiting.reduce((sum, row) => sum + row.amount_cents, 0);
  return (
    <section aria-labelledby="pc-title" className="ui-card">
      <h2 id="pc-title">{lt(language, "pt_card")}</h2>
      <dl className="ui-kv ui-amounts">
        <dt>{lt(language, "pt_float")}</dt>
        <dd className="ui-num">
          {petty.float_cents === null ? "—" : money(petty.float_cents)}
        </dd>
        <dt>{lt(language, "pt_bal")}</dt>
        <dd className="ui-num">{money(petty.balance_cents)}</dd>
        <dt>{lt(language, "pt_gap")}</dt>
        <dd className="ui-num">{room === null ? "—" : money(room)}</dd>
      </dl>
      {petty.waiting.length === 0 ? (
        <p className="ui-muted">{lt(language, "pt_open0")}</p>
      ) : (
        <p>
          {lt(
            language,
            "pt_open",
            String(petty.waiting.length),
            money(waiting),
          )}
          :{" "}
          {petty.waiting.map((row, index) => (
            <span key={row.request_number}>
              {index > 0 && ", "}
              <a
                className="ui-num"
                href={hashForPage("exreqs", row.request_number)}
              >
                {row.request_number}
              </a>
            </span>
          ))}
        </p>
      )}
      <p className="ui-muted">
        <Icon name="info" small /> {lt(language, "pt_n")}
      </p>
    </section>
  );
}

function RielCard({
  language,
  riel: held,
  bank = false,
}: {
  language: Language;
  riel: NonNullable<BankCash["riel"]>;
  /** The riel bank account rather than riel cash (owner 04/11/2026). */
  bank?: boolean;
}) {
  const titleId = bank ? "khb-title" : "kh-title";
  return (
    <section aria-labelledby={titleId} className="ui-card">
      <h2 id={titleId}>{lt(language, bank ? "kh_bt" : "kh_t")}</h2>
      <dl className="ui-kv ui-amounts">
        <dt>{lt(language, "kh_q")}</dt>
        <dd className="ui-num">{riel(held.held_riel)}</dd>
        <dt>
          {bank ? lt(language, "kh_bb", held.code) : lt(language, "kh_b")}
        </dt>
        <dd className="ui-num">{money(held.book_cents)}</dd>
        <dt>{lt(language, "kh_last")}</dt>
        <dd>
          {held.last_month_end === null ? (
            "—"
          ) : (
            <>
              {monthLabel(language, held.last_month_end)} ·{" "}
              <EntryLink number={held.last_entry_number} />
            </>
          )}
        </dd>
      </dl>
      <p className="ui-muted">
        <Icon name="info" small /> {lt(language, bank ? "kh_bn" : "kh_n")}
      </p>
    </section>
  );
}

/* ---------- Bank reconciliation ---------- */

function lineCents(line: BankBook["lines"][number]): number {
  return line.debit_cents - line.credit_cents;
}

/** A riel bank line in riel: money in adds, money out takes away. */
function lineRiel(line: BankBook["lines"][number]): number {
  const amount = line.riel_minor ?? 0;
  return line.debit_cents > 0 ? amount : -amount;
}

function BankPart({
  language,
  propertyId,
  bank,
  month,
  canMatch,
  showCode,
  api,
  onDone,
}: {
  language: Language;
  propertyId: string;
  bank: BankBook;
  month: CashMonth;
  canMatch: boolean;
  showCode: boolean;
  api: CashApi;
  onDone: (text: string) => void;
}) {
  const end = dayText(month.ends_on);
  const work = useBusy(language);
  // The riel bank account (owner 04/11/2026) is matched in riel, the dollar bank in dollars.
  const inRiel = bank.cash_kind === "BANK_KHR";
  const book = inRiel ? (bank.riel_held ?? 0) : bank.book_cents;
  const show = (amount: number) => (inRiel ? riel(amount) : money(amount));
  const amountOf = (line: BankBook["lines"][number]) =>
    inRiel ? lineRiel(line) : lineCents(line);
  const [statement, setStatement] = useState(
    inRiel ? String(book) : (book / 100).toFixed(2),
  );
  const [notYet, setNotYet] = useState<ReadonlySet<string>>(new Set());
  const linesTable = useCardLabels();
  const heading = showCode ? (
    <h3>
      {bank.code} · {accountName(language, bank)}
    </h3>
  ) : null;
  if (bank.match !== null && bank.match.status === "MATCHED") {
    return (
      <div>
        {heading}
        <p>
          <Chip icon="check" tone="ok">
            {lt(language, "bk_done")}
          </Chip>{" "}
          <span className="ui-muted">
            {lt(
              language,
              "bk_done_by",
              bank.match.by_name ?? lt(language, "by_unknown"),
              momentText(bank.match.at),
            )}
          </span>
        </p>
        <dl className="ui-kv ui-amounts">
          <dt>{lt(language, "bk_stmt", end)}</dt>
          <dd className="ui-num">
            {inRiel
              ? riel(bank.match.statement_riel ?? 0)
              : money(bank.match.statement_balance_cents)}
          </dd>
          <dt>{lt(language, "bk_book", end, bank.code)}</dt>
          <dd className="ui-num">{show(book)}</dd>
          {inRiel && (
            <>
              <dt>{lt(language, "bk_worth", end)}</dt>
              <dd className="ui-num">{money(bank.book_cents)}</dd>
            </>
          )}
        </dl>
      </div>
    );
  }
  if (month.status !== "OPEN") {
    return (
      <div>
        {heading}
        <p className="ui-muted">{lt(language, "bc_closed")}</p>
      </div>
    );
  }
  const typed = signedFromText(statement, inRiel ? typedRiel : centsFromText);
  const less = bank.lines
    .filter((line) => notYet.has(line.line_id))
    .reduce((sum, line) => sum + amountOf(line), 0);
  const after = book - less;
  const difference = typed === null ? null : after - typed;
  const matches = difference === 0;
  const fieldId = `bk-s-${bank.code}`;

  function mark() {
    if (typed === null) return;
    work.run(
      () =>
        api.matchBank(propertyId, {
          account_code: bank.code,
          period_id: month.id,
          statement_balance_cents: inRiel ? null : typed,
          statement_riel: inRiel ? typed : null,
          lines: bank.lines
            .filter((line) => !notYet.has(line.line_id))
            .map((line) => ({ line_id: line.line_id })),
        }),
      () => {
        onDone(lt(language, "bk_saved", monthLabel(language, month.starts_on)));
      },
    );
  }

  return (
    <div>
      {heading}
      <div className="ui-field bc-narrow">
        <label htmlFor={fieldId}>{lt(language, "bk_stmt", end)}</label>
        <div className="ui-money">
          <span aria-hidden="true">{inRiel ? "៛" : "$"}</span>
          <input
            aria-describedby={
              typed === null ? `${fieldId}-h ${fieldId}-e` : `${fieldId}-h`
            }
            aria-invalid={typed === null}
            autoComplete="off"
            disabled={!canMatch}
            id={fieldId}
            inputMode="decimal"
            onChange={(event) => {
              setStatement(event.target.value);
            }}
            value={statement}
          />
        </div>
        <p className="ui-muted" id={`${fieldId}-h`}>
          {lt(language, inRiel ? "bk_stmt_hr" : "bk_stmt_h")}
        </p>
        <FieldError
          id={`${fieldId}-e`}
          text={
            typed === null
              ? lt(language, inRiel ? "bk_e_stmt_r" : "bk_e_stmt")
              : null
          }
        />
      </div>
      <h3>{lt(language, "bk_in_book")}</h3>
      {bank.lines.length === 0 ? (
        <p className="ui-muted">{lt(language, "bk_none")}</p>
      ) : (
        <>
          <p className="ui-muted">{lt(language, "bk_tick")}</p>
          <div className="ui-tablewrap">
            <table className="ui-table ui-rowcards ui-rc-one" ref={linesTable}>
              <thead>
                <tr>
                  <th className="bc-tick" scope="col">
                    {lt(language, "bk_not_yet")}
                  </th>
                  <th scope="col">{lt(language, "what")}</th>
                  <th className="r" scope="col">
                    {lt(language, "amount")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {bank.lines.map((line) => (
                  <tr key={line.line_id}>
                    <td>
                      <label className="bc-tickbox">
                        <input
                          aria-label={`${lt(language, "bk_not_yet")}: ${line.entry_number}`}
                          checked={notYet.has(line.line_id)}
                          disabled={!canMatch}
                          onChange={(event) => {
                            const next = new Set(notYet);
                            if (event.target.checked) next.add(line.line_id);
                            else next.delete(line.line_id);
                            setNotYet(next);
                          }}
                          type="checkbox"
                        />
                      </label>
                    </td>
                    <td className="ui-rc-title">
                      <b>{line.memo ?? line.description}</b>
                      <span className="ui-sub2">
                        <span className="ui-num">
                          {dayText(line.entry_date)}
                        </span>{" "}
                        · {lt(language, "er_s_entry", "")}
                        <EntryLink number={line.entry_number} />
                      </span>
                    </td>
                    <td className="r ui-num">{show(amountOf(line))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <h3>{lt(language, "bk_in_stmt")}</h3>
      <p className="ui-muted">{lt(language, "bk_fee_how", bank.code)}</p>
      <a className="ui-btn" href={hashForPage("expenses")}>
        {lt(language, "bk_go_x")}
      </a>
      <h3>{lt(language, "bk_sum")}</h3>
      {/* Ledger design 2 (DL-342): the sum is a short list of values, not a second table. */}
      <dl className="ui-kv ui-amounts bc-sum">
        <dt>{lt(language, "bk_book", end, bank.code)}</dt>
        <dd className="ui-num">{show(book)}</dd>
        <dt>{lt(language, "bk_less_tr")}</dt>
        <dd className="ui-num">{show(-less)}</dd>
        <dt className="strong">{lt(language, "bk_adj")}</dt>
        <dd className="strong ui-num">{show(after)}</dd>
        <dt>{lt(language, "bk_stmt", end)}</dt>
        <dd className="ui-num">{typed === null ? "—" : show(typed)}</dd>
        <dt className="strong">{lt(language, "bk_diff")}</dt>
        <dd className="strong ui-num">
          {difference === null ? "—" : show(difference)}
        </dd>
      </dl>
      <p aria-live="polite">
        {matches ? (
          <Chip icon="check" tone="ok">
            {lt(language, "bk_ok")}
          </Chip>
        ) : (
          <Chip icon="alert" tone="err">
            {lt(language, "bk_bad")}
          </Chip>
        )}{" "}
        <span className="ui-muted">
          {lt(language, matches ? "bk_ok_n" : "bk_bad_n")}
        </span>
      </p>
      <Failure text={work.failure} />
      {canMatch && (
        <button
          className="ui-btn primary"
          disabled={!matches || work.busy}
          onClick={mark}
          type="button"
        >
          <Icon name="check" small />
          {lt(language, "bk_mark")}
        </button>
      )}
    </div>
  );
}

/* ---------- Cash count ---------- */

function CashPart({
  language,
  propertyId,
  cash,
  month,
  rate,
  canCount,
  holds,
  limit,
  owner,
  api,
  onDone,
}: {
  language: Language;
  propertyId: string;
  cash: CashBook[];
  month: CashMonth;
  rate: BankCash["rate"];
  canCount: boolean;
  /** DL-374: this month's counts that wait for the Owner or were decided; null while they are not
   * known (UX-45). */
  holds: CountHold[] | null;
  /** DL-374: the Cash count limit; a bigger difference waits for the Owner. */
  limit: number | null;
  /** Holds `ledger.close` (the Owner): the Owner's own count posts at once. */
  owner: boolean;
  api: CashApi;
  onDone: (text: string) => void;
}) {
  const end = dayText(month.ends_on);
  const waitingOf = (code: string) =>
    (holds ?? []).find(
      (hold) => hold.account_code === code && hold.status === "WAITING",
    ) ?? null;
  // The newest decided count of an account still to count: a refused one is counted again.
  const refusedOf = (code: string) =>
    (holds ?? []).find(
      (hold) => hold.account_code === code && hold.status === "REFUSED",
    ) ?? null;
  const work = useBusy(language);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  /** The accounts whose typed count is not clear: each box is marked, with its message at the box. */
  const [wrong, setWrong] = useState<ReadonlySet<string>>(new Set());
  const [reasonError, setReasonError] = useState<string | null>(null);
  const countTable = useCardLabels();
  const open = cash.filter(
    (account) => account.count === null && waitingOf(account.code) === null,
  );
  const waits = cash.filter((account) => waitingOf(account.code) !== null);

  /** What the typed count is worth in cents, or null when it is not a number yet. */
  function worth(account: CashBook): number | null {
    const value = (typed[account.code] ?? "").trim();
    if (value === "") return null;
    if (account.cash_kind === "CASH_KHR") {
      const amount = typedRiel(value);
      return amount === null || rate === null
        ? null
        : rielCents(amount, rate.khr_per_usd);
    }
    return centsFromText(value);
  }

  // UX-45: the accounts this form saved before a later one failed, and if each waits for the
  // Owner. The next press sends only the others; a press that saves them all empties it.
  const [sent, setSent] = useState<ReadonlyMap<string, boolean>>(new Map());
  const rest = open.filter((account) => !sent.has(account.code));

  if (open.length === 0) {
    const first = cash.find((account) => account.count !== null)?.count;
    const notes = [
      ...new Set(
        cash
          .map((account) => account.count?.note ?? null)
          .filter((note): note is string => note !== null),
      ),
    ];
    const entries = cash
      .map((account) => account.count?.entry_number ?? null)
      .filter((number): number is string => number !== null);
    return (
      <div>
        <p>
          {waits.length > 0 ? (
            <Chip icon="clock" tone="warn">
              {lt(language, "cx_st_wait")}
            </Chip>
          ) : (
            <Chip icon="check" tone="ok">
              {lt(language, "cc_done")}
            </Chip>
          )}{" "}
          {first !== undefined && first !== null && (
            <span className="ui-muted">
              {lt(
                language,
                "bk_done_by",
                first.by_name ?? lt(language, "by_unknown"),
                momentText(first.at),
              )}
            </span>
          )}{" "}
          {entries.map((number) => (
            <span key={number}>
              {lt(language, "er_s_entry", "")}
              <EntryLink number={number} />{" "}
            </span>
          ))}
        </p>
        <CountTable cash={cash} end={end} language={language} />
        {notes.map((note) => (
          <p className="ui-muted" key={note}>
            {lt(language, "reason")}: {note}
          </p>
        ))}
      </div>
    );
  }
  if (month.status !== "OPEN") {
    return <p className="ui-muted">{lt(language, "bc_closed")}</p>;
  }
  // UX-45 (T53): while the waiting counts are not known, any uncounted account may be waiting for
  // the Owner, so the form offers no box. The note above the page says why.
  if (holds === null) return null;

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      rest.some((account) => account.cash_kind === "CASH_KHR") &&
      rate === null
    ) {
      setError(lt(language, "cc_e_rate"));
      return;
    }
    const values = rest.map((account) => [account, worth(account)] as const);
    const unclear = values.filter(([, value]) => value === null);
    setError(null);
    setWrong(new Set(unclear.map(([account]) => account.code)));
    if (unclear.length > 0) return;
    const differs = values.some(
      ([account, value]) => value !== account.book_cents,
    );
    if (differs && reason.trim() === "") {
      setReasonError(lt(language, "br_e_reason"));
      return;
    }
    setReasonError(null);
    work.run(
      async () => {
        const saved = new Map(sent);
        try {
          for (const [account, value] of values) {
            const khr = account.cash_kind === "CASH_KHR";
            const made = await api.countCash(propertyId, {
              account_code: account.code,
              counted_on: month.ends_on,
              counted_cents: khr ? null : value,
              counted_riel: khr ? typedRiel(typed[account.code] ?? "") : null,
              exchange_rate_record_id: khr ? (rate?.id ?? null) : null,
              reason: value === account.book_cents ? null : reason.trim(),
            });
            saved.set(account.code, made.waiting);
          }
        } catch (failed: unknown) {
          setSent(saved);
          throw failed;
        }
        return [...saved].filter(([, held]) => held).map(([code]) => code);
      },
      (waiting) => {
        setSent(new Map());
        const label = monthLabel(language, month.starts_on);
        onDone(
          waiting.length === 0
            ? lt(language, "cc_saved", label)
            : lt(language, "cx_saved_wait", label, waiting.join(", ")),
        );
      },
    );
  }

  // DL-374 (mock-up of 04/12/2026, fix 3): above the limit the difference waits for the Owner.
  const big =
    !owner &&
    limit !== null &&
    rest.some((account) => {
      const value = worth(account);
      return value !== null && Math.abs(value - account.book_cents) > limit;
    });

  return (
    <form noValidate onSubmit={save}>
      <p className="ui-muted">
        {lt(language, "cc_sub", monthLabel(language, month.starts_on))}
      </p>
      <div className="ui-tablewrap">
        <table className="ui-table ui-rowcards ui-rc-one" ref={countTable}>
          <thead>
            <tr>
              <th scope="col">{lt(language, "cc_box")}</th>
              <th className="r" scope="col">
                {lt(language, "cc_book", end)}
              </th>
              <th scope="col">{lt(language, "cc_counted")}</th>
              <th className="r" scope="col">
                {lt(language, "bk_diff")}
              </th>
            </tr>
          </thead>
          <tbody>
            {cash.map((account) => {
              const khr = account.cash_kind === "CASH_KHR";
              const value = worth(account);
              const id = `cc-${account.code}`;
              return (
                <tr key={account.code}>
                  <td>
                    <b>
                      {account.code} · {accountName(language, account)}
                    </b>
                    <span className="ui-sub2">
                      {lt(language, khr ? "cc_khr_n" : "cc_usd_n")}
                    </span>
                    {account.count === null &&
                      waitingOf(account.code) === null &&
                      refusedOf(account.code) !== null && (
                        <span className="ui-sub2">
                          {lt(
                            language,
                            "cx_refused_s",
                            refusedOf(account.code)?.decided_by_name ??
                              lt(language, "by_unknown"),
                            refusedOf(account.code)?.decision_note ?? "",
                          )}
                        </span>
                      )}
                  </td>
                  <td className="r ui-num">
                    {money(account.book_cents)}
                    {khr && rate !== null && (
                      <span className="ui-sub2">
                        {lt(
                          language,
                          "cc_about",
                          riel((account.book_cents * rate.khr_per_usd) / 100),
                        )}
                      </span>
                    )}
                  </td>
                  <td>
                    {waitingOf(account.code) !== null ? (
                      <>
                        <span className="ui-num">
                          {money(waitingOf(account.code)?.counted_cents)}
                        </span>{" "}
                        <Chip icon="clock" tone="warn">
                          {lt(language, "cx_st_wait")}
                        </Chip>
                      </>
                    ) : account.count !== null ? (
                      <span className="ui-num">
                        {account.count.counted_riel !== null
                          ? riel(account.count.counted_riel)
                          : money(account.count.counted_cents)}
                      </span>
                    ) : sent.has(account.code) ? (
                      <>
                        <span className="ui-num">
                          {khr
                            ? riel(typedRiel(typed[account.code] ?? "") ?? 0)
                            : money(value)}
                        </span>{" "}
                        {sent.get(account.code) === true ? (
                          <Chip icon="clock" tone="warn">
                            {lt(language, "cx_st_wait")}
                          </Chip>
                        ) : (
                          <Chip icon="check" tone="ok">
                            {lt(language, "cc_done")}
                          </Chip>
                        )}
                      </>
                    ) : (
                      <>
                        <label className="ui-sr" htmlFor={id}>
                          {lt(language, "cc_counted")} {account.code}
                        </label>
                        <div className="ui-money">
                          <span aria-hidden="true">{khr ? "៛" : "$"}</span>
                          <input
                            aria-describedby={
                              wrong.has(account.code) ? `${id}-e` : undefined
                            }
                            aria-invalid={wrong.has(account.code)}
                            autoComplete="off"
                            disabled={!canCount}
                            id={id}
                            inputMode={khr ? "numeric" : "decimal"}
                            onChange={(event) => {
                              setTyped({
                                ...typed,
                                [account.code]: event.target.value,
                              });
                            }}
                            value={typed[account.code] ?? ""}
                          />
                        </div>
                        <FieldError
                          id={`${id}-e`}
                          text={
                            wrong.has(account.code)
                              ? lt(language, khr ? "cc_e_riel" : "bu_e_amt")
                              : null
                          }
                        />
                      </>
                    )}
                  </td>
                  <td aria-live="polite" className="r ui-num">
                    {waitingOf(account.code) !== null
                      ? money(waitingOf(account.code)?.difference_cents)
                      : account.count !== null
                        ? money(
                            account.count.counted_cents -
                              account.count.book_cents,
                          )
                        : value === null
                          ? "—"
                          : money(value - account.book_cents)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <FieldError id="cc-e1" text={error} />
      {big && (
        <div className="ui-notice warn" role="status">
          <Icon name="alert" />
          <p>
            <b>{lt(language, "cx_above", money(limit))}</b>{" "}
            {lt(language, "cx_waits")}
          </p>
        </div>
      )}
      <div className="ui-field">
        <label htmlFor="cc-r">{lt(language, "cc_why")}</label>
        <p className="ui-muted" id="cc-rh">
          {lt(language, "cc_why_h")}
        </p>
        <textarea
          aria-describedby="cc-rh"
          disabled={!canCount}
          id="cc-r"
          onChange={(event) => {
            setReason(event.target.value);
          }}
          rows={3}
          value={reason}
        />
        <FieldError id="cc-e2" text={reasonError} />
      </div>
      <Failure
        text={
          work.failure !== null && sent.size > 0
            ? `${lt(
                language,
                "cc_part",
                [...sent]
                  .map(([code, held]) =>
                    held ? `${code} (${lt(language, "cx_st_wait")})` : code,
                  )
                  .join(", "),
              )} ${work.failure}`
            : work.failure
        }
      />
      {canCount ? (
        <button className="ui-btn primary" disabled={work.busy} type="submit">
          <Icon name="check" small />
          {lt(language, "cc_save")}
        </button>
      ) : (
        <p className="ui-muted">{lt(language, "f_right")}</p>
      )}
    </form>
  );
}

/**
 * DL-374 (mock-up of 04/12/2026, fix 3 step D): the cash counts whose difference waits for the
 * Owner. The Owner approves (the difference posts to 6180 Cash short or over) or refuses with a
 * reason (nothing posts; the cash is counted again). Others see what waits.
 */
function CountHoldsCard({
  language,
  propertyId,
  holds,
  owner,
  api,
  onDone,
  onNotKnown,
}: {
  language: Language;
  propertyId: string;
  holds: CountHold[];
  owner: boolean;
  api: CashApi;
  onDone: (text: string) => void;
  /** The dialog to refuse a count is closed after no clear answer: the page must be read again. */
  onNotKnown: () => void;
}) {
  const work = useBusy(language);
  const [refusing, setRefusing] = useState<CountHold | null>(null);
  if (holds.length === 0) return null;
  return (
    <section aria-labelledby="cx-title" className="ui-card">
      <h2 id="cx-title">{lt(language, "cx_t")}</h2>
      {holds.map((hold) => (
        <div className="ui-notice warn" key={hold.id}>
          <Icon name="clock" />
          <div>
            <p>
              <b>
                {hold.account_code} ·{" "}
                {accountName(language, {
                  name_en: hold.account_name,
                  name_km: hold.account_name_km,
                })}
              </b>{" "}
              ·{" "}
              {lt(
                language,
                "cx_line",
                dayText(hold.counted_on),
                money(hold.book_cents),
                money(hold.counted_cents),
                money(hold.difference_cents),
              )}
            </p>
            <p className="ui-muted">
              {lt(
                language,
                "cx_reason_by",
                hold.reason ?? "—",
                hold.created_by_name ?? lt(language, "by_unknown"),
              )}
            </p>
            {owner ? (
              <span className="ui-actions">
                <button
                  className="ui-btn danger"
                  disabled={work.busy}
                  onClick={() => {
                    setRefusing(hold);
                  }}
                  type="button"
                >
                  <Icon name="x" small />
                  {lt(language, "cx_refuse")}
                </button>
                <button
                  className="ui-btn primary"
                  disabled={work.busy}
                  onClick={() => {
                    work.run(async () => {
                      await api.decideCountHold(
                        propertyId,
                        hold.id,
                        true,
                        null,
                      );
                      return lt(language, "cx_approved");
                    }, onDone);
                  }}
                  type="button"
                >
                  <Icon name="check" small />
                  {lt(language, "cx_approve")}
                </button>
              </span>
            ) : (
              <p className="ui-muted">{lt(language, "cx_only_owner")}</p>
            )}
          </div>
        </div>
      ))}
      <Failure text={work.failure} />
      {refusing !== null && (
        <RefuseCountDialog
          api={api}
          hold={refusing}
          language={language}
          onClose={(notKnown) => {
            setRefusing(null);
            if (notKnown) onNotKnown();
          }}
          onDone={(text) => {
            setRefusing(null);
            onDone(text);
          }}
          propertyId={propertyId}
        />
      )}
    </section>
  );
}

function RefuseCountDialog({
  language,
  propertyId,
  hold,
  api,
  onClose,
  onDone,
}: {
  language: Language;
  propertyId: string;
  hold: CountHold;
  api: CashApi;
  /** `notKnown`: the count may be refused, so the page must be read again. */
  onClose: (notKnown: boolean) => void;
  onDone: (text: string) => void;
}) {
  const work = useBusy(language);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const why = reason.trim();
    if (why === "") {
      setError(lt(language, "br_e_reason"));
      return;
    }
    setError(null);
    work.run(async () => {
      await api.decideCountHold(propertyId, hold.id, false, why);
      return lt(language, "cx_refused", hold.account_code);
    }, onDone);
  }

  return (
    <Dialog
      busy={work.busy}
      closeLabel={lt(language, "cancel")}
      danger
      onClose={() => {
        onClose(work.notKnown);
      }}
      onSubmit={submit}
      submitLabel={lt(language, "cx_refuse")}
      title={lt(language, "cx_refuse_t", hold.account_code)}
    >
      <p>{lt(language, "cx_refuse_n")}</p>
      <div className="ui-field">
        <label htmlFor="cx-reason">
          {lt(language, "reason")}
          <span className="req">{lt(language, "required")}</span>
        </label>
        <input
          aria-describedby={error === null ? undefined : "cx-reason-e"}
          autoComplete="off"
          id="cx-reason"
          maxLength={300}
          onChange={(event) => {
            setReason(event.target.value);
          }}
          value={reason}
        />
        <FieldError id="cx-reason-e" text={error} />
      </div>
      <Failure text={work.failure} />
    </Dialog>
  );
}

function CountTable({
  language,
  cash,
  end,
}: {
  language: Language;
  cash: CashBook[];
  end: string;
}) {
  return (
    <div className="ui-tablewrap">
      <table className="ui-table">
        <thead>
          <tr>
            <th scope="col">{lt(language, "cc_box")}</th>
            <th className="r" scope="col">
              {lt(language, "cc_book", end)}
            </th>
            <th className="r" scope="col">
              {lt(language, "cc_counted")}
            </th>
            <th className="r" scope="col">
              {lt(language, "bk_diff")}
            </th>
          </tr>
        </thead>
        <tbody>
          {cash.map((account) =>
            account.count === null ? null : (
              <tr key={account.code}>
                <td>
                  {account.code} · {accountName(language, account)}
                </td>
                <td className="r ui-num">{money(account.count.book_cents)}</td>
                <td className="r ui-num">
                  {money(account.count.counted_cents)}
                  {account.count.counted_riel !== null && (
                    <span className="ui-sub2">
                      {riel(account.count.counted_riel)}
                    </span>
                  )}
                </td>
                <td className="r ui-num">
                  {money(
                    account.count.counted_cents - account.count.book_cents,
                  )}
                </td>
              </tr>
            ),
          )}
        </tbody>
      </table>
    </div>
  );
}

/* ---------- Move money, Top up petty cash, Owner money ---------- */

function DayField({
  language,
  id,
  value,
  onChange,
}: {
  language: Language;
  id: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="ui-field">
      <label htmlFor={id}>
        {lt(language, "date")}
        <span className="req">{lt(language, "required")}</span>
      </label>
      <DateInput
        calendarLabel={lt(language, "date")}
        id={id}
        language={language}
        onChange={onChange}
        required
        value={value}
      />
    </div>
  );
}

function AccountSelect({
  language,
  id,
  label,
  accounts,
  value,
  onChange,
}: {
  language: Language;
  id: string;
  label: string;
  accounts: readonly MoneyAccount[];
  value: string;
  onChange: (code: string) => void;
}) {
  return (
    <div className="ui-field">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        value={value}
      >
        {accounts.map((account) => (
          <option key={account.code} value={account.code}>
            {named(language, account)}
          </option>
        ))}
      </select>
    </div>
  );
}

function pickCode(accounts: readonly MoneyAccount[], code: string): string {
  return accounts.some((account) => account.code === code)
    ? code
    : (accounts[0]?.code ?? "");
}

function balanceOf(data: BankCash, code: string): number {
  return (
    data.money_accounts.find((account) => account.code === code)
      ?.balance_cents ?? 0
  );
}

/** The number of the entry that a saved record made. The record is saved by then, so a read that
 * fails answers null, for `savedText` (DL-395). */
function entryRead(
  api: CashApi,
  propertyId: string,
  kind: MoneyRecordKind,
  recordId: string,
): Promise<{ number: string } | null> {
  return afterSave(async () => ({
    number: await api.entryOf(propertyId, kind, recordId),
  }));
}

/** What the three money dialogs share. */
interface MoneyDialogProps {
  language: Language;
  propertyId: string;
  data: BankCash;
  api: CashApi;
  /** `notKnown`: the money may be recorded, so the page must be read again. */
  onClose: (notKnown: boolean) => void;
  onSaved: (text: string) => void;
}

interface MoveErrors {
  dollars: string | null;
  riel: string | null;
  rate: string | null;
}

const NO_MOVE_ERRORS: MoveErrors = { dollars: null, riel: null, rate: null };

function MoveDialog({
  language,
  propertyId,
  data,
  api,
  onClose,
  onSaved,
}: MoneyDialogProps) {
  const accounts = data.money_accounts.filter(
    (account) => account.cash_kind !== "PETTY",
  );
  const kindOf = (code: string) =>
    accounts.find((account) => account.code === code)?.cash_kind ?? "";
  const work = useSave(language);
  const [from, setFrom] = useState(pickCode(accounts, "1010"));
  const [to, setTo] = useState(pickCode(accounts, "1020"));
  const [day, setDay] = useState(data.today);
  const [amount, setAmount] = useState("");
  const [rielText, setRielText] = useState("");
  const [rateText, setRateText] = useState(
    data.rate === null ? "" : String(data.rate.khr_per_usd),
  );
  /** The message at the foot: about the accounts or today's rate, not about a typed amount. */
  const [error, setError] = useState<string | null>(null);
  /** The messages at the boxes. */
  const [wrong, setWrong] = useState<MoveErrors>(NO_MOVE_ERRORS);
  /** The accounts, riel and dollars that `farText` stopped last. Pressed again, they are sent. */
  const [stopped, setStopped] = useState<string | null>(null);
  // Riel cash and the riel bank account both take riel (owner 04/11/2026).
  const isRiel = (kind: string) => kind === "CASH_KHR" || kind === "BANK_KHR";
  const out = isRiel(kindOf(from));
  const into = isRiel(kindOf(to));
  // Whole riel only (DL-407): 4.100 is 4100. An unclear amount or rate is refused, like 0.
  const rielAmount = typedRiel(rielText);
  const rate = typedRiel(rateText) ?? 0;
  const held = kindOf(from) === "BANK_KHR" ? data.riel_bank : data.riel;
  const bookShare =
    out && rielAmount !== null && held !== null && held.held_riel > 0
      ? Math.round((held.book_cents * rielAmount) / held.held_riel)
      : 0;
  // Null while the dollars are not known: the dialog then says "—", never $0.00 (UX-50).
  const got =
    out && rielAmount !== null && rate > 0 ? rielCents(rielAmount, rate) : null;
  const gain = got === null ? null : got - bookShare;

  /** The dollar and the riel box replace each other, and "not enough funds" was about the old
   * account, so the messages at the boxes go with a new account. */
  function changeAccount(set: (code: string) => void, code: string) {
    set(code);
    setWrong(NO_MOVE_ERRORS);
  }

  function rielOutError(): string | null {
    if (rielAmount === null || rielAmount <= 0)
      return lt(language, "er_e_riel");
    return held === null || rielAmount > held.held_riel || bookShare < 1
      ? lt(language, "mm_e_bal")
      : null;
  }

  function dollarsError(cents: number | null): string | null {
    if (cents === null || cents <= 0) return lt(language, "x_e_amt");
    return cents > balanceOf(data, from) ? lt(language, "mm_e_bal") : null;
  }

  /** DL-411: the message when the dollars are far from the riel at the app's rate. The dialog has
   * only the newest rate, and the server skips one outside 3,000 to 6,000, so the server alone
   * decides for such a rate and for another day. */
  function farText(dollars: number | null): string | null {
    const appRate = data.rate?.khr_per_usd ?? 0;
    if (day !== data.today || appRate < 3000 || appRate > 6000) return null;
    if (dollars === null || rielAmount === null || rielAmount <= 0) return null;
    return farFromRate(dollars, rielAmount, appRate)
      ? lt(
          language,
          out ? "mm_e_rate_far" : "mm_e_riel_far",
          appRate.toLocaleString("en-US"),
        )
      : null;
  }

  /** From riel the typed rate makes the dollars, so its box is marked; else the riel box. */
  function markFar(found: MoveErrors, text: string): MoveErrors {
    return out ? { ...found, rate: text } : { ...found, riel: text };
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (from === to) {
      setError(lt(language, "mm_e_same"));
      return;
    }
    if ((out || into) && data.rate === null) {
      setError(lt(language, "er_no_rate"));
      return;
    }
    if (day === "") return;
    const cents = out ? bookShare : centsFromText(amount);
    const rielInWrong = into && (rielAmount === null || rielAmount <= 0);
    const found: MoveErrors = out
      ? {
          dollars: null,
          riel: rielOutError(),
          rate: rate > 0 ? null : lt(language, "mm_e_rate"),
        }
      : {
          dollars: dollarsError(cents),
          riel: rielInWrong ? lt(language, "er_e_riel") : null,
          rate: null,
        };
    const othersRight = Object.values(found).every(
      (message) => message === null,
    );
    // The app's rate can be newer than this dialog, so the same values pressed again go to the
    // server, which decides (DL-411). A transfer from riel to dollars has its dollars in `got`.
    const dollars = out ? got : cents === 0 ? null : cents;
    const values = [from, to, rielAmount, dollars].join(" ");
    const far = out || into ? farText(dollars) : null;
    const stop = far !== null && values !== stopped;
    setError(null);
    setWrong(stop ? markFar(found, far) : found);
    if (stop && othersRight) setStopped(values);
    if (cents === null || !othersRight || stop) return;
    const body = {
      amount_cents: cents,
      received_cents: got,
      riel_amount_minor: out || into ? rielAmount : null,
    };
    work.run(async () => {
      let made: string;
      try {
        made = await api.moveMoney(
          propertyId,
          {
            moved_on: day,
            from_code: from,
            to_code: to,
            ...body,
            exchange_rate_record_id:
              out || into ? (data.rate?.id ?? null) : null,
          },
          work.key,
        );
      } catch (error) {
        // The reason itself is at the foot, as for every other refusal.
        if (error instanceof LedgerError && error.code === "TRANSFER_RATE_FAR")
          setWrong(
            markFar(
              NO_MOVE_ERRORS,
              lt(language, out ? "mm_e_rate_refused" : "mm_e_riel_refused"),
            ),
          );
        throw error;
      }
      const entry = await entryRead(api, propertyId, "money-move", made);
      return savedText(language, entry, "mm_done", entry?.number);
    }, onSaved);
  }

  return (
    <Dialog
      busy={work.busy}
      closeLabel={lt(language, "cancel")}
      onClose={() => {
        onClose(work.notKnown);
      }}
      onSubmit={submit}
      submitLabel={lt(language, "mm_ok")}
      submitOff={work.sendOff}
      aria-label={lt(language, "mm_t")}
      title={lt(language, "mm_t")}
    >
      <div className="ui-row2">
        <AccountSelect
          accounts={accounts}
          id="mm-from"
          label={lt(language, "mm_from")}
          language={language}
          onChange={(code) => {
            changeAccount(setFrom, code);
          }}
          value={from}
        />
        <AccountSelect
          accounts={accounts}
          id="mm-to"
          label={lt(language, "mm_to")}
          language={language}
          onChange={(code) => {
            changeAccount(setTo, code);
          }}
          value={to}
        />
      </div>
      <div className="ui-row2">
        <DayField
          id="mm-day"
          language={language}
          onChange={setDay}
          value={day}
        />
        {!out && (
          <AmountField
            error={wrong.dollars}
            id="mm-amount"
            label={lt(language, "amount")}
            language={language}
            onChange={setAmount}
            value={amount}
          />
        )}
      </div>
      {out && (
        <div className="ui-row2">
          <AmountField
            error={wrong.riel}
            id="mm-riel"
            label={lt(language, "mm_riel")}
            language={language}
            onChange={setRielText}
            riel
            value={rielText}
          />
          <div className="ui-field">
            <label htmlFor="mm-rate">{lt(language, "mm_rate")}</label>
            <input
              aria-describedby={
                wrong.rate === null ? "mm-rate-h" : "mm-rate-h mm-rate-e"
              }
              aria-invalid={wrong.rate !== null}
              autoComplete="off"
              className="ui-num"
              id="mm-rate"
              inputMode="numeric"
              onChange={(event) => {
                setRateText(event.target.value);
              }}
              value={rateText}
            />
            <p className="ui-muted" id="mm-rate-h">
              {lt(language, "mm_rate_h")}
            </p>
            <FieldError id="mm-rate-e" text={wrong.rate} />
          </div>
        </div>
      )}
      {into && (
        <AmountField
          // From riel to riel, one amount fills both boxes: only the first is marked.
          error={out ? null : wrong.riel}
          help={lt(language, "mm_riel_in_h")}
          id="mm-riel-in"
          label={lt(language, "mm_riel_in")}
          language={language}
          onChange={setRielText}
          riel
          value={rielText}
        />
      )}
      {out && rielAmount !== null && rielAmount > 0 && (
        <p aria-live="polite">
          {lt(
            language,
            "mm_prev",
            got === null ? "—" : money(got),
            money(bookShare),
            gain === null
              ? ""
              : gain >= 0
                ? lt(language, "mm_gain", money(gain))
                : lt(language, "mm_loss", money(-gain)),
          )}
        </p>
      )}
      <FieldError id="mm-e" text={error} />
      <p className="ui-muted">
        <Icon name="info" small /> {lt(language, "mm_n")}
      </p>
      <Failure text={work.failure} />
    </Dialog>
  );
}

function TopUpDialog({
  language,
  propertyId,
  data,
  petty,
  api,
  onClose,
  onSaved,
}: MoneyDialogProps & { petty: NonNullable<BankCash["petty"]> }) {
  const accounts = data.money_accounts.filter(
    (account) =>
      account.cash_kind === "CASH_USD" || account.cash_kind === "BANK",
  );
  const room =
    petty.float_cents === null
      ? 0
      : Math.max(0, petty.float_cents - petty.balance_cents);
  const work = useSave(language);
  const [from, setFrom] = useState(pickCode(accounts, "1010"));
  const [day, setDay] = useState(data.today);
  const [amount, setAmount] = useState((room / 100).toFixed(2));
  const [error, setError] = useState<string | null>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cents = centsFromText(amount);
    if (cents === null || cents <= 0) {
      setError(lt(language, "x_e_amt"));
      return;
    }
    if (cents > room || cents > balanceOf(data, from)) {
      setError(lt(language, "pt_e_max"));
      return;
    }
    if (day === "") return;
    setError(null);
    work.run(async () => {
      const made = await api.topUp(
        propertyId,
        { topped_up_on: day, from_code: from, amount_cents: cents },
        work.key,
      );
      const entry = await entryRead(api, propertyId, "petty-cash-top-up", made);
      return savedText(language, entry, "pt_done", money(cents), entry?.number);
    }, onSaved);
  }

  return (
    <Dialog
      busy={work.busy}
      closeLabel={lt(language, "cancel")}
      onClose={() => {
        onClose(work.notKnown);
      }}
      onSubmit={submit}
      submitLabel={lt(language, "pt_ok")}
      submitOff={work.sendOff}
      aria-label={lt(language, "pt_t")}
      title={lt(language, "pt_t")}
    >
      <p>
        {lt(
          language,
          "pt_now",
          petty.float_cents === null ? "—" : money(petty.float_cents),
          money(petty.balance_cents),
          money(room),
        )}
      </p>
      <div className="ui-row2">
        <AccountSelect
          accounts={accounts}
          id="pt-from"
          label={lt(language, "mm_from")}
          language={language}
          onChange={setFrom}
          value={from}
        />
        <DayField
          id="pt-day"
          language={language}
          onChange={setDay}
          value={day}
        />
      </div>
      <AmountField
        error={error}
        id="pt-amount"
        label={lt(language, "amount")}
        language={language}
        onChange={setAmount}
        value={amount}
      />
      <Failure text={work.failure} />
    </Dialog>
  );
}

function OwnerDialog({
  language,
  propertyId,
  data,
  api,
  onClose,
  onSaved,
}: MoneyDialogProps) {
  const accounts = ["1020", "1010"]
    .map((code) => data.money_accounts.find((account) => account.code === code))
    .filter((account): account is MoneyAccount => account !== undefined);
  const work = useSave(language);
  const [direction, setDirection] = useState<"IN" | "OUT">("IN");
  const [account, setAccount] = useState(pickCode(accounts, "1020"));
  const [day, setDay] = useState(data.today);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [noteError, setNoteError] = useState<string | null>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cents = centsFromText(amount);
    if (cents === null || cents <= 0) {
      setError(lt(language, "x_e_amt"));
      return;
    }
    if (direction === "OUT" && cents > balanceOf(data, account)) {
      setError(lt(language, "mm_e_bal"));
      return;
    }
    setError(null);
    if (note.trim() === "") {
      setNoteError(lt(language, "br_e_reason"));
      return;
    }
    setNoteError(null);
    if (day === "") return;
    work.run(async () => {
      const made = await api.ownerMoney(
        propertyId,
        {
          direction,
          moved_on: day,
          account_code: account,
          amount_cents: cents,
          note: note.trim(),
        },
        work.key,
      );
      const entry = await entryRead(api, propertyId, "owner-money", made);
      return savedText(
        language,
        entry,
        direction === "IN" ? "ow_done_in" : "ow_done_out",
        money(cents),
        entry?.number,
      );
    }, onSaved);
  }

  return (
    <Dialog
      busy={work.busy}
      closeLabel={lt(language, "cancel")}
      onClose={() => {
        onClose(work.notKnown);
      }}
      onSubmit={submit}
      submitLabel={lt(language, "ow_ok")}
      submitOff={work.sendOff}
      aria-label={lt(language, "ow_t")}
      title={lt(language, "ow_t")}
    >
      <fieldset className="ui-radios">
        <legend>{lt(language, "ow_dir")}</legend>
        {(["IN", "OUT"] as const).map((value) => (
          <label className="ui-chk" key={value}>
            <input
              checked={direction === value}
              name="ow-dir"
              onChange={() => {
                setDirection(value);
              }}
              type="radio"
            />
            <span>
              {lt(language, value === "IN" ? "ow_in" : "ow_out")}
              <small>
                {lt(language, value === "IN" ? "ow_in_s" : "ow_out_s")}
              </small>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="ui-row2">
        <AccountSelect
          accounts={accounts}
          id="ow-acc"
          label={lt(language, "ow_acc")}
          language={language}
          onChange={setAccount}
          value={account}
        />
        <DayField
          id="ow-day"
          language={language}
          onChange={setDay}
          value={day}
        />
      </div>
      <AmountField
        error={error}
        id="ow-amount"
        label={lt(language, "amount")}
        language={language}
        onChange={setAmount}
        value={amount}
      />
      <div className="ui-field">
        <label htmlFor="ow-note">
          {lt(language, "ow_note")}
          <span className="req">{lt(language, "required")}</span>
        </label>
        <input
          aria-describedby={noteError === null ? undefined : "ow-note-e"}
          autoComplete="off"
          id="ow-note"
          onChange={(event) => {
            setNote(event.target.value);
          }}
          value={note}
        />
        <FieldError id="ow-note-e" text={noteError} />
      </div>
      <p className="ui-muted">
        <Icon name="lock" small /> {lt(language, "ow_n")}
      </p>
      <Failure text={work.failure} />
    </Dialog>
  );
}
