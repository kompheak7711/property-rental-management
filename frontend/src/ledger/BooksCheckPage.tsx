// Accountant AI step 4 (DL-282, mock-up phase 4): Administration › Ledger › Books check. The
// server finds every line itself (app rules, no AI) each time the page opens, in 3 groups. A
// "Please check" or "For your information" line may be marked "Checked, it is fine" with a note,
// kept for good; a "Fix before month close" line goes only when it is fixed. An unusual amount
// shows the reason the AI wrote at night, marked AI. The server checks everything again.

import "../shell/screens.css";

import { useCallback, useRef, useState } from "react";

import { dayText, momentText } from "../shell/format";
import { Icon } from "../shell/icons";
import { hashForPage } from "../shell/navigation";
import { PageHead } from "../shell/pageHead";
import { Chip, type Tone } from "../shell/ui";
import type { Language } from "../signInText";
import {
  type BooksCheck,
  type BooksCheckApi,
  type BooksChecked,
  type BooksGroup,
  type BooksLine,
  booksCheckApi as defaultBooksCheckApi,
} from "./booksCheckClient";
import { money, useRead, Waiting } from "./LedgerPage";
import { Done, FieldError, Failure, useBusy } from "./SpendingPage";
import { hasLedgerText, type LedgerTextKey, lt, monthLabel } from "./text";

export interface BooksCheckPageProps {
  language: Language;
  propertyId: string;
  active: boolean;
  api?: BooksCheckApi;
}

const GROUPS: readonly BooksGroup[] = ["FIX", "CHECK", "INFO"];
const TONES: Record<BooksGroup, Tone> = {
  FIX: "err",
  CHECK: "warn",
  INFO: "info",
};

// The page that fixes each red month-close check.
const CLOSE_TITLES: Record<string, LedgerTextKey> = {
  BOOKS_CHECK: "cl_books",
  NOTHING_WAITING: "cl_wait",
  NO_LATE_ADVANCE: "cl_late",
  BANK_MATCHED: "cl_bank",
  CASH_COUNTED: "cl_cash",
  DEPRECIATION_DONE: "cl_dep",
  RIEL_VALUED: "cl_fx",
  PAYROLL_APPROVED: "cl_pay",
};

interface Shown {
  title: string;
  amount: string;
  why: string;
  href: string;
  go: string;
}

function detail(line: BooksLine, name: string): string {
  const value = line.details[name];
  return typeof value === "string" ? value : "";
}

function count(line: BooksLine, name: string): number {
  const value = line.details[name];
  return typeof value === "number" ? value : 0;
}

