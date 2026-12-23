// Accountant AI step 3 (DL-281, mock-up of 24/11/2026): the bill on the Expense forms (Expense
// report, Bring the bill, Record expense, Supplier bill). Every form keeps a photo of the bill,
// or "No bill" with a reason. Read the bill asks the office job to read the photo; the form
// fills and each filled field shows "AI read" until the person changes it. The AI never fills
// why the money was spent, how it was paid or an approval. A bill that looks entered already
// needs a reason to send. The approver sees the photo, the marks and what was changed.

import { type ReactNode, useEffect, useRef, useState } from "react";

import { dayText } from "../shell/format";
import { Icon } from "../shell/icons";
import { Chip } from "../shell/ui";
import type { Language } from "../signInText";
import {
  BILL_TYPES,
  type BillApi,
  type BillPhoto,
  type BillRead,
  type BillReading,
  type BillSearch,
  type BillSent,
  type ReadingForm,
  type RecordBill,
  type RepeatedBill,
} from "./billClient";
import { beforeSave, LedgerError } from "./ledgerClient";
import { accountName, money } from "./LedgerPage";
import { type SpendingForm } from "./spendingClient";
import { lt } from "./text";

/** How often the form asks for the reading, and how long it waits (the office job runs every
 * 10 seconds). Tests make it short. */
export const READING_POLL = { ms: 2000, giveUpMs: 120_000 };

export interface BillDraft {
  photos: BillPhoto[];
  noBill: boolean;
  noBillReason: string;
  billNumber: string;
  /** Null: no warning. An empty list: the server said that the bill repeats one, and the search
   * found no record; the warning and its field still show. */
  repeats: RepeatedBill[] | null;
  repeatReason: string;
  /** Which bill the warning and its reason are about (`useBill`). */
  repeatsOf: string | null;
  /** From the last reading: the item lines and why the AI chose the account. */
  items: string[];
  accountReason: string | null;
}

export const EMPTY_BILL: BillDraft = {
  photos: [],
  noBill: false,
  noBillReason: "",
  billNumber: "",
  repeats: null,
  repeatReason: "",
  repeatsOf: null,
  items: [],
  accountReason: null,
};

/** The values of a form that say which bill it is: those that the server compares to find a
 * repeated bill. */
export interface BillValues {
  currency: "USD" | "KHR";
  /** Cents, or whole riel for a riel bill. */
  amount: number | null;
  /** Null when the form sends no supplier. */
  supplier: string | null;
  day: string;
  /** Left out when the bill number is the one of the `BillDraft`. */
  number?: string;
}

/** The bill of a form. The warning about a repeated bill and its reason count only for the bill
 * they were shown for: with other values `bill` has neither, so the next press checks the changed
 * bill and sends no old reason. With the old values again, both are back (DL-281). */
export function useBill(values: BillValues): {
  bill: BillDraft;
  setBill: (next: BillDraft) => void;
  /** Shows the warning for the bill of this render, the one that was searched. */
  warn: (repeats: RepeatedBill[]) => void;
  /** The dialog still holds the bill of this render: false when it was changed since the press. */
  sameBill: () => boolean;
} {
  const [draft, setDraft] = useState(EMPTY_BILL);
  const which = JSON.stringify([
    values.currency,
    values.amount,
    values.supplier?.trim().toLowerCase() ?? null,
    values.day,
    (values.number ?? draft.billNumber).trim().toLowerCase(),
  ]);
  const latest = useRef(which);
  latest.current = which;
  return {
    sameBill: () => latest.current === which,
    bill:
      draft.repeatsOf === which
        ? draft
        : { ...draft, repeats: null, repeatReason: "", repeatsOf: null },
    setBill: (next) => {
      // A bill that shows no warning must not wipe the one kept for the old values.
      setDraft(({ repeats, repeatReason, repeatsOf }) =>
        next.repeats === null
          ? { ...next, repeats, repeatReason, repeatsOf }
          : next,
      );
    },
    warn: (repeats) => {
      setDraft((now) => {
        // A typed reason stays for the same bill, or when each record was already shown.
        const shown =
          repeats.length > 0 &&
          repeats.every((repeat) =>
            now.repeats?.some(
              (old) => old.kind === repeat.kind && old.id === repeat.id,
            ),
          );
        const keep = shown || now.repeatsOf === which;
        return {
          ...now,
          repeats,
          repeatReason: keep ? now.repeatReason : "",
          repeatsOf: which,
        };
      });
    },
  };
}

