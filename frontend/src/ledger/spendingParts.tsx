// R8 (DL-322): the parts the Expense requests, Expenses and Supplier bills tabs share, moved word
// for word from SpendingPage.tsx.

import { Icon } from "../shell/icons";
import { Chip } from "../shell/ui";
import { type Language } from "../signInText";
import { accountName, money } from "./LedgerPage";
import { FieldError } from "./parts";
import { type ExpenseRequest, type SpendAccount } from "./spendingClient";
import { type LedgerTextKey, lt } from "./text";

export interface Rights {
  send: boolean;
  approve: boolean;
  overLimit: boolean;
  pay: boolean;
}

export function named(
  language: Language,
  code: string | null,
  en: string | null,
  km: string | null,
): string {
  if (code === null) return "—";
  if (en === null) return code;
  return `${code} · ${accountName(language, { name_en: en, name_km: km })}`;
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
}

export function MoneyFrom({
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
  accounts: readonly SpendAccount[];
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
            {account.code} · {accountName(language, account)}
          </option>
        ))}
      </select>
    </div>
  );
}

export function isOwed(request: ExpenseRequest): boolean {
  return request.owed_to_staff_cents > 0;
}

export function isLate(request: ExpenseRequest): boolean {
  return request.advance_late || request.is_late;
}

/** The Expense limit: `null` when the server has none, `undefined` while it is not read. */
export type ExpenseLimit = number | null | undefined;

/** A limit or a number of days as text: "—" when it is not read or the server has none. */
export function orDash(
  value: number | null | undefined,
  write: (value: number) => string = String,
): string {
  return value === null || value === undefined ? "—" : write(value);
}

/**
 * The read that follows a save, for the number in the saved message. The record is saved by then,
 * so a failure here is not a failure of the save: it answers null. Never put the save in `read`.
 */
export async function afterSave<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch {
    return null;
  }
}

/**
 * The saved message: "—" for a number that is missing. `read` is the answer of `afterSave`; when
 * it is null the message also says that the number was not read and not to send it again.
 */
export function savedText(
  language: Language,
  read: object | null,
  key: LedgerTextKey,
  ...values: (string | null | undefined)[]
): string {
  const text = lt(language, key, ...values.map((value) => value ?? "—"));
  return read === null ? `${text} ${lt(language, "saved_unread")}` : text;
}

/** With no limit on the server, only the Owner approves. */
export function overLimit(
  request: ExpenseRequest,
  limit: number | null,
): boolean {
  return limit === null || request.amount_cents > limit;
}

export function canApprove(
  request: ExpenseRequest,
  rights: Rights,
  actorId: string | null,
  limit: ExpenseLimit,
): boolean {
  return (
    request.status === "WAITING" &&
    request.requested_by !== actorId &&
    (rights.overLimit ||
      (rights.approve && limit !== undefined && !overLimit(request, limit)))
  );
}

export function paidFromText(
  language: Language,
  request: ExpenseRequest,
): string {
  if (request.paid_how === "ADVANCE") return lt(language, "er_f_ADV");
  if (request.paid_how === "OWN_MONEY") return lt(language, "er_f_OWN");
  if (request.paid_how === "PAY_LATER") return lt(language, "er_f_LATER");
  return request.paid_from_name === null
    ? (request.paid_from_code ?? "—")
    : accountName(language, {
        name_en: request.paid_from_name,
        name_km: request.paid_from_name_km,
      });
}

export function requestDay(request: ExpenseRequest): string {
  return request.spent_on ?? request.created_at.slice(0, 10);
}

export function StatusChip({
  language,
  request,
}: {
  language: Language;
  request: ExpenseRequest;
}) {
  const key = `er_st_${request.status}` as LedgerTextKey;
  if (request.status === "WAITING")
    return (
      <Chip icon="clock" tone="warn">
        {lt(language, key)}
      </Chip>
    );
  if (request.status === "APPROVED")
    return (
      <Chip icon="check" tone="info">
        {lt(language, key)}
      </Chip>
    );
  if (request.status === "PAID_OUT")
    return (
      <Chip
        icon={request.advance_late ? "alert" : "payments"}
        tone={request.advance_late ? "err" : "info"}
      >
        {lt(language, key)}
      </Chip>
    );
  if (request.status === "DONE")
    return (
      <Chip icon="check" tone="ok">
        {lt(language, key)}
      </Chip>
    );
  return <Chip tone="neutral">{lt(language, key)}</Chip>;
}

