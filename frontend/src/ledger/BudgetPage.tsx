// General Ledger phase 6 step 6 part 4 (mock-up v76, app26 vBudget): Office › Ledger tab Budget.
// The Accountant types the budget by month for the year (ledger.budgets.prepare) and sends it
// whole; the Owner approves it or sends it back with a reason (ledger.budgets.approve). Nobody
// approves their own; the Owner's own budget is approved at once with a note. The amounts typed
// stay in the memory of the tab until they are sent (DL-399). The server checks everything again.

import "../shell/screens.css";

import {
  type FormEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { centsFromText } from "../products/productsClient";
import { momentText } from "../shell/format";
import { Icon } from "../shell/icons";
import { useNotSentGuard } from "../shell/leaveGuard";
import { Chip, Dialog } from "../shell/ui";
import type { Language } from "../signInText";
import {
  type Budget,
  type BudgetAccount,
  type BudgetApi,
  type BudgetLine,
  type BudgetSheet,
  budgetApi as defaultBudgetApi,
} from "./budgetClient";
import { LedgerError } from "./ledgerClient";
import { accountName, money, useRead, Waiting } from "./LedgerPage";
import { Done, Failure, FieldError, useBusy } from "./parts";
import { type LedgerTextKey, lt, monthName, monthShort } from "./text";
import { PageHeader } from "../shell/layouts";

export interface BudgetPageProps {
  language: Language;
  propertyId: string;
  active: boolean;
  capabilities: ReadonlySet<string> | null;
  actorId: string | null;
  api?: BudgetApi;
  /** What the app holds for this person, with `onKept` to change it (DL-399). Without them the page
   * holds it itself, and it is gone with the page. */
  kept?: BudgetKept;
  onKept?: KeepBudget;
}

const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;
const GROUPS: readonly { type: string; label: LedgerTextKey }[] = [
  { type: "INCOME", label: "t_INCOME" },
  { type: "COST_OF_SALES", label: "t_COST_OF_SALES" },
  { type: "EXPENSE", label: "t_EXPENSE" },
];

/** Twelve amounts in cents for each account code. */
type Amounts = Record<string, readonly number[]>;

type Stage = "OK" | "WAIT" | "DRAFT";

function amountsOf(lines: readonly BudgetLine[]): Amounts {
  const out: Record<string, number[]> = {};
  for (const line of lines) {
    const row = (out[line.account_code] ??= MONTHS.map(() => 0));
    row[line.month_no - 1] = line.amount_cents;
  }
  return out;
}

function linesOf(amounts: Amounts): BudgetLine[] {
  return Object.entries(amounts)
    .filter(([, values]) => values.some((value) => value > 0))
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([code, values]) =>
      values.map((amount, index) => ({
        account_code: code,
        month_no: index + 1,
        amount_cents: amount,
      })),
    );
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function stageOf(latest: Budget | null): Stage {
  if (latest?.status === "APPROVED") return "OK";
  if (latest?.status === "DRAFT") return "WAIT";
  return "DRAFT";
}

/** The sends that got no clear answer, each with what was sent and its Property and year: the server
 * may have any of them. `refused` is the answer to a later send that was surely not saved. It says
 * nothing about the sends before it, so they stay. */
interface NotKnown {
  sends: readonly { key: string; amounts: Amounts }[];
  refused: LedgerError | null;
}

const ALL_KNOWN: NotKnown = { sends: [], refused: null };

/** The sheet, with the Property it was read for. `after` is what was not known when the read began:
 * only a read that began after a send can tell what became of it. */
interface SheetOf {
  propertyId: string;
  sheet: BudgetSheet;
  after: NotKnown;
}

/** What is still not known after a read. With the sends it settles, the answer that was already
 * there when it began goes too. */
function stillNotKnown(
  last: NotKnown,
  { after, propertyId, sheet }: SheetOf,
): NotKnown {
  if (sheet.year === null) return last;
  const key = typedKey(propertyId, sheet.year);
  const sends = last.sends.filter(
    (send) => send.key !== key || !after.sends.includes(send),
  );
  if (sends.length === last.sends.length) return last;
  return {
    sends,
    refused: last.refused === after.refused ? null : last.refused,
  };
}

/** The red message while a send is not known: the server's reason for refusing a later one, else
 * that it is not known. Never "not saved", because an earlier send may be saved (DL-395). */
function notKnownText(
  language: Language,
  { sends, refused }: NotKnown,
): string | null {
  if (
    refused !== null &&
    (refused.status === 409 || refused.status === 422) &&
    refused.detail !== null
  )
    return lt(language, "f_refused", refused.detail);
  return sends.length > 0 ? lt(language, "f_unknown") : null;
}

/** The amounts typed for one Property and year. `sent` is what went through from this screen, until
 * the page is read again. */
interface Typed {
  amounts: Amounts;
  sent: Amounts | null;
}

function typedKey(propertyId: string, year: number): string {
  return `${propertyId} ${String(year)}`;
}

/** If a save with this key was for what the page shows. Before a year is chosen the Property is
 * enough, because the server says which year it is. */
function isFor(
  key: string | null,
  propertyId: string,
  year: number | null,
): boolean {
  if (key === null) return false;
  return year === null
    ? key.startsWith(`${propertyId} `)
    : key === typedKey(propertyId, year);
}

function same(a: Amounts, b: Amounts): boolean {
  return JSON.stringify(linesOf(a)) === JSON.stringify(linesOf(b));
}

function notSentYet({ amounts, sent }: Typed): boolean {
  return sent === null || !same(amounts, sent);
}

/** What must outlive the page when the sign-in ends (DL-399): the amounts typed, and the sends with
 * no clear answer. */
export interface BudgetKept {
  typed: Record<string, Typed>;
  notKnown: NotKnown;
}

export type KeepBudget = (change: (last: BudgetKept) => BudgetKept) => void;

export const NOTHING_KEPT: BudgetKept = { typed: {}, notKnown: ALL_KNOWN };

/** If any amounts are not sent, or not known to be sent. */
export function hasNotSent({ typed }: BudgetKept): boolean {
  return Object.values(typed).some(notSentYet);
}

/** The amounts on the server: the newest budget of the year, else last year's as a start. */
function serverAmounts(sheet: BudgetSheet): Amounts {
  return amountsOf(sheet.budgets[0]?.lines ?? sheet.earlier_lines);
}

function isClosed(sheet: BudgetSheet): boolean {
  return (
    sheet.years.find((item) => item.fiscal_year === sheet.year)?.status !==
    "OPEN"
  );
}

/** The typed amounts after a read: those the server has, and those of a year that is approved or
 * closed, are dropped. */
function afterRead(
  typed: Record<string, Typed>,
  { propertyId, sheet }: SheetOf,
): Record<string, Typed> {
  if (sheet.year === null) return typed;
  const key = typedKey(propertyId, sheet.year);
  const { [key]: own, ...others } = typed;
  if (own === undefined) return typed;
  if (
    !notSentYet(own) ||
    stageOf(sheet.budgets[0] ?? null) === "OK" ||
    isClosed(sheet) ||
    same(own.amounts, serverAmounts(sheet))
  )
    return others;
  return { ...others, [key]: { amounts: own.amounts, sent: null } };
}

export function BudgetPage({
  language,
  propertyId,
  active,
  capabilities,
  actorId,
  api = defaultBudgetApi,
  kept,
  onKept,
}: BudgetPageProps) {
  const may = (capability: string) =>
    capabilities === null || capabilities.has(capability);
  const canPrepare = may("ledger.budgets.prepare");
  const canApprove = may("ledger.budgets.approve");
  const [year, setYear] = useState<number | null>(null);
  const [pageKept, setPageKept] = useState(NOTHING_KEPT);
  const { typed, notKnown } = kept ?? pageKept;
  const change = onKept ?? setPageKept;
  const setTyped = useCallback(
    (next: (all: BudgetKept["typed"]) => BudgetKept["typed"]) => {
      change((last) => {
        const now = next(last.typed);
        return now === last.typed ? last : { ...last, typed: now };
      });
    },
    [change],
  );
  const setNotKnown = useCallback(
    (next: (last: NotKnown) => NotKnown) => {
      change((last) => {
        const now = next(last.notKnown);
        return now === last.notKnown ? last : { ...last, notKnown: now };
      });
    },
    [change],
  );
  const notKnownNow = useRef(notKnown);
  // Before any read can start, so that the read knows the last send.
  useLayoutEffect(() => {
    notKnownNow.current = notKnown;
  }, [notKnown]);
  const read = useCallback(() => {
    const after = notKnownNow.current;
    return api.read(propertyId, year).then(
      (sheet): SheetOf => ({
        propertyId,
        sheet,
        after,
      }),
    );
  }, [api, propertyId, year]);
  const answer = useRead<SheetOf>(active && propertyId !== "", read);
  // A send can end after the Property or the year was changed: the page then reads what it shows.
  const reload = useRef(answer.reload);
  useEffect(() => {
    reload.current = answer.reload;
  }, [answer.reload]);
  const readNow = answer.data;
  // Before the screen is drawn: a new budget never shows with the message from before it.
  useLayoutEffect(() => {
    if (readNow === null) return;
    setTyped((all) => afterRead(all, readNow));
    setNotKnown((last) => stillNotKnown(last, readNow));
  }, [readNow, setNotKnown, setTyped]);
  useNotSentGuard(hasNotSent({ typed, notKnown }), lt(language, "bu_leave"));
  const [editing, setEditing] = useState<BudgetAccount | null>(null);
  const [asking, setAsking] = useState<"own" | "back" | null>(null);
  const [done, setDone] = useState<{ key: string; text: string } | null>(null);
  /** The Property and year of the last send or decision: its red message is about them. */
  const [lastSave, setLastSave] = useState<string | null>(null);
  const work = useBusy(language);
  if (propertyId === "") {
    return (
      <div className="ui-notice warn" role="status">
        <Icon name="alert" />
        <p>{lt(language, "no_property")}</p>
      </div>
    );
  }
  // The sheet of another Property never shows here while this one is being read.
  const data = readNow?.propertyId === propertyId ? readNow.sheet : null;
  const header = <PageHeader summary={lt(language, "hd_budget")} />;
  const savedText = (of: number | null) =>
    done !== null && isFor(done.key, propertyId, of) ? done.text : null;
  if (data === null) {
    // What became of a save stays said when the read after it fails (DL-395), but only for the
    // Property and year the page was asked for.
    const lastIsHere = isFor(lastSave, propertyId, year);
    const here: NotKnown = {
      sends: notKnown.sends.filter((send) => isFor(send.key, propertyId, year)),
      refused: lastIsHere ? notKnown.refused : null,
    };
    return (
      <>
        {header}
        <Done text={savedText(year)} />
        <Failure
          text={
            work.busy
              ? null
              : (notKnownText(language, here) ??
                (lastIsHere ? work.failure : null))
          }
        />
        <Waiting
          failed={answer.failed}
          language={language}
          onRetry={answer.reload}
        />
      </>
    );
  }
  const shown = data.year;
  if (shown === null) {
    return (
      <>
        {header}
        <p className="ui-empty">{lt(language, "bu_no_year")}</p>
      </>
    );
  }
  const latest = data.budgets[0] ?? null;
  const stage = stageOf(latest);
  const closed = isClosed(data);
  const editable = stage === "DRAFT" && canPrepare && !closed;
  const start = serverAmounts(data);
  const key = typedKey(propertyId, shown);
  const own = typed[key];
  const amounts = stage === "DRAFT" ? (own?.amounts ?? start) : start;
  const lines = linesOf(amounts);
  const mine = latest !== null && latest.created_by === actorId;
  const label = String(shown);
  const sendsNotKnown = notKnown.sends.filter((send) => send.key === key);
  /** The amounts on the page are in no send: never said of amounts that may be saved (DL-395). */
  const warns =
    editable &&
    own !== undefined &&
    notSentYet(own) &&
    !sendsNotKnown.some((send) => same(own.amounts, send.amounts));
  // The page holds this message itself, not `useBusy`: a new read takes it away.
  const failure =
    (work.busy ? null : notKnownText(language, notKnown)) ?? work.failure;

  const finished = (text: string) => {
    setAsking(null);
    setDone({ key, text });
    reload.current();
  };
  /** Puts the amounts of one account on the page. Amounts put back to the start are not kept, but
   * while a send is running, or after one with no clear answer, they are: they are not what was
   * sent. */
  const keep = (code: string, values: readonly number[]) => {
    const next = { ...amounts, [code]: values };
    setTyped((all) => {
      const { [key]: before, ...others } = all;
      const sent = before?.sent ?? null;
      return sent === null &&
        !work.busy &&
        sendsNotKnown.length === 0 &&
        same(next, start)
        ? others
        : { ...others, [key]: { amounts: next, sent } };
    });
  };
  const sendNow = (note: string | null) => {
    setLastSave(key);
    work.run(
      async () => {
        try {
          await api.send(propertyId, shown, lines, note);
        } catch (error) {
          if (!(error instanceof LedgerError) || error.mayBeSaved) {
            setNotKnown(({ sends }) => ({
              sends: [...sends, { key, amounts }],
              refused: null,
            }));
            return null;
          }
          setNotKnown(({ sends }) =>
            sends.length === 0 ? ALL_KNOWN : { sends, refused: error },
          );
          if (notKnownNow.current.sends.length === 0) throw error;
          return null;
        }
        return lt(language, canApprove ? "bu_done" : "bu_sent", label);
      },
      (text) => {
        if (text === null) return;
        // It settles the sends before it. One sent after a new sign-in, while this was on its way,
        // stays not known.
        setNotKnown(({ sends }) => ({
          sends: sends.filter((send) => !notKnown.sends.includes(send)),
          refused: null,
        }));
        // An account put on the page while this was on its way stays not sent.
        setTyped((all) => {
          const now = all[key];
          return now === undefined
            ? all
            : { ...all, [key]: { ...now, sent: amounts } };
        });
        finished(text);
      },
    );
  };
  const decide = (approve: boolean, note: string | null) => {
    if (latest === null) return;
    setNotKnown(() => ALL_KNOWN);
    setLastSave(key);
    work.run(async () => {
      await api.decide(propertyId, latest.id, approve, note);
      return lt(language, approve ? "bu_done" : "bu_backed_t", label);
    }, finished);
  };

  const actions: ReactNode[] = [];
  if (editable) {
    actions.push(
      <button
        className="ui-btn primary"
        disabled={work.busy || lines.length === 0}
        key="send"
        onClick={() => {
          setDone(null);
          if (canApprove) setAsking("own");
          else sendNow(null);
        }}
        type="button"
      >
        <Icon name="forward" small />
        {lt(language, "bu_send")}
      </button>,
    );
  }
  if (stage === "WAIT" && canApprove && !mine && !closed) {
    actions.push(
      <button
        className="ui-btn"
        disabled={work.busy}
        key="back"
        onClick={() => {
          setDone(null);
          setAsking("back");
        }}
        type="button"
      >
        <Icon name="back" small />
        {lt(language, "bu_back")}
      </button>,
      <button
        className="ui-btn primary"
        disabled={work.busy}
        key="ok"
        onClick={() => {
          setDone(null);
          decide(true, null);
        }}
        type="button"
      >
        <Icon name="check" small />
        {lt(language, "bu_ok")}
      </button>,
    );
  }

  const note: string | null = closed
    ? lt(language, "bu_closed", label)
    : stage === "WAIT" && mine
      ? lt(language, "bu_self")
      : stage === "WAIT" && !canApprove
        ? lt(language, "bu_wait")
        : stage === "OK"
          ? lt(language, "bu_locked")
          : editable
            ? lt(language, "bu_edit_n")
            : null;

  return (
    <>
      {header}
      <Done text={savedText(shown)} />
      {warns && (
        <div className="ui-notice warn" role="status">
          <Icon name="alert" />
          <p>{lt(language, "bu_not_sent")}</p>
        </div>
      )}
      <section aria-labelledby="bu-for" className="ui-card">
        {data.years.length > 1 && (
          <div
            aria-label={lt(language, "bu_year")}
            className="ui-seg"
            role="group"
          >
            {data.years.map((item) => (
              <button
                aria-pressed={item.fiscal_year === shown}
                key={item.fiscal_year}
                onClick={() => {
                  // A save can end after its year was left: its message waits for that year.
                  setDone((last) => (last?.key === key ? null : last));
                  setYear(item.fiscal_year);
                }}
                type="button"
              >
                {item.fiscal_year}
              </button>
            ))}
          </div>
        )}
        <div className="ui-head">
          <h2 id="bu-for">{lt(language, "bu_for", label)}</h2>
          <StageChip language={language} stage={stage} />
          {actions.length > 0 && <div className="ui-actions">{actions}</div>}
        </div>
        <Who language={language} latest={latest} stage={stage} />
        {latest?.status === "REPLACED" && latest.decision_note !== null && (
          <div className="ui-notice warn" role="status">
            <Icon name="alert" />
            <p>
              {lt(
                language,
                "bu_backed",
                latest.approved_by_name ?? "",
                latest.decision_note,
              )}
            </p>
          </div>
        )}
        <Failure text={failure} />
        <BudgetTable
          accounts={data.accounts}
          amounts={amounts}
          editable={editable}
          language={language}
          onEdit={setEditing}
        />
        {note !== null && (
          <p className="ui-muted">
            <Icon name="info" small /> {note}
          </p>
        )}
      </section>
      {editing !== null && (
        <EditDialog
          account={editing}
          language={language}
          onClose={() => {
            setEditing(null);
          }}
          onSave={(values) => {
            keep(editing.code, values);
            setEditing(null);
            setDone(null);
          }}
          values={amounts[editing.code] ?? MONTHS.map(() => 0)}
        />
      )}
      {asking !== null && (
        <NoteDialog
          busy={work.busy}
          failure={failure}
          language={language}
          onClose={() => {
            setAsking(null);
          }}
          onSend={(text) => {
            if (asking === "own") sendNow(text);
            else decide(false, text);
          }}
          own={asking === "own"}
        />
      )}
    </>
  );
}

function StageChip({ language, stage }: { language: Language; stage: Stage }) {
  if (stage === "OK")
    return (
      <Chip icon="check" tone="ok">
        {lt(language, "bu_st_OK")}
      </Chip>
    );
  if (stage === "WAIT")
    return (
      <Chip icon="clock" tone="warn">
        {lt(language, "bu_st_WAIT")}
      </Chip>
    );
  return <Chip tone="neutral">{lt(language, "bu_st_DRAFT")}</Chip>;
}

function Who({
  language,
  latest,
  stage,
}: {
  language: Language;
  latest: Budget | null;
  stage: Stage;
}) {
  if (latest === null) return null;
  const by = latest.created_by_name ?? "";
  const at = momentText(latest.created_at);
  return (
    <p className="ui-muted">
      {stage === "OK"
        ? lt(
            language,
            "bu_who_ok",
            by,
            at,
            latest.approved_by_name ?? by,
            momentText(latest.approved_at),
          )
        : lt(language, "bu_who", by, at)}
    </p>
  );
}

function BudgetTable({
  language,
  accounts,
  amounts,
  editable,
  onEdit,
}: {
  language: Language;
  accounts: readonly BudgetAccount[];
  amounts: Amounts;
  editable: boolean;
  onEdit: (account: BudgetAccount) => void;
}) {
  const zero = MONTHS.map(() => 0);
  const of = (code: string) => amounts[code] ?? zero;
  const rowsOf = (type: string) =>
    accounts.filter(
      (account) =>
        account.account_type === type &&
        (editable || of(account.code).some((value) => value > 0)),
    );
  const totals = (type: string) =>
    MONTHS.map((_, index) =>
      sum(rowsOf(type).map((account) => of(account.code)[index] ?? 0)),
    );
  const income = totals("INCOME");
  const cost = totals("COST_OF_SALES");
  const spend = totals("EXPENSE");
  const profit = income.map(
    (value, index) => value - (cost[index] ?? 0) - (spend[index] ?? 0),
  );
  const totalRow = (key: LedgerTextKey, values: readonly number[]) => (
    <tr key={key}>
      <th scope="row">
        <b>{lt(language, key)}</b>
      </th>
      {values.map((value, index) => (
        <td className="r ui-num" key={MONTHS[index]}>
          <b>{money(value)}</b>
        </td>
      ))}
      <td className="r ui-num">
        <b>{money(sum(values))}</b>
      </td>
    </tr>
  );
  return (
    <div className="ui-tablewrap">
      <table className="ui-table ui-grid ui-gridwrap">
        <thead>
          <tr>
            <th scope="col">{lt(language, "account")}</th>
            {MONTHS.map((month) => (
              <th className="r" key={month} scope="col">
                {monthShort(language, month)}
              </th>
            ))}
            <th className="r" scope="col">
              {lt(language, "bu_year")}
            </th>
          </tr>
        </thead>
        <tbody>
          {GROUPS.flatMap((group) => {
            const rows = rowsOf(group.type);
            if (rows.length === 0 && group.type === "COST_OF_SALES") return [];
            const out = [
              <tr key={`g-${group.type}`}>
                <th colSpan={14} scope="colgroup">
                  <span className="ui-secname">
                    {lt(language, group.label)}
                  </span>
                </th>
              </tr>,
              ...rows.map((account) => {
                const values = of(account.code);
                const name = `${account.code} · ${accountName(language, account)}`;
                return (
                  <tr key={account.code}>
                    <th scope="row">
                      {editable ? (
                        <button
                          className="ui-btn link"
                          onClick={() => {
                            onEdit(account);
                          }}
                          type="button"
                        >
                          {name}
                        </button>
                      ) : (
                        name
                      )}
                    </th>
                    {values.map((value, index) => (
                      <td className="r ui-num" key={MONTHS[index]}>
                        {money(value)}
                      </td>
                    ))}
                    <td className="r ui-num">
                      <b>{money(sum(values))}</b>
                    </td>
                  </tr>
                );
              }),
            ];
            if (group.type === "INCOME") out.push(totalRow("bu_ti", income));
            if (group.type === "EXPENSE") {
              out.push(totalRow("bu_tx", spend), totalRow("bu_pr", profit));
            }
            return out;
          })}
        </tbody>
      </table>
    </div>
  );
}

function centsText(cents: number): string {
  return (cents / 100).toFixed(2);
}

function EditDialog({
  language,
  account,
  values,
  onClose,
  onSave,
}: {
  language: Language;
  account: BudgetAccount;
  values: readonly number[];
  onClose: () => void;
  onSave: (values: readonly number[]) => void;
}) {
  const [same, setSame] = useState("");
  const [months, setMonths] = useState(values.map(centsText));
  const [errors, setErrors] = useState<readonly boolean[]>([]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cents = months.map((value) =>
      value.trim() === "" ? 0 : centsFromText(value),
    );
    const found = cents.map((value) => value === null || value < 0);
    setErrors(found);
    if (found.some(Boolean)) return;
    onSave(cents.map((value) => value ?? 0));
  }

  return (
    <Dialog
      closeLabel={lt(language, "cancel")}
      onClose={onClose}
      onSubmit={submit}
      submitLabel={lt(language, "bu_use")}
      title={lt(language, "bu_edit_t", accountName(language, account))}
    >
      <div className="ui-row2">
        <div className="ui-field">
          <label htmlFor="bu-all">{lt(language, "bu_same")}</label>
          <div className="ui-money">
            <span aria-hidden="true">$</span>
            <input
              autoComplete="off"
              id="bu-all"
              inputMode="decimal"
              onChange={(event) => {
                setSame(event.target.value);
              }}
              value={same}
            />
          </div>
        </div>
        <div className="ui-field">
          <span aria-hidden="true">&nbsp;</span>
          <button
            className="ui-btn"
            onClick={() => {
              if (same.trim() !== "") setMonths(MONTHS.map(() => same));
            }}
            type="button"
          >
            {lt(language, "bu_fill")}
          </button>
        </div>
      </div>
      <div className="ui-row2">
        {MONTHS.map((month, index) => (
          <div className="ui-field" key={month}>
            <label htmlFor={`bu-${String(month)}`}>
              {monthName(language, month)}
            </label>
            <div className="ui-money">
              <span aria-hidden="true">$</span>
              <input
                aria-describedby={
                  errors[index] === true ? `bu-${String(month)}-e` : undefined
                }
                autoComplete="off"
                id={`bu-${String(month)}`}
                inputMode="decimal"
                onChange={(event) => {
                  const next = [...months];
                  next[index] = event.target.value;
                  setMonths(next);
                }}
                value={months[index] ?? ""}
              />
            </div>
            <FieldError
              id={`bu-${String(month)}-e`}
              text={errors[index] === true ? lt(language, "bu_e_amt") : null}
            />
          </div>
        ))}
      </div>
    </Dialog>
  );
}

function NoteDialog({
  language,
  own,
  busy,
  failure,
  onClose,
  onSend,
}: {
  language: Language;
  own: boolean;
  busy: boolean;
  failure: string | null;
  onClose: () => void;
  onSend: (text: string) => void;
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (text.trim() === "") {
      setError(lt(language, own ? "bu_e_note" : "br_e_reason"));
      return;
    }
    setError(null);
    onSend(text.trim());
  }

  return (
    <Dialog
      busy={busy}
      closeLabel={lt(language, "cancel")}
      onClose={onClose}
      onSubmit={submit}
      submitLabel={lt(language, own ? "bu_send" : "bu_back")}
      title={lt(language, own ? "bu_send" : "bu_back")}
    >
      {own && <p>{lt(language, "bu_own_n")}</p>}
      <div className="ui-field">
        <label htmlFor="bu-note">
          {lt(language, own ? "ow_note" : "reason")}
          <span className="req">{lt(language, "required")}</span>
        </label>
        <input
          aria-describedby={error === null ? undefined : "bu-note-e"}
          autoComplete="off"
          id="bu-note"
          onChange={(event) => {
            setText(event.target.value);
          }}
          value={text}
        />
        <FieldError id="bu-note-e" text={error} />
      </div>
      <Failure text={failure} />
    </Dialog>
  );
}