/** The field the form must fix before sending, or null. */
export function billProblem(
  language: Language,
  draft: BillDraft,
): string | null {
  if (draft.noBill) {
    return draft.noBillReason.trim() === ""
      ? lt(language, "bl_e_none_why")
      : null;
  }
  return draft.photos.length === 0 ? lt(language, "bl_e_need") : null;
}

/** The bill sent with the form; the bill number goes only with an Expense report. */
export function billSent(draft: BillDraft, withNumber = false): BillSent {
  const sent: BillSent = {
    photo_ids: draft.noBill ? [] : draft.photos.map((photo) => photo.id),
    no_bill_reason: draft.noBill ? draft.noBillReason.trim() : null,
    repeat_reason:
      draft.repeatReason.trim() === "" ? null : draft.repeatReason.trim(),
  };
  if (withNumber) {
    sent.bill_number =
      draft.billNumber.trim() === "" ? null : draft.billNumber.trim();
  }
  return sent;
}

/** Sends the form unless the bill repeats one already recorded and no reason is given; then
 * answers the repeats for the warning. The server checks again (BILL_REPEATED): then the answer
 * is always repeats, an empty list when the search finds no record, and the form still warns.
 * With `notKnown`, an earlier try of the same save got no clear answer: the first search is left
 * out, because it would find that try and warn about it (DL-397). When the bill was changed while
 * the press ran (`sameBill`), repeats would warn about a bill that is no longer in the dialog: the
 * press then fails as refused, with no reason to show, so the dialog says "not saved" (DL-281). */
export async function sendWithBill<T>(
  api: BillApi,
  propertyId: string,
  draft: BillDraft,
  search: BillSearch,
  send: () => Promise<T>,
  notKnown = false,
  sameBill: () => boolean = () => true,
): Promise<{ repeats: RepeatedBill[] } | { sent: T }> {
  const searched = () => beforeSave(() => api.repeated(propertyId, search));
  const warning = (repeats: RepeatedBill[]) => {
    if (!sameBill()) throw new LedgerError(422, null, "BILL_REPEATED");
    return { repeats };
  };
  if (!notKnown && draft.repeatReason.trim() === "") {
    const repeats = await searched();
    if (repeats.length > 0) return warning(repeats);
  }
  try {
    return { sent: await send() };
  } catch (error) {
    if (error instanceof LedgerError && error.code === "BILL_REPEATED") {
      return warning(await searched());
    }
    throw error;
  }
}

/** The fields the AI filled, until the person changes each one. */
export function useAiMarks(): {
  has: (field: string) => boolean;
  set: (fields: string[]) => void;
  clear: (field: string) => void;
} {
  const [marks, setMarks] = useState<ReadonlySet<string>>(new Set());
  return {
    has: (field) => marks.has(field),
    set: (fields) => {
      setMarks(new Set(fields));
    },
    clear: (field) => {
      setMarks((now) => {
        if (!now.has(field)) return now;
        const next = new Set(now);
        next.delete(field);
        return next;
      });
    },
  };
}

export function AiMark({
  language,
  show,
}: {
  language: Language;
  show: boolean;
}) {
  if (!show) return null;
  return (
    <span className="ui-chip info bill-ai">
      <Icon name="zap" small />
      {lt(language, "bl_ai")}
    </span>
  );
}

/** The whole amount as the form types it: dollars with cents, or whole riel. */
export function amountText(minor: number, currency: "USD" | "KHR"): string {
  return currency === "USD" ? (minor / 100).toFixed(2) : String(minor);
}

/** A riel total in cents at the app's rate (the server checks the rate again). */
export function rielToCents(riel: number, khrPerUsd: number): number {
  return Math.round((riel * 100) / khrPerUsd);
}

function repeatLine(language: Language, repeat: RepeatedBill): string {
  const amount =
    repeat.currency === "KHR" && repeat.original_amount_minor !== null
      ? `${repeat.original_amount_minor.toLocaleString("en-US")} ៛`
      : repeat.amount_cents === null
        ? "—"
        : money(repeat.amount_cents);
  return lt(
    language,
    "bl_repeat_line",
    repeat.number ?? "—",
    repeat.spent_on === null ? "—" : dayText(repeat.spent_on),
    repeat.supplier_name ?? "—",
    `${amount} (${lt(
      language,
      repeat.why === "SAME_BILL_NUMBER" ? "bl_same_number" : "bl_same_amount",
    )})`,
  );
}