export function MoreChips({
  language,
  request,
}: {
  language: Language;
  request: ExpenseRequest;
}) {
  const chips = [
    request.kind === "URGENT_REPORT" && (
      <Chip key="rep" tone="neutral">
        {lt(language, "er_rep")}
      </Chip>
    ),
    request.own_spending_note !== null && (
      <Chip key="own" tone="neutral">
        {lt(language, "er_own")}
      </Chip>
    ),
    isLate(request) && (
      <Chip icon="alert" key="late" tone="err">
        {lt(language, "er_late")}
      </Chip>
    ),
    isOwed(request) && (
      <Chip key="owed" tone="warn">
        {lt(language, "er_owed")}
      </Chip>
    ),
  ].filter(Boolean);
  if (chips.length === 0) return null;
  return <span className="ui-sub2 ui-actions">{chips}</span>;
}

export type RequestAction = "approve" | "advance" | "bill" | "payback" | "void";

export function nextAction(
  request: ExpenseRequest,
  rights: Rights,
  actorId: string | null,
  limit: ExpenseLimit,
): RequestAction | null {
  if (canApprove(request, rights, actorId, limit)) return "approve";
  if (request.status === "APPROVED" && rights.pay)
    return request.paid_how === "ADVANCE" ? "advance" : "bill";
  if (request.status === "PAID_OUT" && rights.pay) return "bill";
  if (isOwed(request) && rights.pay) return "payback";
  return null;
}

export const ACTION_TEXT: Record<RequestAction, LedgerTextKey> = {
  approve: "er_approve",
  advance: "er_give",
  bill: "er_bill",
  payback: "er_payback",
  void: "er_void",
};

export const ACTION_ICON = {
  approve: "check",
  advance: "payments",
  bill: "invoice",
  payback: "payments",
  void: "x",
} as const;

/** The lines of an entry, as "1020 · debit $10.00". */
export function EntryLines({
  language,
  lines,
}: {
  language: Language;
  lines: readonly { code: string; debit: number; credit: number }[];
}) {
  return (
    <>
      <p>{lt(language, "ent39")}</p>
      <ul>
        {lines.map((line) => (
          <li key={`${line.code}-${String(line.debit)}`}>
            <span className="ui-num">{line.code}</span> ·{" "}
            {line.debit > 0
              ? lt(language, "wo_dr", money(line.debit))
              : lt(language, "wo_cr", money(line.credit))}
          </li>
        ))}
      </ul>
    </>
  );
}

/** Asks for a reason, then calls `send` with it (Void expense, Reverse payment). */
export function ReasonField({
  language,
  value,
  error,
  onChange,
}: {
  language: Language;
  value: string;
  error: string | null;
  onChange: (value: string) => void;
}) {
  return (
    <div className="ui-field">
      <label htmlFor="rv-reason">
        {lt(language, "reason")}
        <span className="req">{lt(language, "required")}</span>
      </label>
      <input
        aria-describedby={error === null ? undefined : "rv-reason-e"}
        autoComplete="off"
        id="rv-reason"
        maxLength={160}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        value={value}
      />
      <FieldError id="rv-reason-e" text={error} />
    </div>
  );
}

/** DL-373: true when an expense of `cents` is above the Expense limit. */
export function aboveLimit(
  cents: number | null,
  limit: number | null,
): boolean {
  return cents !== null && limit !== null && cents > limit;
}

/**
 * DL-373 (mock-up of 04/12/2026, fix 1): above the Expense limit, an expense typed by the
 * Manager or Accountant waits for the Owner, so the form says so; the Owner's own needs a
 * short note and posts at once. Nothing shows up to the limit.
 */
export function BigExpenseNote({
  language,
  cents,
  limit,
  owner,
  note,
  error,
  onChange,
}: {
  language: Language;
  cents: number | null;
  limit: number | null;
  /** Holds `expenses.approve_over_limit`. */
  owner: boolean;
  note: string;
  error: string | null;
  onChange: (value: string) => void;
}) {
  if (!aboveLimit(cents, limit)) return null;
  if (!owner)
    return (
      <div className="ui-notice warn" role="status">
        <Icon name="alert" />
        <p>
          <b>{lt(language, "hx_above", money(limit))}</b>{" "}
          {lt(language, "hx_waits")}
        </p>
      </div>
    );
  return (
    <div className="ui-field">
      <label htmlFor="hx-note">
        {lt(language, "hx_note", money(limit))}
        <span className="req">{lt(language, "required")}</span>
      </label>
      <input
        aria-describedby={error === null ? undefined : "hx-note-e"}
        aria-invalid={error !== null}
        autoComplete="off"
        id="hx-note"
        maxLength={300}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        value={note}
      />
      <FieldError id="hx-note-e" text={error} />
    </div>
  );
}

/** DL-373: the button of an expense form: Send to the Owner, Save and post, or Save. */
export function bigExpenseLabel(
  language: Language,
  cents: number | null,
  limit: number | null,
  owner: boolean,
): string {
  if (!aboveLimit(cents, limit)) return lt(language, "save");
  return lt(language, owner ? "hx_post" : "hx_send");
}
