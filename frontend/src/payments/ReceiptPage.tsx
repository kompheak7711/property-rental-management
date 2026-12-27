// V1-058 R5c-3: the Receipt page (mock-up "Receipt"): the printed Receipt at the size of its
// column, what the money paid with links to the Invoices, the reprints, Print Receipt, and
// Reprint, which records why a copy was made before it prints a copy marked REPRINT (one Receipt
// per payment; it never changes).
//
// UI v81 round 9 (owner 12/11/2026): under an Invoice the card lists the parts the Payments list
// names ("Rent" and "Services" under a Rent Invoice), so the list and this page say the same
// words. The printed Receipt does not change.
//
// UI v81 module batch 2 (Payments, owner 12/11/2026): the page is on the shared layouts
// (PageHeader with the Back link on top, DetailLayout about 60 / 40) and has the design's Customer
// card between "Paid for" and "Reprints". The date under an Invoice says it is the Due Date.
// Layout and display only.

import { useBuildingChoice } from "../shell/buildingChoice";
import {
  type FormEvent,
  Fragment,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import { InvoiceClientError } from "../invoiceClient";
import { type InvoicesData, listFailed } from "../invoices/invoicesData";
import { SheetFrame } from "../shell/SheetFrame";
import { BackLink } from "../shell/backNav";
import {
  dayText,
  momentText,
  todayInPhnomPenh,
  usdFromCents,
} from "../shell/format";
import { Icon } from "../shell/icons";
import { DetailLayout, PageHeader } from "../shell/layouts";
import { hashForPage } from "../shell/navigation";
import { Dialog } from "../shell/ui";
import type { Language } from "../signInText";
import { PayerCard, type PayerCardReads } from "./PayerCard";
import type { PaymentsApi, ReceiptView } from "./paymentsClient";
import { PaymentChip } from "./PaymentsList";
import { ReceiptDocument } from "./ReceiptDocument";
import { pyt, type PaymentsTextKey } from "./text";

/** Prints only the Receipt sheet (shell/paperSheet.css) on A5 paper, then the page is as before.
 * The A5 page size is added only while printing, because the sheet prints out of the page flow
 * and a named page would never apply to it. */
function printSheet() {
  document.body.classList.add("ui-printing");
  const size = document.createElement("style");
  size.textContent = "@media print { @page { size: A5; margin: 0; } }";
  document.head.appendChild(size);
  const done = () => {
    document.body.classList.remove("ui-printing");
    size.remove();
  };
  window.addEventListener("afterprint", done, { once: true });
  window.print();
}

type InvoiceKind =
  | "RENT"
  | "UTILITIES"
  | "SERVICE_CHARGES"
  | "MISCELLANEOUS_CHARGES"
  | "DAMAGE_CHARGES"
  | "SHORT_STAY"
  | "SHORT_STAY_DAMAGE"
  | "PRODUCTS"
  | "LATE_PAYMENT";

const LINE_NAMES = {
  LATE_PAYMENT_CHARGE: "pfl_row",
  DEPOSIT: "c_DEPOSIT",
  CREDIT: "c_CREDIT",
  REFUND: "rc_refunded",
} as const;

const REASONS = ["reason_lost", "reason_copy", "reason_other"] as const;
type ReasonKey = (typeof REASONS)[number];

/** A press with no clear answer. The page keeps it after Cancel, until a press succeeds, so every
 * later press sends the same key and reason (DL-417). */
interface Unclear<Reason> {
  reason: Reason;
  more: string;
  key: string;
}

/** What the answer to a press says. After an unclear press a refusal proves nothing about that
 * press, and a press that is never sent changes nothing (DL-397). */
function outcomeOf(
  error: unknown,
  afterUnclear: boolean,
): "failed" | "unknown" | "not_known" {
  if (!(error instanceof InvoiceClientError) || error.outcomeUnknown)
    return "unknown";
  if (!afterUnclear) return "failed";
  return error.status === null ? "unknown" : "not_known";
}

function ReprintDialog({
  language,
  receipt,
  api,
  unclear,
  onUnclear,
  onClose,
  onSaved,
}: {
  language: Language;
  receipt: ReceiptView;
  api: Pick<PaymentsApi, "reprint">;
  unclear: Unclear<ReasonKey> | null;
  onUnclear: (press: Unclear<ReasonKey>) => void;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [reason, setReason] = useState<ReasonKey | "">(unclear?.reason ?? "");
  const [more, setMore] = useState(unclear?.more ?? "");
  const [problems, setProblems] = useState<("reason" | "more")[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<ReturnType<typeof outcomeOf> | null>(
    unclear === null ? null : "unknown",
  );
  const keys = useRef(new Map<string, string>());
  // After a press with no answer the reprint may be recorded, so the reason is locked and the
  // next press sends the same key (one record).
  const locked = unclear !== null;

  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || receipt.receiptId === null) return;
    const found: ("reason" | "more")[] = [];
    if (reason === "") found.push("reason");
    if (reason === "reason_other" && more.trim() === "") found.push("more");
    setProblems(found);
    if (reason === "" || found.length > 0) return;
    // The record keeps the English words, like every other reason in History.
    const words =
      pyt("en", reason) + (more.trim() === "" ? "" : `: ${more.trim()}`);
    // The same reason keeps its key, so pressing Reprint again after no answer records once.
    const key = unclear?.key ?? keys.current.get(words) ?? crypto.randomUUID();
    keys.current.set(words, key);
    setBusy(true);
    setFailed(null);
    void api
      .reprint(receipt.receiptId, words, key)
      .then(onSaved)
      .catch((error: unknown) => {
        const outcome = outcomeOf(error, unclear !== null);
        if (outcome === "unknown") onUnclear({ reason, more, key });
        setFailed(outcome);
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <Dialog
      busy={busy}
      closeLabel={pyt(language, "cancel")}
      onClose={onClose}
      onSubmit={save}
      submitLabel={pyt(language, "rc_reprint")}
      submitOff={failed === "not_known"}
      title={pyt(language, "dlg_rp_t", receipt.receiptNumber ?? "")}
    >
      <p>{pyt(language, "dlg_rp_c", receipt.receiptNumber ?? "")}</p>
      <div className="ui-field">
        <label htmlFor="rp-reason">
          {pyt(language, "reason")}
          <span className="req">{pyt(language, "required")}</span>
        </label>
        <select
          aria-describedby={
            problems.includes("reason") ? "rp-reason-err" : undefined
          }
          aria-invalid={problems.includes("reason")}
          disabled={locked}
          id="rp-reason"
          onChange={(event) => {
            setReason(event.currentTarget.value as ReasonKey | "");
          }}
          value={reason}
        >
          <option value="">{pyt(language, "reason_pick")}</option>
          {REASONS.map((key) => (
            <option key={key} value={key}>
              {pyt(language, key)}
            </option>
          ))}
        </select>
        {problems.includes("reason") && (
          <p className="ui-error" id="rp-reason-err">
            <Icon name="alert" small />
            <span>{pyt(language, "err_reason")}</span>
          </p>
        )}
      </div>
      <div className="ui-field">
        <label htmlFor="rp-more">
          {pyt(language, "reason_more")}
          <span className="req">
            {pyt(language, reason === "reason_other" ? "required" : "optional")}
          </span>
        </label>
        <textarea
          aria-describedby={
            problems.includes("more") ? "rp-more-err" : undefined
          }
          aria-invalid={problems.includes("more")}
          disabled={locked}
          id="rp-more"
          maxLength={900}
          onChange={(event) => {
            setMore(event.currentTarget.value);
          }}
          rows={2}
          value={more}
        />
        {problems.includes("more") && (
          <p className="ui-error" id="rp-more-err">
            <Icon name="alert" small />
            <span>{pyt(language, "err_reason_more")}</span>
          </p>
        )}
      </div>
      {failed !== null && (
        <div className="ui-notice warn" role="alert">
          <Icon name="alert" />
          <p>{pyt(language, `rp_${failed}`)}</p>
        </div>
      )}
    </Dialog>
  );
}

const REVERSE_REASONS = [
  "rv_wrong_method",
  "rv_wrong_customer",
  "rv_wrong_amount",
  "rv_not_arrived",
  "reason_other",
] as const;
type ReverseReason = (typeof REVERSE_REASONS)[number];

/** The refusals of a first press that have words of their own; pressing again does not help. */
type ReverseRefusal =
  | "blocked"
  | "changed"
  | "closed"
  | "moved"
  | "stays"
  | "not_found";
const REVERSE_REFUSALS = new Map<string | null, ReverseRefusal>([
  ["PAYMENT_REVERSAL_BLOCKED", "blocked"],
  ["CONFLICT", "changed"],
  ["FINAL_SETTLEMENT_CLOSED", "closed"],
  ["ALLOCATION_MOVED", "moved"],
  ["PAYMENT_REVERSAL_CREDIT_STAYS", "stays"],
  ["NOT_FOUND", "not_found"],
]);

/** The message after a reversal. Only the amount of the payment is certain, so it names no amount
 * of a line. `receipt`: as the page showed it before the press. */
function reversedWords(language: Language, receipt: ReceiptView): string {
  const paid = receipt.lines.some(
    ({ kind }) => kind === "INVOICE" || kind === "LATE_PAYMENT_CHARGE",
  );
  const credit = receipt.lines.some(({ kind }) => kind === "CREDIT");
  return [
    pyt(language, "rv_saved", usdFromCents(receipt.usdCents)),
    paid && pyt(language, "rv_saved_owed"),
    credit && pyt(language, "rv_saved_credit"),
  ]
    .filter(Boolean)
    .join(" ");
}

// Owner decision of 17/11/2026 (full test round 1, finding 3): a Manager or the Owner reverses a
// payment from its Receipt. The window lists what the reversal undoes; one server command
// reverses the Allocations, the unused Customer Credit and the payment together, or nothing.
function ReverseDialog({
  language,
  receipt,
  api,
  unclear,
  onUnclear,
  onClose,
  onSaved,
}: {
  language: Language;
  receipt: ReceiptView;
  api: Required<Pick<PaymentsApi, "reversePayment">>;
  unclear: Unclear<ReverseReason> | null;
  onUnclear: (press: Unclear<ReverseReason>) => void;
  /** `changed`: the press was refused because the payment is no longer as the Receipt shows it. */
  onClose: (changed: boolean) => void;
  onSaved: () => void;
}) {
  const [reason, setReason] = useState<ReverseReason | "">(
    unclear?.reason ?? "",
  );
  const [more, setMore] = useState(unclear?.more ?? "");
  const [problems, setProblems] = useState<("reason" | "more")[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<
    ReturnType<typeof outcomeOf> | ReverseRefusal | null
  >(unclear === null ? null : "unknown");
  const keys = useRef(new Map<string, string>());
  // After a press with no answer the reversal may be recorded, so the reason is locked and the
  // next press sends the same key (reversed once).
  const locked = unclear !== null;
  // A deposit or a refund paid from this money is undone on its own screen first; the server
  // refuses too. After an unclear press that would hide that the reversal may be recorded.
  const blocked =
    !locked &&
    (failed === "blocked" ||
      receipt.lines.some(
        (line) => line.kind === "DEPOSIT" || line.kind === "REFUND",
      ));
  // Refused for good: the window shows only why, because nothing will be undone.
  const refused =
    failed === "changed" ||
    failed === "closed" ||
    failed === "moved" ||
    failed === "stays" ||
    failed === "not_found";

  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || blocked) return;
    const found: ("reason" | "more")[] = [];
    if (reason === "") found.push("reason");
    if (reason === "reason_other" && more.trim() === "") found.push("more");
    setProblems(found);
    if (reason === "" || found.length > 0) return;
    // The record keeps the English words, like every other reason in History.
    const words =
      pyt("en", reason) + (more.trim() === "" ? "" : `: ${more.trim()}`);
    const key = unclear?.key ?? keys.current.get(words) ?? crypto.randomUUID();
    keys.current.set(words, key);
    setBusy(true);
    setFailed(null);
    void api
      .reversePayment(receipt.paymentId, words, key)
      .then(onSaved)
      .catch((error: unknown) => {
        const outcome = outcomeOf(error, unclear !== null);
        if (outcome === "unknown") onUnclear({ reason, more, key });
        const code =
          outcome === "failed" && error instanceof InvoiceClientError
            ? error.code
            : null;
        setFailed(REVERSE_REFUSALS.get(code) ?? outcome);
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <Dialog
      busy={busy}
      closeLabel={pyt(language, "cancel")}
      danger
      onClose={() => {
        onClose(failed === "changed");
      }}
      onSubmit={blocked ? undefined : save}
      submitLabel={pyt(language, "rc_reverse")}
      submitOff={failed === "not_known" || refused}
      title={pyt(language, "dlg_rv_t", receipt.receiptNumber ?? "")}
    >
      {!refused && (
        <dl className="ui-kv">
          {receipt.lines.map((line, index) => (
            <Fragment
              key={`${line.kind}:${line.invoiceId ?? ""}:${String(index)}`}
            >
              <dt>
                {line.kind === "CREDIT"
                  ? pyt(language, "dlg_rv_credit")
                  : line.kind === "INVOICE" ||
                      line.kind === "LATE_PAYMENT_CHARGE"
                    ? pyt(language, "dlg_rv_owed", line.invoiceNumber ?? "—")
                    : pyt(language, LINE_NAMES[line.kind])}
              </dt>
              <dd className="ui-num">{usdFromCents(line.amount)}</dd>
            </Fragment>
          ))}
          <dt>{pyt(language, "dlg_rv_total")}</dt>
          <dd className="ui-num">
            <strong>{usdFromCents(receipt.usdCents)}</strong>
          </dd>
        </dl>
      )}
      {blocked ? (
        <div className="ui-notice warn" role="alert">
          <Icon name="alert" />
          <p>{pyt(language, "rv_blocked")}</p>
        </div>
      ) : refused ? null : (
        <>
          <div className="ui-field">
            <label htmlFor="rv-reason">
              {pyt(language, "reason")}
              <span className="req">{pyt(language, "required")}</span>
            </label>
            <select
              aria-describedby={
                problems.includes("reason") ? "rv-reason-err" : undefined
              }
              aria-invalid={problems.includes("reason")}
              disabled={locked}
              id="rv-reason"
              onChange={(event) => {
                setReason(event.currentTarget.value as ReverseReason | "");
              }}
              value={reason}
            >
              <option value="">{pyt(language, "reason_pick")}</option>
              {REVERSE_REASONS.map((key) => (
                <option key={key} value={key}>
                  {pyt(language, key)}
                </option>
              ))}
            </select>
            {problems.includes("reason") && (
              <p className="ui-error" id="rv-reason-err">
                <Icon name="alert" small />
                <span>{pyt(language, "err_reason")}</span>
              </p>
            )}
          </div>
          <div className="ui-field">
            <label htmlFor="rv-more">
              {pyt(language, "reason_more")}
              <span className="req">
                {pyt(
                  language,
                  reason === "reason_other" ? "required" : "optional",
                )}
              </span>
            </label>
            <textarea
              aria-describedby={
                problems.includes("more") ? "rv-more-err" : undefined
              }
              aria-invalid={problems.includes("more")}
              disabled={locked}
              id="rv-more"
              maxLength={900}
              onChange={(event) => {
                setMore(event.currentTarget.value);
              }}
              rows={2}
              value={more}
            />
            {problems.includes("more") && (
              <p className="ui-error" id="rv-more-err">
                <Icon name="alert" small />
                <span>{pyt(language, "err_reason_more")}</span>
              </p>
            )}
          </div>
          <p className="ui-muted">{pyt(language, "dlg_rv_after")}</p>
        </>
      )}
      {failed !== null && failed !== "blocked" && (
        <div className="ui-notice warn" role="alert">
          <Icon name="alert" />
          <p>{pyt(language, `rv_${failed}`)}</p>
        </div>
      )}
    </Dialog>
  );
}

/** A read that failed; Retry only reads again. */
function ReadNotice({
  language,
  text,
  onRetry,
}: {
  language: Language;
  text: PaymentsTextKey;
  onRetry?: () => void;
}) {
  return (
    <div className="ui-notice warn" role="status">
      <Icon name="alert" />
      <p>{pyt(language, text)}</p>
      {onRetry !== undefined && (
        <button className="ui-btn" onClick={onRetry} type="button">
          {pyt(language, "retry")}
        </button>
      )}
    </div>
  );
}

/**
 * What the page says when the name or the Unit is not there; null when it says nothing (UX-45,
 * UI-014, UI-016). Only "loading" and "rc_names_failed" stop the print. A new read of lists that
 * were all read before changes nothing while it runs: a guest has no Unit. The rights come from
 * the app, not from `data`: without both of them no read could bring the name or the Unit, so a
 * first read that runs or failed does not stop the print either.
 */
function missingWords(
  data: InvoicesData | null,
  name: string | null,
  unit: string,
  failed: boolean,
  reading: boolean,
  noLeases: boolean,
  noCustomers: boolean,
):
  | "loading"
  | "rc_names_failed"
  | "rc_unit_failed"
  | "rc_no_customers"
  | "rc_no_leases"
  | "rc_no_both"
  | null {
  if (name !== null && unit !== "") return null;
  // The name is in both lists, the Unit only in the Lease list.
  const readMayBringIt = name === null ? !(noLeases && noCustomers) : !noLeases;
  if (readMayBringIt) {
    if (failed) return name === null ? "rc_names_failed" : "rc_unit_failed";
    if (
      data === null ||
      listFailed(data) ||
      (reading && name === null && !noCustomers)
    )
      return "loading";
  }
  if (name === null && noCustomers)
    return noLeases ? "rc_no_both" : "rc_no_customers";
  return noLeases ? "rc_no_leases" : null;
}

/** A step that the Receipt on the page may be older than. */
interface Unread {
  /** These two are saved. */
  reversal: boolean;
  reprint: boolean;
  /** This one may be saved: its window was closed after a press with no clear answer (DL-417).
   * "changed": nothing was saved, but Reverse payment was refused because the payment changed. */
  unclear: "reversal" | "reprint" | "changed" | null;
  /** A read after the step failed; it stays true while Retry runs. */
  failed: boolean;
}
const ALL_READ: Unread = {
  reversal: false,
  reprint: false,
  unclear: null,
  failed: false,
};

export function ReceiptPage({
  language,
  propertyId,
  paymentId,
  api,
  data,
  namesFailed,
  namesReading = false,
  onRetryNames,
  mayInvoices = true,
  mayLeaseList = true,
  mayCustomerList = true,
  mayReprint,
  mayReverse = false,
  payerCard,
}: {
  language: Language;
  propertyId: string;
  paymentId: string;
  api: Pick<PaymentsApi, "receipt" | "reprint" | "reversePayment">;
  data: InvoicesData | null;
  /** The last read of the lists failed; `data` may be from before it. */
  namesFailed: boolean;
  /** The lists are being read now. */
  namesReading?: boolean;
  /** Reads the lists again: for Retry, and after a reversal, which changes who owes money. */
  onRetryNames: () => void;
  /** Without the right to Invoices an Invoice number is plain text, not a link. */
  mayInvoices?: boolean;
  /** The rights to the two lists that name the Customers; true while the app does not know them. */
  mayLeaseList?: boolean;
  mayCustomerList?: boolean;
  mayReprint: boolean;
  /** A Manager or the Owner: the rights to reverse a payment, its Allocations and its Credit. */
  mayReverse?: boolean;
  /** What the Customer card beside the Receipt reads; left out, the card is not shown. */
  payerCard?: PayerCardReads;
}) {
  const building = useBuildingChoice();
  const [receipt, setReceipt] = useState<ReceiptView | null>(null);
  const [problem, setProblem] = useState<"missing" | "failed" | null>(null);
  const [reprinting, setReprinting] = useState(false);
  const [reversing, setReversing] = useState(false);
  // The Receipt as it was before the reversal saved here; the message says what that undid.
  const [reversed, setReversed] = useState<ReceiptView | null>(null);
  const [unread, setUnread] = useState(ALL_READ);
  // The Customer card is a new one at each read of the Receipt, so it never shows an old amount.
  const [cardKey, setCardKey] = useState(0);
  const [unclearReprint, setUnclearReprint] =
    useState<Unclear<ReasonKey> | null>(null);
  const [unclearReverse, setUnclearReverse] =
    useState<Unclear<ReverseReason> | null>(null);
  // What the page says about its read; it keeps the focus while the buttons are off (UX-42).
  const message = useRef<HTMLDivElement>(null);
  // Each reprint is a new object, so a second reprint on the same day prints too.
  const [copy, setCopy] = useState<{ day: string } | null>(null);
  const sequence = useRef(0);

  const load = useCallback(() => {
    const operation = ++sequence.current;
    setProblem(null);
    setCardKey(operation);
    api
      .receipt(propertyId, paymentId)
      .then((loaded) => {
        if (operation !== sequence.current) return;
        setReceipt(loaded);
        setUnread(ALL_READ);
      })
      .catch((error: unknown) => {
        if (operation !== sequence.current) return;
        setUnread((current) => ({ ...current, failed: true }));
        // A Payment id that is not one (422) is missing too; trying again never helps.
        setProblem(
          error instanceof InvoiceClientError &&
            (error.status === 404 || error.status === 422)
            ? "missing"
            : "failed",
        );
      });
  }, [api, paymentId, propertyId]);

  useEffect(load, [load]);

  // A reprint prints after the page shows the copy marked REPRINT.
  useEffect(() => {
    if (copy !== null) printSheet();
  }, [copy]);

  const back = <BackLink language={language} parent="payments" />;
  // "Receipt" alone, while the number is not read yet or cannot be.
  const plainTitle = pyt(language, "rc_title", "").trim();

  const readAgain = () => {
    message.current?.focus({ preventScroll: true });
    load();
  };
  /** Cancel after a press with no clear answer, or after a first conflict in Reverse payment: the
   * Receipt may be old, so it is read again, and "Reprint recorded. Print the copy now." of an
   * earlier reprint goes. */
  const closeUnclear = (step: NonNullable<Unread["unclear"]>) => {
    setCopy(null);
    setUnread((current) => ({ ...current, unclear: step }));
    readAgain();
    if (step !== "reprint") onRetryNames();
  };
  /** Retry of the Receipt's own read. After a reversal the lists are read again too, because
   * their read may have failed at the same moment; a reprint changes nothing in them. */
  const retry = () => {
    readAgain();
    if (
      unread.reversal ||
      (unread.unclear !== null && unread.unclear !== "reprint")
    )
      onRetryNames();
  };

  // The step is or may be saved, so a failed read never takes the Receipt away (UI-017).
  const stepSent = unread.reversal || unread.reprint || unread.unclear !== null;
  if (problem !== null && !stepSent)
    return (
      <>
        <PageHeader back={back} title={plainTitle} />
        <ReadNotice
          language={language}
          onRetry={problem === "failed" ? load : undefined}
          text={problem === "missing" ? "rc_missing" : "failed"}
        />
      </>
    );
  if (receipt === null)
    return (
      <>
        <PageHeader back={back} title={plainTitle} />
        <p className="ui-muted" role="status">
          {pyt(language, "loading")}
        </p>
      </>
    );

  const name = data?.names.get(receipt.customerId) ?? null;
  const unit = data?.customerUnits.get(receipt.customerId) ?? "";
  // Once a Receipt was reprinted, every print is marked REPRINT with the day of the last one
  // (mock-up receiptDoc), so Print Receipt never makes an unmarked second original.
  const lastReprint = receipt.reprints[receipt.reprints.length - 1];
  const reprintDay =
    copy?.day ??
    (lastReprint === undefined
      ? null
      : momentText(lastReprint.at).slice(0, 10));
  const missingName = missingWords(
    data,
    name,
    unit,
    namesFailed,
    namesReading,
    !mayLeaseList,
    !mayCustomerList,
  );
  // Then the building of the Unit (T110): it is waited for, but a failed read does not stop the
  // print. A guest has no Unit.
  const paperRead = building.papersRead(unit);
  const missing =
    missingName !== null || unit === "" || paperRead === "read"
      ? missingName
      : paperRead === "loading"
        ? "loading"
        : "rc_building_failed";
  // After a reversal, a step that may be recorded or a payment that changed, the paper waits for
  // the server's own Receipt.
  const ready =
    missing !== "loading" &&
    missing !== "rc_names_failed" &&
    !unread.reversal &&
    unread.unclear === null;
  const reading = unread.unclear !== null && missing !== "loading";
  const area = problem !== null || reading ? "ui-stack" : "ui-live";

  return (
    <>
      <PageHeader
        actions={
          <>
            {/* UI standard UX-12 and UX-10 (DL-388): the red button is the leftmost of
                the head, and the filled Print Receipt, the main action, is the rightmost. */}
            {mayReverse &&
              api.reversePayment !== undefined &&
              receipt.status === "RECEIVED" && (
                <button
                  className="ui-btn danger"
                  disabled={unread.unclear !== null}
                  onClick={() => {
                    setReversing(true);
                  }}
                  type="button"
                >
                  <Icon name="alert" />
                  {pyt(language, "rc_reverse")}
                </button>
              )}
            {mayReprint && receipt.receiptId !== null && (
              <button
                className="ui-btn"
                // Off while the page cannot show the reprint just recorded, so it is not
                // recorded twice.
                disabled={!ready || unread.failed}
                onClick={() => {
                  setReprinting(true);
                }}
                type="button"
              >
                <Icon name="invoice" />
                {pyt(language, "rc_reprint")}
              </button>
            )}
            <button
              className="ui-btn primary"
              disabled={!ready}
              onClick={printSheet}
              type="button"
            >
              <Icon name="print" />
              {pyt(language, "rc_print")}
            </button>
          </>
        }
        back={back}
        badge={
          <PaymentChip
            language={language}
            row={{
              status: receipt.status,
              left: receipt.left,
              usdCents: receipt.usdCents,
            }}
          />
        }
        numeric
        summary={[name ?? "—", unit, usdFromCents(receipt.usdCents)]
          .filter(Boolean)
          .join(" · ")}
        title={pyt(language, "rc_title", receipt.receiptNumber ?? "—")}
      />
      {/* "ui-live" takes no room while empty; with words in it, it would be a grey box. */}
      <div className={area} ref={message} tabIndex={-1}>
        {problem !== null ? (
          <ReadNotice
            language={language}
            onRetry={retry}
            text={
              unread.unclear === "reversal"
                ? "rv_unclear_failed"
                : unread.unclear === "reprint"
                  ? "rp_unclear_failed"
                  : unread.unclear === "changed"
                    ? "rv_changed_failed"
                    : unread.reversal
                      ? "rv_not_read"
                      : "rp_not_read"
            }
          />
        ) : (
          reading && (
            <p className="ui-muted" role="status">
              {pyt(language, "loading")}
            </p>
          )
        )}
      </div>
      {missing === "loading" ? (
        <p className="ui-muted" role="status">
          {pyt(language, "loading")}
        </p>
      ) : missing === "rc_names_failed" || missing === "rc_unit_failed" ? (
        <ReadNotice language={language} onRetry={onRetryNames} text={missing} />
      ) : missing === "rc_building_failed" ? (
        <ReadNotice
          language={language}
          onRetry={() => {
            message.current?.focus({ preventScroll: true });
            building.readAgain();
          }}
          text={missing}
        />
      ) : (
        missing !== null && (
          <div className="ui-notice" role="note">
            <Icon name="info" />
            <p>{pyt(language, missing)}</p>
          </div>
        )
      )}
      {receipt.status === "REVERSED" && (
        <div className="ui-notice warn" role="status">
          <Icon name="alert" />
          <p>{pyt(language, "rc_reversed")}</p>
        </div>
      )}
      {reversed !== null && receipt.status === "REVERSED" && (
        <div className="ui-notice ok" role="status">
          <Icon name="check" />
          <p>{reversedWords(language, reversed)}</p>
        </div>
      )}
      {copy !== null && (
        <div className="ui-notice ok" role="status">
          <Icon name="check" />
          <p>{pyt(language, "rp_saved")}</p>
        </div>
      )}
      <DetailLayout
        main={
          <SheetFrame>
            <ReceiptDocument
              name={name}
              building={building.buildingOfUnitNumber(unit)}
              receipt={receipt}
              reprint={reprintDay}
              unit={unit}
            />
          </SheetFrame>
        }
        side={
          <>
            <section aria-labelledby="h-mt" className="ui-card">
              <h2 id="h-mt">{pyt(language, "rc_matched_to")}</h2>
              {receipt.lines.length === 0 ? (
                <p className="ui-muted ui-tight">
                  {pyt(
                    language,
                    receipt.status === "REVERSED"
                      ? "rc_pays_nothing"
                      : "rc_not_matched",
                  )}
                </p>
              ) : (
                <ul className="ui-apps">
                  {receipt.lines.map((line, index) => {
                    const invoiceLink =
                      line.invoiceId === null ? null : !mayInvoices ? (
                        <span className="ui-num">{line.invoiceNumber}</span>
                      ) : (
                        <a
                          className="ui-num"
                          href={hashForPage(
                            "invoices",
                            `inv:${line.invoiceId}`,
                          )}
                        >
                          {line.invoiceNumber}
                        </a>
                      );
                    return (
                      <li key={index}>
                        <span>
                          {line.kind === "INVOICE" ? (
                            <>
                              {invoiceLink}
                              {line.category !== null &&
                                ` · ${pyt(language, line.category as InvoiceKind)}`}
                            </>
                          ) : (
                            pyt(language, LINE_NAMES[line.kind])
                          )}
                          {line.kind === "LATE_PAYMENT_CHARGE" ? (
                            <small>
                              {pyt(language, "rc_on")} {invoiceLink}
                            </small>
                          ) : (
                            line.dueDate !== null && (
                              <small className="ui-num">
                                {pyt(language, "due_on")}{" "}
                                {dayText(line.dueDate)}
                              </small>
                            )
                          )}
                        </span>
                        <b className="ui-num">{usdFromCents(line.amount)}</b>
                        {line.parts !== undefined && line.parts.length > 0 && (
                          <ul className="ui-app-parts">
                            {line.parts.map((part) => (
                              <li key={part.kind}>
                                <span>{pyt(language, `c_${part.kind}`)}</span>
                                <span className="ui-num">
                                  {usdFromCents(part.amount)}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              {receipt.left > 0 && (
                <p className="ui-small ui-warnv ui-tight">
                  {pyt(language, "pf_left", usdFromCents(receipt.left))}
                </p>
              )}
            </section>
            {payerCard !== undefined && (
              <PayerCard
                customerId={receipt.customerId}
                data={data}
                headingId="h-rc-cust"
                key={cardKey}
                language={language}
                propertyId={propertyId}
                reads={payerCard}
                today={todayInPhnomPenh()}
              />
            )}
            <section aria-labelledby="h-rr" className="ui-card">
              <h2 id="h-rr">{pyt(language, "rc_reprints")}</h2>
              {(unread.reprint ||
                unread.unclear === "reprint" ||
                receipt.reprints.length === 0) && (
                <p className="ui-muted ui-tight">
                  {pyt(
                    language,
                    unread.unclear === "reprint"
                      ? "rp_unclear_list"
                      : unread.reprint
                        ? "rp_newest"
                        : "rc_noreprints",
                  )}
                </p>
              )}
              {receipt.reprints.length > 0 && (
                <ul className="ui-apps">
                  {receipt.reprints.map((reprint, index) => (
                    <li key={index}>
                      <span>
                        {pyt(
                          language,
                          "rp_row",
                          momentText(reprint.at),
                          reprint.by,
                          reprint.reason,
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <div className="ui-notice info">
              <Icon name="info" />
              <p>{pyt(language, "rc_one")}</p>
            </div>
          </>
        }
      />
      {reprinting && (
        <ReprintDialog
          api={api}
          language={language}
          onClose={() => {
            setReprinting(false);
            if (unclearReprint !== null) closeUnclear("reprint");
          }}
          onSaved={() => {
            setReprinting(false);
            setUnclearReprint(null);
            setUnread((current) => ({ ...current, reprint: true }));
            load();
            setCopy({ day: momentText(new Date().toISOString()).slice(0, 10) });
          }}
          onUnclear={setUnclearReprint}
          receipt={receipt}
          unclear={unclearReprint}
        />
      )}
      {reversing && api.reversePayment !== undefined && (
        <ReverseDialog
          api={{ reversePayment: api.reversePayment.bind(api) }}
          language={language}
          onClose={(changed) => {
            setReversing(false);
            if (unclearReverse !== null) closeUnclear("reversal");
            else if (changed) closeUnclear("changed");
          }}
          onSaved={() => {
            setReversing(false);
            setUnclearReverse(null);
            setReversed(receipt);
            // "Reprint recorded. Print the copy now." of an earlier reprint goes.
            setCopy(null);
            // The server reverses everything or nothing, and a reversed payment has no lines.
            setReceipt(
              (current) =>
                current && {
                  ...current,
                  status: "REVERSED",
                  left: 0,
                  lines: [],
                },
            );
            setUnread((current) => ({ ...current, reversal: true }));
            load();
            onRetryNames();
          }}
          onUnclear={setUnclearReverse}
          receipt={receipt}
          unclear={unclearReverse}
        />
      )}
    </>
  );
}
