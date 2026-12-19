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
import type { InvoicesData } from "../invoices/invoicesData";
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
import { pyt } from "./text";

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

function ReprintDialog({
  language,
  receipt,
  api,
  onClose,
  onSaved,
}: {
  language: Language;
  receipt: ReceiptView;
  api: Pick<PaymentsApi, "reprint">;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [reason, setReason] = useState<ReasonKey | "">("");
  const [more, setMore] = useState("");
  const [problems, setProblems] = useState<("reason" | "more")[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<"failed" | "unknown" | null>(null);
  const keys = useRef(new Map<string, string>());
  // After a press with no answer the reprint may be recorded, so the reason is locked and the
  // next press sends the same key (one record).
  const locked = failed === "unknown";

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
    const key = keys.current.get(words) ?? crypto.randomUUID();
    keys.current.set(words, key);
    setBusy(true);
    setFailed(null);
    void api
      .reprint(receipt.receiptId, words, key)
      .then(onSaved)
      .catch((error: unknown) => {
        setFailed(
          !(error instanceof InvoiceClientError) || error.outcomeUnknown
            ? "unknown"
            : "failed",
        );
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
          <p>
            {pyt(language, failed === "unknown" ? "rp_unknown" : "rp_failed")}
          </p>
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

// Owner decision of 17/11/2026 (full test round 1, finding 3): a Manager or the Owner reverses a
// payment from its Receipt. The window lists what the reversal undoes; one server command
// reverses the Allocations, the unused Customer Credit and the payment together, or nothing.
function ReverseDialog({
  language,
  receipt,
  api,
  onClose,
  onSaved,
}: {
  language: Language;
  receipt: ReceiptView;
  api: Required<Pick<PaymentsApi, "reversePayment">>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [reason, setReason] = useState<ReverseReason | "">("");
  const [more, setMore] = useState("");
  const [problems, setProblems] = useState<("reason" | "more")[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<"failed" | "unknown" | "blocked" | null>(
    null,
  );
  const keys = useRef(new Map<string, string>());
  // After a press with no answer the reversal may be recorded, so the reason is locked and the
  // next press sends the same key (reversed once).
  const locked = failed === "unknown";
  // A deposit or a refund paid from this money is undone on its own screen first; the server
  // refuses too.
  const blocked =
    failed === "blocked" ||
    receipt.lines.some(
      (line) => line.kind === "DEPOSIT" || line.kind === "REFUND",
    );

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
    const key = keys.current.get(words) ?? crypto.randomUUID();
    keys.current.set(words, key);
    setBusy(true);
    setFailed(null);
    void api
      .reversePayment(receipt.paymentId, words, key)
      .then(onSaved)
      .catch((error: unknown) => {
        setFailed(
          !(error instanceof InvoiceClientError) || error.outcomeUnknown
            ? "unknown"
            : error.code === "PAYMENT_REVERSAL_BLOCKED"
              ? "blocked"
              : "failed",
        );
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
      onClose={onClose}
      onSubmit={blocked ? undefined : save}
      submitLabel={pyt(language, "rc_reverse")}
      title={pyt(language, "dlg_rv_t", receipt.receiptNumber ?? "")}
    >
      <dl className="ui-kv">
        {receipt.lines.map((line, index) => (
          <Fragment
            key={`${line.kind}:${line.invoiceId ?? ""}:${String(index)}`}
          >
            <dt>
              {line.kind === "CREDIT"
                ? pyt(language, "dlg_rv_credit")
                : line.kind === "INVOICE" || line.kind === "LATE_PAYMENT_CHARGE"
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
      {blocked ? (
        <div className="ui-notice warn" role="alert">
          <Icon name="alert" />
          <p>{pyt(language, "rv_blocked")}</p>
        </div>
      ) : (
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
      {(failed === "unknown" || failed === "failed") && (
        <div className="ui-notice warn" role="alert">
          <Icon name="alert" />
          <p>
            {pyt(language, failed === "unknown" ? "rv_unknown" : "rv_failed")}
          </p>
        </div>
      )}
    </Dialog>
  );
}

export function ReceiptPage({
  language,
  propertyId,
  paymentId,
  api,
  data,
  namesFailed,
  onRetryNames,
  mayReprint,
  mayReverse = false,
  payerCard,
}: {
  language: Language;
  propertyId: string;
  paymentId: string;
  api: Pick<PaymentsApi, "receipt" | "reprint" | "reversePayment">;
  data: InvoicesData | null;
  /** The Customer names could not be read; the Receipt does not print without them. */
  namesFailed: boolean;
  onRetryNames: () => void;
  mayReprint: boolean;
  /** A Manager or the Owner: the rights to reverse a payment, its Allocations and its Credit. */
  mayReverse?: boolean;
  /** What the Customer card beside the Receipt reads; left out, the card is not shown. */
  payerCard?: PayerCardReads;
}) {
  const { buildingOfUnitNumber } = useBuildingChoice();
  const [receipt, setReceipt] = useState<ReceiptView | null>(null);
  const [problem, setProblem] = useState<"missing" | "failed" | null>(null);
  const [reprinting, setReprinting] = useState(false);
  const [reversing, setReversing] = useState(false);
  const [reversed, setReversed] = useState(false);
  // Each reprint is a new object, so a second reprint on the same day prints too.
  const [copy, setCopy] = useState<{ day: string } | null>(null);
  const sequence = useRef(0);

  const load = useCallback(() => {
    const operation = ++sequence.current;
    setProblem(null);
    api
      .receipt(propertyId, paymentId)
      .then((loaded) => {
        if (operation === sequence.current) setReceipt(loaded);
      })
      .catch((error: unknown) => {
        if (operation !== sequence.current) return;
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

  if (problem !== null)
    return (
      <>
        <PageHeader back={back} title={plainTitle} />
        <div className="ui-notice warn" role="status">
          <Icon name="alert" />
          <p>
            {pyt(language, problem === "missing" ? "rc_missing" : "failed")}
          </p>
          {problem === "failed" && (
            <button className="ui-btn" onClick={load} type="button">
              {pyt(language, "retry")}
            </button>
          )}
        </div>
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
  const ready = data !== null;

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
                disabled={!ready}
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
      {namesFailed && (
        <div className="ui-notice warn" role="status">
          <Icon name="alert" />
          <p>{pyt(language, "rc_names_failed")}</p>
          <button className="ui-btn" onClick={onRetryNames} type="button">
            {pyt(language, "retry")}
          </button>
        </div>
      )}
      {receipt.status === "REVERSED" && (
        <div className="ui-notice warn" role="status">
          <Icon name="alert" />
          <p>{pyt(language, "rc_reversed")}</p>
        </div>
      )}
      {reversed && receipt.status === "REVERSED" && (
        <div className="ui-notice ok" role="status">
          <Icon name="check" />
          <p>{pyt(language, "rv_saved")}</p>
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
              building={buildingOfUnitNumber(unit)}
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
                  {pyt(language, "rc_not_matched")}
                </p>
              ) : (
                <ul className="ui-apps">
                  {receipt.lines.map((line, index) => {
                    const invoiceLink =
                      line.invoiceId === null ? null : (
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
                language={language}
                propertyId={propertyId}
                reads={payerCard}
                today={todayInPhnomPenh()}
              />
            )}
            <section aria-labelledby="h-rr" className="ui-card">
              <h2 id="h-rr">{pyt(language, "rc_reprints")}</h2>
              {receipt.reprints.length === 0 ? (
                <p className="ui-muted ui-tight">
                  {pyt(language, "rc_noreprints")}
                </p>
              ) : (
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
          }}
          onSaved={() => {
            setReprinting(false);
            load();
            setCopy({ day: momentText(new Date().toISOString()).slice(0, 10) });
          }}
          receipt={receipt}
        />
      )}
      {reversing && api.reversePayment !== undefined && (
        <ReverseDialog
          api={{ reversePayment: api.reversePayment.bind(api) }}
          language={language}
          onClose={() => {
            setReversing(false);
          }}
          onSaved={() => {
            setReversing(false);
            setReversed(true);
            load();
          }}
          receipt={receipt}
        />
      )}
    </>
  );
}