function textList(line: BooksLine, name: string): string[] {
  const value = line.details[name];
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function accountOf(language: Language, line: BooksLine): string {
  const km = detail(line, "account_name_km");
  return language === "km" && km !== "" ? km : detail(line, "account_name");
}

function times(hundredths: number): string {
  return (hundredths / 100).toFixed(1).replace(/\.0$/, "");
}

/** What a line says, from the fixed kind the server gives. */
export function describe(language: Language, line: BooksLine): Shown {
  const ref = line.ref ?? "";
  const amount = money(line.amount_cents);
  switch (line.kind) {
    case "NEEDS_CHECK":
      return {
        title: lt(language, "bkc_needs", String(count(line, "count"))),
        amount: "",
        why: lt(language, "bkc_needs_d", dayText(line.since)),
        href: hashForPage("needscheck"),
        go: lt(language, "bkc_go_needscheck"),
      };
    case "CLOSE_CHECK": {
      const month = monthLabel(language, detail(line, "month"));
      const check = CLOSE_TITLES[ref];
      const page =
        ref === "BANK_MATCHED" ||
        ref === "CASH_COUNTED" ||
        ref === "RIEL_VALUED"
          ? "bankcash"
          : ref === "DEPRECIATION_DONE"
            ? "fassets"
            : "lclose";
      return {
        title: lt(
          language,
          "bkc_close",
          month,
          check === undefined ? ref : lt(language, check),
        ),
        amount: "",
        why: lt(language, "bkc_close_d", month),
        href: hashForPage(page),
        go: lt(language, `bkc_go_${page}`),
      };
    }
    case "LATE_ADVANCE":
      return {
        title: lt(language, "bkc_late"),
        amount,
        why: lt(
          language,
          "bkc_late_d",
          ref,
          detail(line, "description"),
          dayText(line.since),
          detail(line, "given_to") || "—",
          String(count(line, "days")),
          String(count(line, "rule_days")),
        ),
        href: hashForPage("exreqs", ref),
        go: lt(language, "bkc_go_one", ref),
      };
    case "BILL_DUE":
    case "BILL_LATE": {
      const days = count(line, "days");
      return {
        title:
          line.kind === "BILL_LATE"
            ? lt(language, "bkc_bill_late", String(days))
            : days === 0
              ? lt(language, "bkc_due_today")
              : lt(language, "bkc_due", String(days)),
        amount,
        why: lt(
          language,
          "bkc_bill_d",
          detail(line, "supplier") || "—",
          detail(line, "reference") || ref,
          dayText(line.since),
        ),
        href: hashForPage("bills"),
        go: lt(language, "bkc_go_bills"),
      };
    }
    case "UNUSUAL":
      return {
        title: lt(language, "bkc_unusual", accountOf(language, line)),
        amount,
        why:
          line.ai_reason ??
          lt(
            language,
            "bkc_unusual_d",
            ref,
            dayText(line.since),
            times(count(line, "times_hundredths")),
            money(count(line, "usual_cents")),
            lt(
              language,
              detail(line, "basis") === "SUPPLIER"
                ? "bkc_this_supplier"
                : "bkc_this_account",
            ),
          ),
        href: hashForPage("expenses"),
        go: lt(language, "bkc_go_expenses"),
      };
    case "BUDGET_OVER": {
      const budget = count(line, "budget_cents");
      return {
        title: lt(
          language,
          "bkc_budget",
          accountOf(language, line),
          monthLabel(language, detail(line, "month")),
        ),
        amount: lt(language, "bkc_budget_amt", amount, money(budget)),
        why: lt(
          language,
          "bkc_budget_d",
          money((line.amount_cents ?? 0) - budget),
        ),
        href: "#/statements?show=budget",
        go: lt(language, "bkc_go_budget"),
      };
    }
    case "OLD_INVOICES": {
      const units = textList(line, "units");
      return {
        title: lt(language, "bkc_old", String(count(line, "count"))),
        amount,
        why: lt(
          language,
          "bkc_old_d",
          (units.length > 0 ? units : textList(line, "invoices")).join(", "),
          String(count(line, "oldest_days")),
        ),
        href: "#/statements?show=customer-aging",
        go: lt(language, "bkc_go_aging"),
      };
    }
    default:
      return {
        title: line.kind,
        amount,
        why: ref,
        href: hashForPage("lclose"),
        go: lt(language, "bkc_go_lclose"),
      };
  }
}

function checkedTitle(language: Language, item: BooksChecked): string {
  const key = `bkc_k_${item.kind}`;
  const name = hasLedgerText(key) ? lt(language, key) : item.kind;
  return item.ref === null ? name : `${name} ${item.ref}`;
}

export function BooksCheckPage({
  language,
  propertyId,
  active,
  api = defaultBooksCheckApi,
}: BooksCheckPageProps) {
  const read = useCallback(() => api.read(propertyId), [api, propertyId]);
  const answer = useRead<BooksCheck>(active && propertyId !== "", read);
  const [done, setDone] = useState<string | null>(null);
  if (propertyId === "") {
    return (
      <div className="ui-notice warn" role="status">
        <Icon name="alert" />
        <p>{lt(language, "no_property")}</p>
      </div>
    );
  }
  const data = answer.data;
  const marked = (title: string) => {
    setDone(lt(language, "bkc_done", title));
    answer.reload();
  };
  return (
    <>
      <Done text={done} />
      <section aria-labelledby="bkc-title" className="ui-card">
        <PageHead>
          <div>
            <h2 id="bkc-title">{lt(language, "bkc_t")}</h2>
            <p>{lt(language, "bkc_head")}</p>
          </div>
        </PageHead>
        {data !== null && <Counts data={data} language={language} />}
      </section>
      {data === null ? (
        <Waiting
          failed={answer.failed}
          language={language}
          onRetry={answer.reload}
        />
      ) : (
        <>
          {GROUPS.map((group) => (
            <Group
              api={api}
              group={group}
              key={group}
              language={language}
              lines={data.lines.filter((line) => line.group === group)}
              onMarked={marked}
              onOpen={() => {
                setDone(null);
              }}
              propertyId={propertyId}
            />
          ))}
          <CheckedLately data={data} language={language} />
        </>
      )}
    </>
  );
}

function Counts({ language, data }: { language: Language; data: BooksCheck }) {
  const run = data.last_run;
  return (
    <>
      <div className="bkc-counts">
        {GROUPS.map((group) => (
          <Chip key={group} tone={TONES[group]}>
            {lt(
              language,
              `bkc_n_${group}`,
              String(data.lines.filter((line) => line.group === group).length),
            )}
          </Chip>
        ))}
      </div>
      <p className="ui-muted">
        {run === null
          ? lt(language, "bkc_night_none")
          : lt(language, "bkc_night", momentText(run.started_at))}
        {run?.status === "NO_AI" && run.why !== "NOTHING_NEW" && (
          <> {lt(language, "bkc_night_ai_off")}</>
        )}
      </p>
    </>
  );
}

function Group({
  language,
  propertyId,
  api,
  group,
  lines,
  onMarked,
  onOpen,
}: {
  language: Language;
  propertyId: string;
  api: BooksCheckApi;
  group: BooksGroup;
  lines: BooksLine[];
  onMarked: (title: string) => void;
  onOpen: () => void;
}) {
  const id = `bkc-g-${group.toLowerCase()}`;
  return (
    <section aria-labelledby={id} className="ui-card bkc-group">
      <div className="ui-head">
        <h2 id={id}>{lt(language, `bkc_g_${group}`)}</h2>
        <Chip tone={TONES[group]}>{String(lines.length)}</Chip>
      </div>
      {lines.length === 0 ? (
        <p className="ui-muted">{lt(language, "bkc_nothing")}</p>
      ) : (
        <ul className="bkc-lines">
          {lines.map((line) => (
            <LineItem
              api={api}
              key={line.key}
              language={language}
              line={line}
              onMarked={onMarked}
              onOpen={onOpen}
              propertyId={propertyId}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

/** An example note that fits the kind of line (owner 28/11/2026). */
function notePlaceholder(language: Language, kind: string): string {
  const key = `bkc_note_ph_${kind}`;
  return lt(language, hasLedgerText(key) ? key : "bkc_note_ph");
}

function LineItem({
  language,
  propertyId,
  api,
  line,
  onMarked,
  onOpen,
}: {
  language: Language;
  propertyId: string;
  api: BooksCheckApi;
  line: BooksLine;
  onMarked: (title: string) => void;
  onOpen: () => void;
}) {
  const shown = describe(language, line);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const request = useRef<string | null>(null);
  const { busy, failure, run } = useBusy(language);
  const field = `bkc-note-${line.key}`;
  const save = () => {
    const kept = note.trim();
    if (kept === "") {
      setError(lt(language, "bkc_e_note"));
      return;
    }
    setError(null);
    request.current ??= crypto.randomUUID();
    const requestId = request.current;
    run(
      () => api.mark(propertyId, line.key, kept, requestId),
      () => {
        onMarked(shown.title);
      },
    );
  };
  return (
    <li className={`bkc-line ${TONES[line.group]}`}>
      <div className="bkc-top">
        <b>
          {shown.title}
          {line.ai_reason !== null && (
            <span className="bkc-ai" title={lt(language, "bkc_ai_said")}>
              <Chip tone="info">{lt(language, "bkc_ai")}</Chip>
            </span>
          )}
        </b>
        {shown.amount !== "" && <span className="ui-num">{shown.amount}</span>}
      </div>
      <p className="bkc-why">{shown.why}</p>
      <div className="bkc-acts">
        <a className="ui-btn" href={shown.href}>
          {shown.go}
        </a>
        {line.group !== "FIX" && !open && (
          <button
            className="ui-btn"
            onClick={() => {
              onOpen();
              setOpen(true);
            }}
            type="button"
          >
            <Icon name="check" small />
            {lt(language, "bkc_ok_btn")}
          </button>
        )}
      </div>
      {open && (
        <div className="bkc-check">
          <label htmlFor={field}>{lt(language, "bkc_note")}</label>
          <input
            aria-describedby={error === null ? undefined : `${field}-e`}
            aria-invalid={error !== null}
            autoFocus
            id={field}
            maxLength={500}
            onChange={(event) => {
              setNote(event.target.value);
            }}
            placeholder={notePlaceholder(language, line.kind)}
            value={note}
          />
          <FieldError id={`${field}-e`} text={error} />
          <Failure text={failure} />
          <div className="bkc-acts">
            <button
              className="ui-btn primary"
              disabled={busy}
              onClick={save}
              type="button"
            >
              {lt(language, "bkc_save")}
            </button>
            <button
              className="ui-btn"
              disabled={busy}
              onClick={() => {
                setOpen(false);
                setNote("");
                setError(null);
              }}
              type="button"
            >
              {lt(language, "bkc_cancel")}
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

function CheckedLately({
  language,
  data,
}: {
  language: Language;
  data: BooksCheck;
}) {
  if (data.checked.length === 0) return null;
  return (
    <section aria-labelledby="bkc-checked" className="ui-card">
      <h2 id="bkc-checked">{lt(language, "bkc_checked_t")}</h2>
      <ul className="bkc-done">
        {data.checked.map((item) => (
          <li key={item.key}>
            {lt(
              language,
              "bkc_checked_row",
              checkedTitle(language, item),
              item.note,
              item.by_name ?? "—",
              momentText(item.at),
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