type Phase = "idle" | "reading" | "done" | "cannot" | "limit" | "off" | "slow";

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Why the total of a read bill does not fill the amount, or null when it does. */
function noAmountText(
  language: Language,
  read: BillRead,
  rate: SpendingForm["rate"] | undefined,
): string | null {
  if (read.total_minor === null || read.currency === null)
    return lt(language, "bl_no_total");
  return read.currency === "KHR" && rate === null
    ? lt(language, "bl_no_rate", read.total_minor.toLocaleString("en-US"))
    : null;
}

/** How many fields the AI read (the person checks each one). A total that does not fill the
 * amount does not count. */
function readCount(read: BillRead, amountFilled: boolean): number {
  return [
    read.supplier_name ?? read.supplier_read,
    read.bill_date,
    read.bill_number,
    amountFilled ? read.total_minor : null,
    read.account_code,
    read.unit_id,
  ].filter((value) => value !== null).length;
}

export function BillField({
  language,
  propertyId,
  api,
  form,
  value,
  onChange,
  onRead,
  error,
  repeatError,
  rate,
  readFillsNumber = false,
}: {
  language: Language;
  propertyId: string;
  api: BillApi;
  form: ReadingForm;
  value: BillDraft;
  onChange: (next: BillDraft) => void;
  /** Fills the form from what the AI read. */
  onRead: (read: BillRead) => void;
  error: string | null;
  repeatError: string | null;
  /** For a form that keeps dollars: the riel rate it turns a riel total with, or null when there
   * is none. A form that keeps the riel amount leaves it out. */
  rate?: SpendingForm["rate"];
  /** An Expense report keeps the bill number in `value`, so Read the bill fills it there. The other
   * forms keep it themselves and fill it in `onRead`. */
  readFillsNumber?: boolean;
}) {
  const [state, setState] = useState<{
    enabled: boolean;
    limit_used: boolean;
  } | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [lastRead, setLastRead] = useState<BillRead | null>(null);
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  const latest = useRef(value);
  latest.current = value;

  useEffect(() => {
    alive.current = true;
    api.state(propertyId).then(
      (found) => {
        if (alive.current) setState(found);
      },
      () => {
        if (alive.current) setState(null);
      },
    );
    return () => {
      alive.current = false;
    };
  }, [api, propertyId]);

  const canRead = state?.enabled === true;
  const id = `bill-${form.toLowerCase()}`;

  async function picked(file: File) {
    setProblem(null);
    if (!(BILL_TYPES as readonly string[]).includes(file.type)) {
      setProblem(lt(language, "bl_e_type"));
      return;
    }
    if (latest.current.photos.length >= 5) {
      setProblem(lt(language, "bl_e_five"));
      return;
    }
    setAdding(true);
    try {
      const photo = await api.addPhoto(propertyId, file);
      if (!alive.current) return;
      const now = latest.current;
      if (!now.photos.some((item) => item.id === photo.id)) {
        onChange({ ...now, photos: [...now.photos, photo], noBill: false });
      }
      setPhase("idle");
    } catch (caught) {
      if (!alive.current) return;
      setProblem(
        lt(
          language,
          "bl_e_upload",
          caught instanceof LedgerError && caught.detail !== null
            ? caught.detail
            : "",
        ).trim(),
      );
    } finally {
      if (alive.current) setAdding(false);
    }
  }

  function finished(reading: BillReading) {
    if (reading.status === "DONE" && reading.result !== null) {
      const read = reading.result;
      onChange({
        ...latest.current,
        items: read.items,
        accountReason: read.account_reason,
        billNumber: readFillsNumber
          ? (read.bill_number ?? latest.current.billNumber)
          : latest.current.billNumber,
      });
      onRead(read);
      setLastRead(read);
      setPhase("done");
    } else if (reading.status === "LIMIT") setPhase("limit");
    else if (reading.status === "OFF") setPhase("off");
    else setPhase("cannot");
  }

  async function read() {
    const photo = latest.current.photos.at(-1);
    if (photo === undefined) return;
    setProblem(null);
    setPhase("reading");
    try {
      let reading = await api.askReading(propertyId, photo.id, form);
      const started = Date.now();
      while (reading.status === "WAITING" || reading.status === "READING") {
        if (Date.now() - started > READING_POLL.giveUpMs) {
          if (alive.current) setPhase("slow");
          return;
        }
        await pause(READING_POLL.ms);
        if (!alive.current) return;
        reading = await api.reading(propertyId, reading.id);
      }
      if (alive.current) finished(reading);
    } catch {
      if (alive.current) setPhase("cannot");
    }
  }

  const noAmount =
    lastRead === null ? null : noAmountText(language, lastRead, rate);
  const notice: Record<Exclude<Phase, "idle" | "reading">, ReactNode> = {
    done: lastRead !== null && (
      <>
        <div className="ui-notice info" role="status">
          <Icon name="zap" />
          <p>
            {lt(
              language,
              "bl_read_n",
              String(readCount(lastRead, noAmount === null)),
            )}
          </p>
        </div>
        {noAmount !== null && (
          <div className="ui-notice warn" role="status">
            <Icon name="alert" />
            <p>{noAmount}</p>
          </div>
        )}
      </>
    ),
    cannot: (
      <div className="ui-notice warn" role="status">
        <Icon name="alert" />
        <p>{lt(language, "bl_cannot")}</p>
      </div>
    ),
    limit: (
      <div className="ui-notice warn" role="status">
        <Icon name="alert" />
        <p>{lt(language, "bl_limit")}</p>
      </div>
    ),
    off: (
      <div className="ui-notice warn" role="status">
        <Icon name="alert" />
        <p>{lt(language, "bl_off")}</p>
      </div>
    ),
    slow: (
      <div className="ui-notice warn" role="status">
        <Icon name="alert" />
        <p>{lt(language, "bl_slow")}</p>
      </div>
    ),
  };

  return (
    <fieldset aria-describedby={`${id}-h`} className="bill-field">
      <legend>
        {lt(language, "bl_title")}
        <span className="req">{lt(language, "required")}</span>
      </legend>
      <input
        accept="image/jpeg,image/png,image/webp,application/pdf"
        aria-label={lt(language, "bl_add")}
        data-testid={`${id}-file`}
        hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file !== undefined) void picked(file);
        }}
        ref={picker}
        type="file"
      />
      {value.noBill ? (
        <>
          <p className="ui-muted" id={`${id}-h`}>
            <Chip icon="alert" tone="warn">
              {lt(language, "bl_none")}
            </Chip>{" "}
            {lt(language, "bl_none_n")}
          </p>
          <div className="ui-field">
            <label htmlFor={`${id}-why`}>
              {lt(language, "bl_none_why")}
              <span className="req">{lt(language, "required")}</span>
            </label>
            <textarea
              aria-describedby={error === null ? undefined : `${id}-e`}
              aria-invalid={error !== null}
              id={`${id}-why`}
              onChange={(event) => {
                onChange({ ...value, noBillReason: event.target.value });
              }}
              rows={2}
              value={value.noBillReason}
            />
          </div>
          <button
            className="ui-btn link"
            onClick={() => {
              onChange({ ...value, noBill: false });
            }}
            type="button"
          >
            {lt(language, "bl_have")}
          </button>
        </>
      ) : (
        <>
          <p className="ui-muted" id={`${id}-h`}>
            {lt(language, canRead ? "bl_take" : "bl_take_plain")}
          </p>
          {value.photos.length > 0 && (
            <ul className="ui-photos bill-photos">
              {value.photos.map((photo, index) => (
                <li key={photo.id}>
                  <a
                    aria-label={lt(language, "bl_open")}
                    href={api.photoUrl(propertyId, photo.id)}
                    rel="noreferrer"
                    target="_blank"
                  >
                    <img
                      alt={lt(language, "bl_photo_alt", String(index + 1))}
                      height={90}
                      src={api.photoUrl(propertyId, photo.id)}
                      width={120}
                    />
                  </a>
                  <button
                    className="ui-btn link"
                    disabled={phase === "reading"}
                    onClick={() => {
                      onChange({
                        ...value,
                        photos: value.photos.filter(
                          (item) => item.id !== photo.id,
                        ),
                      });
                    }}
                    type="button"
                  >
                    {lt(language, "bl_remove")}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="ui-actions bill-actions">
            <button
              className="ui-btn"
              disabled={
                adding || phase === "reading" || value.photos.length >= 5
              }
              onClick={() => picker.current?.click()}
              type="button"
            >
              <Icon name="upload" small />
              {lt(language, adding ? "bl_adding" : "bl_add")}
            </button>
            {canRead && value.photos.length > 0 && (
              <button
                className="ui-btn primary"
                disabled={adding || phase === "reading" || state.limit_used}
                onClick={() => {
                  void read();
                }}
                type="button"
              >
                <Icon name="zap" small />
                {lt(language, phase === "reading" ? "bl_reading" : "bl_read")}
              </button>
            )}
            <button
              className="ui-btn ghost"
              disabled={adding || phase === "reading"}
              onClick={() => {
                onChange({ ...value, noBill: true });
              }}
              type="button"
            >
              {lt(language, "bl_none")}
            </button>
          </div>
          {canRead && state.limit_used && value.photos.length > 0 && (
            <p className="ui-muted">{lt(language, "bl_limit")}</p>
          )}
          {phase === "reading" && (
            <p aria-live="polite" className="ui-muted">
              {lt(language, "bl_reading")}
            </p>
          )}
          {phase !== "idle" && phase !== "reading" && notice[phase]}
          {value.items.length > 0 && (
            <p className="ui-muted">
              {lt(language, "bl_items", value.items.join(", "))}
            </p>
          )}
        </>
      )}
      {problem !== null && (
        <p className="ui-error" role="alert">
          {problem}
        </p>
      )}
      {error !== null && (
        <p className="ui-error" id={`${id}-e`} role="alert">
          {error}
        </p>
      )}
      {value.repeats !== null && (
        <div className="ui-notice warn bill-repeat" role="status">
          <Icon name="alert" />
          <div>
            <p>
              <b>{lt(language, "bl_repeat")}</b>
            </p>
            {value.repeats.length > 0 && (
              <ul>
                {value.repeats.map((repeat) => (
                  <li key={`${repeat.kind}-${repeat.id}`}>
                    {repeatLine(language, repeat)}
                  </li>
                ))}
              </ul>
            )}
            <div className="ui-field">
              <label htmlFor={`${id}-again`}>
                {lt(language, "bl_repeat_why")}
                <span className="req">{lt(language, "required")}</span>
              </label>
              <textarea
                aria-describedby={
                  repeatError === null ? undefined : `${id}-again-e`
                }
                aria-invalid={repeatError !== null}
                id={`${id}-again`}
                onChange={(event) => {
                  onChange({ ...value, repeatReason: event.target.value });
                }}
                rows={2}
                value={value.repeatReason}
              />
              {repeatError !== null && (
                <p className="ui-error" id={`${id}-again-e`} role="alert">
                  {repeatError}
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </fieldset>
  );
}

/** The number on the bill. Each form that keeps a bill shows it directly under `BillField`, also
 * with "No bill", because it is sent then too. The server takes at most 80 characters. */
export function BillNumberField({
  id,
  language,
  marked,
  value,
  onChange,
}: {
  id: string;
  language: Language;
  /** The AI read it, and the person has not changed it. */
  marked: boolean;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="ui-field">
      <label htmlFor={id}>
        {lt(language, "bl_number")}
        <AiMark language={language} show={marked} />
      </label>
      <input
        autoComplete="off"
        id={id}
        maxLength={80}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        value={value}
      />
    </div>
  );
}

/** What the record says, to compare with what the AI read. */
export interface RecordValues {
  supplier: string | null;
  totalMinor: number | null;
  currency: "USD" | "KHR";
  date: string | null;
  accountCode: string | null;
  unitNumber: string | null;
  billNumber: string | null;
}

function aiLines(
  language: Language,
  read: BillRead,
  record: RecordValues,
  who: string,
): string[] {
  const lines: string[] = [];
  const compare = (label: string, said: string | null, same: boolean) => {
    if (said === null) return;
    lines.push(
      same
        ? lt(language, "bl_ai_same", label)
        : lt(language, "bl_ai_changed", label, said, who),
    );
  };
  const supplier = read.supplier_name ?? read.supplier_read;
  compare(
    lt(language, "bl_f_supplier"),
    supplier,
    supplier !== null &&
      record.supplier !== null &&
      supplier.trim().toLowerCase() === record.supplier.trim().toLowerCase(),
  );
  if (read.total_minor !== null && read.currency !== null) {
    compare(
      lt(language, "bl_f_total"),
      read.currency === "KHR"
        ? `${read.total_minor.toLocaleString("en-US")} ៛`
        : money(read.total_minor),
      read.currency === record.currency &&
        read.total_minor === record.totalMinor,
    );
  }
  compare(
    lt(language, "bl_f_date"),
    read.bill_date === null ? null : dayText(read.bill_date),
    read.bill_date === record.date,
  );
  if (read.account_code !== null) {
    compare(
      lt(language, "bl_f_account"),
      `${read.account_code} · ${accountName(language, {
        name_en: read.account_name ?? read.account_code,
        name_km: read.account_name_km,
      })}`,
      read.account_code === record.accountCode,
    );
  }
  compare(
    lt(language, "bl_f_unit"),
    read.unit_number,
    read.unit_number === record.unitNumber,
  );
  compare(
    lt(language, "bl_f_number"),
    read.bill_number,
    read.bill_number !== null &&
      record.billNumber !== null &&
      read.bill_number.trim().toLowerCase() ===
        record.billNumber.trim().toLowerCase(),
  );
  return lines;
}

/** The approver's view of a record's bill: the photos, No bill and its reason, a bill sent
 * again with its reason, and what the AI read next to what was sent. */
export function BillView({
  language,
  propertyId,
  api,
  which,
  title,
  record,
  who,
}: {
  language: Language;
  propertyId: string;
  api: BillApi;
  which: { request_id?: string; expense_id?: string };
  title: string;
  record: RecordValues;
  who: string;
}) {
  const [bill, setBill] = useState<RecordBill | null>(null);
  const key = `${which.request_id ?? ""}|${which.expense_id ?? ""}`;
  useEffect(() => {
    let live = true;
    const [request_id, expense_id] = key.split("|");
    api
      .billOf(propertyId, {
        ...(request_id ? { request_id } : {}),
        ...(expense_id ? { expense_id } : {}),
      })
      .then(
        (found) => {
          if (live) setBill(found);
        },
        () => {
          if (live) setBill(null);
        },
      );
    return () => {
      live = false;
    };
  }, [api, propertyId, key]);
  if (
    bill === null ||
    (bill.photos.length === 0 && bill.no_bill_reason === null)
  ) {
    return null;
  }
  const lines =
    bill.ai_read === null
      ? []
      : aiLines(
          language,
          bill.ai_read.result,
          { ...record, billNumber: record.billNumber ?? bill.bill_number },
          who,
        );
  return (
    <div className="bill-view">
      <h3>{title}</h3>
      {bill.no_bill_reason !== null && (
        <p>
          <Chip icon="alert" tone="warn">
            {lt(language, "bl_none")}
          </Chip>{" "}
          {lt(language, "bl_view_none", bill.no_bill_reason)}
        </p>
      )}
      {bill.photos.length > 0 && (
        <>
          <ul className="ui-photos bill-photos">
            {bill.photos.map((photo, index) => (
              <li key={photo.id}>
                <a
                  aria-label={lt(language, "bl_open")}
                  href={api.photoUrl(propertyId, photo.id)}
                  rel="noreferrer"
                  target="_blank"
                >
                  <img
                    alt={lt(language, "bl_photo_alt", String(index + 1))}
                    height={90}
                    loading="lazy"
                    src={api.photoUrl(propertyId, photo.id)}
                    width={120}
                  />
                </a>
              </li>
            ))}
          </ul>
          <p className="ui-muted">{lt(language, "bl_view_kept")}</p>
        </>
      )}
      {bill.repeat_reason !== null && (
        <div className="ui-notice warn" role="status">
          <Icon name="alert" />
          <p>
            {lt(
              language,
              "bl_view_again",
              bill.repeat_of.map((repeat) => repeat.number ?? "—").join(", "),
              bill.repeat_reason,
            )}
          </p>
        </div>
      )}
      {lines.length > 0 ? (
        <ul className="bill-ai-lines">
          {lines.map((line) => (
            <li key={line}>
              <AiMark language={language} show /> {line}
            </li>
          ))}
        </ul>
      ) : (
        bill.photos.length > 0 && (
          <p className="ui-muted">{lt(language, "bl_view_typed")}</p>
        )
      )}
    </div>
  );
}
