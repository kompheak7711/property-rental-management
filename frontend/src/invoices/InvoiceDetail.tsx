// V1-058 R5: one Invoice (DESIGN.md "Invoice page"): the head with its number, status and
// Print Invoice, the overdue, void or draft notice, the printed Invoice, the Invoice status card
// with the bar from the issue date to the Due Date, the Customer, and the History; Issue for a
// Draft, Adjust and Void for an issued one, and Receive payment while something is owed (R5c);
// under the status card the late-payment card when the app added a charge (R5d). Edit items opens
// a Draft made with Create Invoice again (DL-103). D6 (DL-239): Delete Draft takes a Draft made by
// a person out of the list; one that another record uses is made Void instead.

import { useCallback, useEffect, useRef, useState } from "react";
import { BackLink } from "../shell/backNav";

import {
  InvoiceClientError,
  type InvoiceApi,
  type InvoiceResource,
  type JsonValue,
} from "../invoiceClient";
import type { LateChargeCard, PaymentsApi } from "../payments/paymentsClient";
import { dayText, momentText, usdFromCents } from "../shell/format";
import { Icon } from "../shell/icons";
import { RowMenu } from "../shell/ui";
import { hashForPage } from "../shell/navigation";
import { openPageInAddress } from "../shell/useHashPage";
import type { Language } from "../signInText";
import {
  AdjustDialog,
  DeleteDraftDialog,
  type KeptPress,
  VoidDialog,
} from "./ChangeDialogs";
import { editableItems } from "./CreateInvoice";
import { SheetFrame } from "../shell/SheetFrame";
import {
  type InvoiceDocumentApi,
  invoiceDocumentApi as defaultInvoiceDocumentApi,
} from "./invoiceDocumentClient";
import { InvoiceChip } from "./InvoicesList";
import { IssueDialog } from "./IssueDialog";
import {
  type KeptLatePress,
  LateChargeSection,
  lateHistory,
  ReduceDialog,
} from "./LateChargeCard";
import {
  type InvoicesData,
  cents,
  dayAfter,
  daysBetween,
  paidOf,
  stateOf,
  unitOf,
} from "./invoicesData";
import { invoiceType, type InvoicesTextKey, ivt } from "./text";
import { DetailLayout, PageHeader, WithNote } from "../shell/layouts";
import { PayerCard, type PayerCardReads } from "../payments/PayerCard";

function textOf(value: JsonValue | undefined): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

type InvoicePageView =
  | { kind: "loading" }
  | { kind: "failed" }
  | { kind: "ready"; html: string };

/**
 * U9 (DL-303): the Invoice page from the server, the same page the Tenant bot sends. It is read
 * again when the Invoice changes (a new version) and on Reload.
 */
function useInvoicePage(
  api: InvoiceDocumentApi,
  invoiceId: string,
  version: number | null,
): { page: InvoicePageView; reload: () => void } {
  const [page, setPage] = useState<InvoicePageView>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setPage({ kind: "loading" });
    if (version === null) return undefined;
    let current = true;
    api.page(invoiceId).then(
      (html) => {
        if (current) setPage({ kind: "ready", html });
      },
      () => {
        if (current) setPage({ kind: "failed" });
      },
    );
    return () => {
      current = false;
    };
  }, [api, invoiceId, version, attempt]);
  const reload = useCallback(() => {
    setAttempt((value) => value + 1);
  }, []);
  return { page, reload };
}

/** The bar from the issue date to the later of the Due Date and today, with a dot for each. */
function AgeBar({
  language,
  issued,
  due,
  today,
  late,
}: {
  language: Language;
  issued: string;
  due: string;
  today: string;
  late: boolean;
}) {
  const marks: [string, string][] = late
    ? [
        [issued, ivt(language, "is_issued")],
        [due, ivt(language, "is_due")],
        [today, ivt(language, "is_today", daysBetween(due, today))],
      ]
    : [
        [issued, ivt(language, "is_issued")],
        [today < issued ? issued : today, ivt(language, "is_now")],
        [due, ivt(language, "is_due")],
      ];
  const low = issued;
  const high = late ? today : due;
  const span = Math.max(1, daysBetween(low, high));
  const at = (day: string) =>
    Math.min(
      100,
      Math.max(0, Math.round((daysBetween(low, day) * 100) / span)),
    );
  // A middle label too close to an end label is left out; its dot stays on the bar.
  const [first, middle, last] = marks;
  const labels = [first, middle, last].filter(
    (mark, index) =>
      mark !== undefined &&
      (index !== 1 || (at(mark[0]) >= 20 && at(mark[0]) <= 80)),
  ) as [string, string][];
  return (
    <>
      <div aria-hidden="true" className="ui-agebar">
        {late ? (
          <>
            <i
              className="ok"
              style={{ left: 0, width: `${String(at(due))}%` }}
            />
            <i
              className="late"
              style={{
                left: `${String(at(due))}%`,
                width: `${String(100 - at(due))}%`,
              }}
            />
          </>
        ) : (
          <i
            className="ok"
            style={{
              left: 0,
              width: `${String(at(today < low ? low : today))}%`,
            }}
          />
        )}
        {marks.map(([day], index) => (
          <em key={index} style={{ left: `${String(at(day))}%` }} />
        ))}
      </div>
      <div className="ui-agelbl">
        {labels.map(([day, label], index) => (
          <span key={index} style={{ left: `${String(at(day))}%` }}>
            <b className="ui-num">{dayText(day).slice(0, 5)}</b>
            <small>{label}</small>
          </span>
        ))}
      </div>
    </>
  );
}

function StatusCard({
  language,
  invoice,
  today,
}: {
  language: Language;
  invoice: InvoiceResource;
  today: string;
}) {
  const state = stateOf(invoice, today);
  const billed = cents(invoice.adjusted_total);
  const changed = billed !== cents(invoice.original_total);
  const paid = paidOf(invoice);
  const owed = Math.max(0, cents(invoice.outstanding_balance));
  const percent = billed > 0 ? Math.round((paid * 100) / billed) : 0;
  const issued = invoice.invoice_date;
  const due = invoice.due_date;
  const late = state === "overdue";
  return (
    <section aria-labelledby="inv-status" className="ui-card">
      <div className="ui-chead">
        <h2 id="inv-status">{ivt(language, "is_t")}</h2>
        <InvoiceChip language={language} state={state} />
      </div>
      {due !== null &&
        (state === "overdue" || state === "part" || state === "unpaid") && (
          <div className={late ? "ui-aging late" : "ui-aging"}>
            <div className="ui-big">
              <span>
                {ivt(language, late ? "is_past_due" : "is_until_due")}
              </span>
              <span className="val">
                <b className="ui-num">
                  {Math.max(
                    0,
                    late ? daysBetween(due, today) : daysBetween(today, due),
                  )}
                </b>{" "}
                {ivt(language, "is_days")}
              </span>
            </div>
            <AgeBar
              due={due}
              issued={issued}
              language={language}
              late={late}
              today={today}
            />
          </div>
        )}
      {state === "paid" && (
        <div className="ui-aging">
          <div className="ui-big">
            <span>{ivt(language, "is_paid_full")}</span>
          </div>
        </div>
      )}
      <dl className="ui-kv ui-is">
        <dt>{ivt(language, changed ? "adjusted_total" : "is_billed")}</dt>
        <dd className="ui-num">
          {usdFromCents(billed)}
          {changed && (
            <span className="ui-sub2">
              {ivt(
                language,
                "line_adjusted",
                usdFromCents(cents(invoice.original_total)),
              )}
            </span>
          )}
        </dd>
        <dt>{ivt(language, "is_received")}</dt>
        <dd className={`ui-num${paid > 0 ? " okv" : " ui-muted"}`}>
          {usdFromCents(paid)} ({percent}%)
        </dd>
        {state !== "draft" && state !== "void" && (
          <>
            <dt className="tot">
              {ivt(language, late ? "is_overdue_amt" : "balance_due")}
            </dt>
            <dd className={`ui-num tot${late ? " errv" : ""}`}>
              {usdFromCents(owed)}
            </dd>
          </>
        )}
      </dl>
    </section>
  );
}

export function InvoiceDetail({
  language,
  api,
  invoiceId,
  data,
  today,
  capabilities,
  propertyId,
  onChanged,
  lateApi,
  payerCard,
  invoiceDocumentApi = defaultInvoiceDocumentApi,
}: {
  language: Language;
  api: Pick<
    InvoiceApi,
    "get" | "issue" | "adjust" | "void" | "createWithItems" | "deleteDraft"
  >;
  /** The late-payment card read and the Reduce or waive command; none hides the card. */
  lateApi?: Pick<PaymentsApi, "lateCharge" | "reduceLateCharge">;
  /** The reads of the shared Customer card (design v81); none shows the short card. */
  payerCard?: PayerCardReads;
  /** U9 (DL-303): the Invoice page from the server; the real server when not given. */
  invoiceDocumentApi?: InvoiceDocumentApi;
  /** Something was saved; the list reads again. */
  onChanged: () => void;
  invoiceId: string;
  /** An Invoice of another Property is not shown here. */
  propertyId: string;
  /** The list data, for the Customer name and Unit; null while it loads. */
  data: InvoicesData | null;
  today: string;
  capabilities: ReadonlySet<string> | null;
}) {
  const [invoice, setInvoice] = useState<InvoiceResource | null>(null);
  const { page, reload: reloadPage } = useInvoicePage(
    invoiceDocumentApi,
    invoiceId,
    invoice?.version ?? null,
  );
  const [problem, setProblem] = useState<"missing" | "failed" | null>(null);
  const [dialog, setDialog] = useState<
    "issue" | "adjust" | "void" | "delete" | "late" | null
  >(null);
  const [notice, setNotice] = useState<
    | { kind: "issued"; number: string; due: string }
    | { kind: "late"; number: string }
    | { kind: "changed" | "adjusted" | "voided" }
    /** Issue, Adjust, Bill the missed amount, Void or Delete Draft closed after a press with no
     * clear answer. */
    | { kind: "unclear"; from: "bill" | "delete" | "other" }
    | null
  >(null);
  // DL-419, DL-421: a window opens again with its press until it is known if it was saved.
  const [kept, setKept] = useState<KeptPress | null>(null);
  const [keptLate, setKeptLate] = useState<KeptLatePress | null>(null);
  // The message area stays on the page while the Invoice is read again, and keeps the focus (UX-42).
  const message = useRef<HTMLDivElement>(null);
  const sequence = useRef(0);
  const [late, setLate] = useState<LateChargeCard | null>(null);
  const [lateFailed, setLateFailed] = useState(false);
  const [lateWaiting, setLateWaiting] = useState(false);
  const lateSequence = useRef(0);
  const may = (capability: string) =>
    capabilities === null || capabilities.has(capability);

  const load = useCallback(() => {
    const operation = ++sequence.current;
    setProblem(null);
    void api
      .get(invoiceId)
      .then((found) => {
        if (operation !== sequence.current) return;
        if (found.property_id === propertyId) setInvoice(found);
        else setProblem("missing");
      })
      .catch((error: unknown) => {
        if (operation !== sequence.current) return;
        setProblem(
          error instanceof InvoiceClientError &&
            (error.status === 403 || error.status === 404)
            ? "missing"
            : "failed",
        );
      });
  }, [api, invoiceId, propertyId]);

  useEffect(() => {
    load();
  }, [load]);

  const loadLate = useCallback(() => {
    if (lateApi === undefined) return;
    const operation = ++lateSequence.current;
    setLateFailed(false);
    void lateApi
      .lateCharge(propertyId, invoiceId)
      .then((found) => {
        if (operation === lateSequence.current) setLate(found);
      })
      .catch(() => {
        if (operation !== lateSequence.current) return;
        // An old card is never shown beside the warning.
        setLate(null);
        setLateFailed(true);
      })
      .finally(() => {
        if (operation === lateSequence.current) setLateWaiting(false);
      });
  }, [invoiceId, lateApi, propertyId]);

  useEffect(() => {
    loadLate();
  }, [loadLate]);

  // Runs after a dialog that closed has let go of the focus.
  const toSay = notice !== null || kept !== null || keptLate !== null;
  useEffect(() => {
    if (invoice === null && toSay)
      message.current?.focus({ preventScroll: true });
  }, [invoice, toSay]);

  /** After a conflict, a saved late-payment change or a press with no clear answer the old Invoice may
   * no longer be true, so it goes at once. The new one shows when it is read and the read of its
   * charge ended (UX-45, UI-015). */
  const readAgain = (next: typeof notice) => {
    setDialog(null);
    setNotice(next);
    setInvoice(null);
    setLate(null);
    setLateWaiting(lateApi !== undefined);
    load();
    loadLate();
    onChanged();
  };
  const onConflict = () => {
    readAgain({ kind: "changed" });
  };
  const readUnclear = () => {
    readAgain({
      kind: "unclear",
      from:
        dialog === "delete"
          ? "delete"
          : dialog === "adjust" && kept?.kind === "bill"
            ? "bill"
            : "other",
    });
  };
  /** How Issue, Adjust, Void and Delete Draft close without a save. */
  const closing = {
    onChanged: (unclear: boolean) => {
      if (unclear) readUnclear();
      else onConflict();
    },
    onClose: (unclear: boolean) => {
      if (unclear) readUnclear();
      else setDialog(null);
    },
  };

  const back = <BackLink language={language} parent="invoices" />;
  const conflict = notice?.kind === "changed";
  const said =
    notice === null || notice.kind === "unclear"
      ? null
      : notice.kind === "issued"
        ? ivt(language, "iss_done", notice.number, dayText(notice.due))
        : notice.kind === "late"
          ? ivt(language, "lt_saved", notice.number)
          : ivt(
              language,
              notice.kind === "adjusted"
                ? "adj_done"
                : notice.kind === "voided"
                  ? "void_done"
                  : "changed",
            );
  // The message area: each text once, with true when something was saved.
  const ready = invoice !== null && !lateWaiting;
  const messages = new Map<string, boolean>();
  if (said !== null && (ready || !conflict)) messages.set(said, !conflict);
  // The second sentence is about what the page shows, so it waits for the read.
  const warn = (first: InvoicesTextKey, second: InvoicesTextKey, on = ready) =>
    messages.set(
      ivt(language, first) + (on ? ` ${ivt(language, second)}` : ""),
      false,
    );
  // The Draft is not found after a Delete Draft that is not known: one sentence says it (DL-425).
  const draftGone =
    problem === "missing" &&
    notice?.kind === "unclear" &&
    notice.from === "delete";
  // While no window is open: one warning for each press that is not known (DL-419, DL-421).
  if (dialog === null) {
    // A void Invoice has no Adjust button, so there the sentence says where to look (DL-423).
    const isVoid = invoice?.status === "VOID";
    if (kept?.kind === "adjust")
      warn("press_unknown", isVoid ? "press_void" : "press_check");
    else if (notice?.kind === "unclear" && notice.from !== "bill" && !draftGone)
      warn("press_unknown", "press_check");
    if (kept?.kind === "bill")
      warn("press_unknown", isVoid ? "bill_void" : "press_bill");
    // Without the charge there is no Adjust charge to press.
    if (keptLate !== null)
      warn("late_unknown", "press_late", ready && late !== null);
  }
  const notices = [...messages].map(([text, ok]) => (
    <div className={`ui-notice ${ok ? "ok" : "warn"}`} key={text} role="status">
      <Icon name={ok ? "check" : "alert"} />
      <p>{text}</p>
    </div>
  ));

  if (invoice === null || lateWaiting) {
    return (
      <>
        {back}
        <div className="ui-stack" key="message" ref={message} tabIndex={-1}>
          {notices}
          {problem === null ? (
            <p className="ui-muted" role="status">
              {ivt(language, conflict ? "changed_loading" : "loading_one")}
            </p>
          ) : (
            <div className="ui-notice warn" role="status">
              <Icon name="alert" />
              <p>
                {ivt(
                  language,
                  problem === "missing"
                    ? draftGone
                      ? "del_gone"
                      : "not_found"
                    : conflict
                      ? "changed_failed"
                      : "failed",
                )}
              </p>
              {problem === "failed" && (
                <button
                  className="ui-btn"
                  onClick={() => {
                    message.current?.focus({ preventScroll: true });
                    load();
                  }}
                  type="button"
                >
                  {ivt(language, "retry")}
                </button>
              )}
            </div>
          )}
        </div>
      </>
    );
  }

  const state = stateOf(invoice, today);
  const changeable = state !== "draft" && state !== "void";
  // UI standard UX-15 (DL-392): Adjust and Void show whenever the Invoice can change; a user
  // without the right sees them disabled with "Manager only" beside them.
  const allowAdjust = may("invoices.adjust");
  const allowVoid = may("invoices.void");
  // Owner 23/11/2026: the phone's "More" menu only when Print, Adjust and Void are all there.
  const moreMenu = changeable;
  // U9 (DL-303): Print Invoice opens the PDF of the server's page, the one the Tenant bot sends.
  const printPdf = () => {
    window.open(invoiceDocumentApi.pdfUrl(invoice.id), "_blank", "noopener");
  };
  const openAdjust = () => {
    setNotice(null);
    setDialog("adjust");
  };
  const openVoid = () => {
    setNotice(null);
    setDialog("void");
  };
  const name = data?.names.get(invoice.customer_id) ?? null;
  const unit = data === null ? "" : unitOf(data, invoice);
  const leaseNumber =
    invoice.lease_id === null
      ? undefined
      : data?.leaseNumbers?.get(invoice.lease_id);
  const owed = Math.max(0, cents(invoice.outstanding_balance));
  const history: [string, string][] = [];
  // UI v81: each step names the person (the account name the server sends with the Invoice).
  const names = invoice.evidence.actor_names;
  const nameOf = (actor: JsonValue | undefined): string | null => {
    if (
      typeof actor !== "string" ||
      typeof names !== "object" ||
      names === null ||
      Array.isArray(names)
    )
      return null;
    return textOf(names[actor]);
  };
  const created = textOf(invoice.evidence.created_at);
  const issuedAt = textOf(invoice.evidence.issued_at);
  const maker = nameOf(invoice.evidence.created_by);
  const issuer = nameOf(invoice.evidence.issued_by);
  // A Draft saved first and issued later shows both steps; automatic billing issues at once.
  const draftFirst =
    created !== null &&
    (issuedAt === null || Date.parse(issuedAt) - Date.parse(created) > 60_000);
  if (state === "draft" || draftFirst)
    history.push([
      created ?? invoice.invoice_date,
      maker === null
        ? ivt(language, "h_made")
        : ivt(language, "h_draft_by", maker),
    ]);
  if (state !== "draft" && (issuedAt !== null || !draftFirst))
    history.push([
      issuedAt ?? created ?? invoice.invoice_date,
      issuer === null
        ? ivt(language, "h_issued_app")
        : ivt(language, "h_issued_by", issuer),
    ]);
  for (const adjustment of invoice.adjustments) {
    const reason = textOf(adjustment.reason) ?? "";
    const by = nameOf(adjustment.actor_id);
    history.push([
      textOf(adjustment.occurred_at) ?? "",
      by === null
        ? ivt(language, "h_adjusted", reason)
        : ivt(language, "h_adjusted_by", by, reason),
    ]);
  }
  if (state === "overdue" && invoice.due_date !== null)
    history.push([
      dayAfter(invoice.due_date),
      ivt(language, "h_overdue", usdFromCents(owed)),
    ]);
  // After "Became overdue", which happens at the same moment as the charge.
  if (late !== null) history.push(...lateHistory(language, late));
  const voidEvent =
    typeof invoice.void_event === "object" &&
    invoice.void_event !== null &&
    !Array.isArray(invoice.void_event)
      ? invoice.void_event
      : null;
  if (voidEvent !== null) {
    const by = nameOf(voidEvent.actor_id);
    const reason = textOf(voidEvent.reason) ?? "";
    history.push([
      textOf(voidEvent.occurred_at) ?? "",
      by === null
        ? ivt(language, "h_voided", reason)
        : ivt(language, "h_voided_by", by, reason),
    ]);
  }
  // A plain date is a day in Phnom Penh; the moments are UTC. Both are compared as moments.
  const momentOf = (when: string) =>
    Date.parse(when.length === 10 ? `${when}T00:00:00+07:00` : when);
  history.sort((left, right) => momentOf(left[0]) - momentOf(right[0]));

  const summaryText = [ivt(language, invoiceType(invoice)), name, unit]
    .filter((part) => part !== null && part !== "")
    .join(" · ");
  // D3 (DL-232): an Invoice for a missed amount links to the Invoice where it was missed.
  const missedOn = invoice.missed_on ?? null;
  // L1 (DL-233): a Late-payment Invoice links to the Invoice that was paid late.
  const lateOf = invoice.late_payment_of ?? null;

  return (
    <>
      <PageHeader
        actions={
          <>
            {/* UI standard UX-10 and UX-12 (DL-388): a red button is the leftmost of the head and
                the filled main button the rightmost; the plain buttons sit between them. */}
            {state === "draft" && may("invoices.create") && (
              <button
                className="ui-btn danger"
                onClick={() => {
                  setNotice(null);
                  setDialog("delete");
                }}
                type="button"
              >
                {ivt(language, "act_delete_draft")}
              </button>
            )}
            {changeable && (
              <WithNote
                className={moreMenu ? "ui-nophone" : undefined}
                locked={!allowVoid}
                note={ivt(language, "mgr_badge")}
              >
                <button
                  className="ui-btn danger"
                  disabled={!allowVoid}
                  onClick={openVoid}
                  type="button"
                >
                  {ivt(language, "act_void")}
                </button>
              </WithNote>
            )}
            {state === "draft" &&
              may("invoices.create") &&
              editableItems(invoice) !== null && (
                <a
                  className="ui-btn"
                  href={hashForPage("invoices", `edit:${invoice.id}`)}
                >
                  <Icon name="lease" />
                  {ivt(language, "act_edit_items")}
                </a>
              )}
            {/* Owner 23/11/2026 (phone button fixes, items 1, 2 and 5): each button keeps its
                "Manager only" note with it, Void is red, and on a phone Print, Adjust and Void
                sit in one "More" menu when all three are there. From 640 px all show. */}
            <button
              className={moreMenu ? "ui-btn ui-nophone" : "ui-btn"}
              onClick={printPdf}
              type="button"
            >
              <Icon name="print" />
              {ivt(language, "act_print")}
            </button>
            {changeable && (
              <WithNote
                className={moreMenu ? "ui-nophone" : undefined}
                locked={!allowAdjust}
                note={ivt(language, "mgr_badge")}
              >
                <button
                  className="ui-btn"
                  disabled={!allowAdjust}
                  onClick={openAdjust}
                  type="button"
                >
                  {ivt(language, "act_adjust")}
                </button>
              </WithNote>
            )}
            {moreMenu && (
              <span className="ui-phoneonly">
                <RowMenu
                  label={ivt(language, "act_more")}
                  name={ivt(language, "act_more")}
                >
                  <button className="ui-btn" onClick={printPdf} type="button">
                    <Icon name="print" />
                    {ivt(language, "act_print")}
                  </button>
                  <WithNote
                    locked={!allowAdjust}
                    note={ivt(language, "mgr_badge")}
                  >
                    <button
                      className="ui-btn"
                      disabled={!allowAdjust}
                      onClick={openAdjust}
                      type="button"
                    >
                      {ivt(language, "act_adjust")}
                    </button>
                  </WithNote>
                  <WithNote
                    locked={!allowVoid}
                    note={ivt(language, "mgr_badge")}
                  >
                    <button
                      className="ui-btn danger"
                      disabled={!allowVoid}
                      onClick={openVoid}
                      type="button"
                    >
                      {ivt(language, "act_void")}
                    </button>
                  </WithNote>
                </RowMenu>
              </span>
            )}
            {state === "draft" && may("invoices.issue") && (
              <button
                className="ui-btn primary"
                onClick={() => {
                  setNotice(null);
                  setDialog("issue");
                }}
                type="button"
              >
                <Icon name="check" />
                {ivt(language, "act_issue")}
              </button>
            )}
            {state !== "draft" &&
              state !== "void" &&
              cents(invoice.outstanding_balance) > 0 &&
              may("payments.record") && (
                <a
                  className="ui-btn primary"
                  href={hashForPage(
                    "payments",
                    `receive:${invoice.customer_id}`,
                  )}
                >
                  <Icon name="payments" />
                  {ivt(language, "act_receive")}
                </a>
              )}
          </>
        }
        back={back}
        badge={<InvoiceChip language={language} state={state} />}
        numeric
        summary={
          missedOn === null && lateOf === null ? (
            summaryText
          ) : (
            <>
              <span>{summaryText}</span>
              {missedOn !== null && (
                <>
                  {" · "}
                  <a
                    href={hashForPage("invoices", `inv:${missedOn.invoice_id}`)}
                  >
                    {ivt(language, "missed_of", missedOn.invoice_number)}
                  </a>
                </>
              )}
              {lateOf !== null && (
                <>
                  {" · "}
                  <a href={hashForPage("invoices", `inv:${lateOf.invoice_id}`)}>
                    {ivt(language, "late_of", lateOf.invoice_number)}
                  </a>
                </>
              )}
            </>
          )
        }
        title={
          state === "draft"
            ? ivt(language, "ni_draft_no")
            : invoice.invoice_number
        }
      />
      {notices.length > 0 && (
        <div className="ui-stack" key="message" ref={message} tabIndex={-1}>
          {notices}
        </div>
      )}
      {dialog === "issue" && (
        <IssueDialog
          {...closing}
          api={api}
          invoice={invoice}
          language={language}
          name={name}
          onSaved={(issued, unclear) => {
            const done: typeof notice =
              issued.due_date === null
                ? null
                : {
                    kind: "issued",
                    number: issued.invoice_number,
                    due: issued.due_date,
                  };
            // The answer the server kept for this key can be older than the Invoice is now.
            if (unclear) {
              readAgain(done);
              return;
            }
            setDialog(null);
            setInvoice(issued);
            setNotice(done);
            onChanged();
          }}
          today={today}
        />
      )}
      {dialog === "delete" && (
        <DeleteDraftDialog
          {...closing}
          api={api}
          invoice={invoice}
          language={language}
          onDeleted={() => {
            setDialog(null);
            onChanged();
            openPageInAddress("invoices");
          }}
          onVoidInstead={
            may("invoices.void")
              ? () => {
                  setDialog("void");
                }
              : undefined
          }
        />
      )}
      {dialog === "late" && late !== null && lateApi !== undefined && (
        <ReduceDialog
          api={lateApi}
          card={late}
          invoiceNumber={invoice.invoice_number}
          kept={keptLate}
          language={language}
          onChanged={(unclear) => {
            readAgain(unclear ? null : { kind: "changed" });
          }}
          onClose={(unclear) => {
            if (unclear) readAgain(null);
            else setDialog(null);
          }}
          onKept={setKeptLate}
          onSaved={() => {
            readAgain({ kind: "late", number: invoice.invoice_number });
          }}
          who={[name ?? ivt(language, "unknown_customer"), unit]
            .filter(Boolean)
            .join(" · ")}
        />
      )}
      {(dialog === "adjust" || dialog === "void") &&
        (() => {
          const props = {
            ...closing,
            api,
            language,
            onSaved: (saved: InvoiceResource, unclear: boolean) => {
              // The answer the server kept for this key can be older than the Invoice is now.
              if (dialog === "adjust" && unclear) {
                readAgain({ kind: "adjusted" });
                return;
              }
              setDialog(null);
              setInvoice(saved);
              setNotice({ kind: dialog === "adjust" ? "adjusted" : "voided" });
              onChanged();
            },
          };
          return dialog === "adjust" ? (
            <AdjustDialog
              {...props}
              canBill={may("invoices.create")}
              // The server finds the key only with the version that was sent.
              invoice={kept?.invoice ?? invoice}
              kept={kept}
              onKept={setKept}
              onBilled={(draft) => {
                // D3 (DL-232): open the new Draft, so it can be checked and issued.
                setDialog(null);
                onChanged();
                openPageInAddress("invoices", false, `inv:${draft.id}`);
              }}
              propertyId={propertyId}
            />
          ) : (
            <VoidDialog {...props} invoice={invoice} />
          );
        })()}
      {state === "overdue" && invoice.due_date !== null && (
        <div className="ui-notice err" role="note">
          <Icon name="alert" />
          <p>
            {late !== null
              ? ivt(
                  language,
                  late.byApp ? "late_banner_auto" : "late_banner_by",
                  usdFromCents(late.original),
                  momentText(late.chargedAt).slice(0, 10),
                )
              : ivt(
                  language,
                  "late_banner",
                  dayText(dayAfter(invoice.due_date)),
                )}
          </p>
        </div>
      )}
      {state === "void" && (
        <div className="ui-notice" role="note">
          <Icon name="info" />
          <p>{ivt(language, "void_banner")}</p>
        </div>
      )}
      {state === "draft" && (
        <div className="ui-notice" role="note">
          <Icon name="info" />
          <p>{ivt(language, "draft_banner")}</p>
        </div>
      )}
      {page.kind === "loading" && (
        <div className="ui-notice" role="status">
          <Icon name="info" />
          <p>{ivt(language, "doc_loading")}</p>
        </div>
      )}
      {page.kind === "failed" && (
        <div className="ui-notice err" role="alert">
          <Icon name="alert" />
          <p>{ivt(language, "doc_failed")}</p>
          <button className="ui-btn" onClick={reloadPage} type="button">
            {ivt(language, "doc_reload")}
          </button>
        </div>
      )}
      <DetailLayout
        main={
          page.kind === "ready" ? (
            <SheetFrame>
              {/* The server's page, the one the Tenant bot sends. Without allow-scripts no
                  script runs in the frame; allow-same-origin lets it load its fonts and logo. */}
              <iframe
                className="ui-docframe"
                sandbox="allow-same-origin"
                srcDoc={page.html}
                title={
                  invoice.status === "DRAFT"
                    ? ivt(language, "doc_title")
                    : `${ivt(language, "doc_title")} ${invoice.invoice_number}`
                }
              />
            </SheetFrame>
          ) : null
        }
        side={
          <>
            <StatusCard invoice={invoice} language={language} today={today} />
            {late !== null && lateApi !== undefined && (
              <LateChargeSection
                card={late}
                invoiceNumber={invoice.invoice_number}
                kept={keptLate !== null}
                language={language}
                mayFix={may("late_payment.charge_correction")}
                mayReceive={may("payments.record")}
                onFix={() => {
                  setNotice(null);
                  setDialog("late");
                }}
              />
            )}
            {lateFailed && (
              <div className="ui-notice warn" role="status">
                <Icon name="alert" />
                <p>{ivt(language, "lt_failed")}</p>
                <button className="ui-btn" onClick={loadLate} type="button">
                  {ivt(language, "retry")}
                </button>
              </div>
            )}
            {payerCard === undefined ? (
              <section aria-labelledby="inv-cust" className="ui-card">
                <h2 id="inv-cust">{ivt(language, "cust_t")}</h2>
                <p>
                  <b>{name ?? ivt(language, "unknown_customer")}</b>
                  {unit !== "" && <span className="ui-sub2">{unit}</span>}
                </p>
                <div className="ui-actions">
                  {may("customers.read") && (
                    <a
                      className="ui-btn"
                      href={hashForPage("customers", invoice.customer_id)}
                    >
                      {ivt(language, "open_customer")}
                    </a>
                  )}
                  {invoice.lease_id !== null && may("leases.read") && (
                    <a
                      className="ui-btn"
                      href={hashForPage("leases", invoice.lease_id)}
                    >
                      {leaseNumber === undefined
                        ? ivt(language, "open_lease")
                        : ivt(language, "open_lease_no", leaseNumber)}
                    </a>
                  )}
                  <a
                    className="ui-btn"
                    href={hashForPage("invoices", `for:${invoice.customer_id}`)}
                  >
                    {unit !== ""
                      ? ivt(language, "all_for", unit)
                      : name !== null
                        ? ivt(language, "all_for", name)
                        : ivt(language, "all_for_cust")}
                  </a>
                </div>
              </section>
            ) : (
              <>
                {/* Each saved Issue, Adjust or Void raises the version: a new card reads the
                    amounts again and never shows an old one. */}
                <PayerCard
                  customerId={invoice.customer_id}
                  data={data}
                  headingId="inv-cust"
                  key={invoice.version}
                  language={language}
                  propertyId={propertyId}
                  reads={payerCard}
                  today={today}
                />
                <div className="ui-actions">
                  {invoice.lease_id !== null && may("leases.read") && (
                    <a
                      className="ui-btn"
                      href={hashForPage("leases", invoice.lease_id)}
                    >
                      {leaseNumber === undefined
                        ? ivt(language, "open_lease")
                        : ivt(language, "open_lease_no", leaseNumber)}
                    </a>
                  )}
                  <a
                    className="ui-btn"
                    href={hashForPage("invoices", `for:${invoice.customer_id}`)}
                  >
                    {unit !== ""
                      ? ivt(language, "all_for", unit)
                      : name !== null
                        ? ivt(language, "all_for", name)
                        : ivt(language, "all_for_cust")}
                  </a>
                </div>
              </>
            )}
            <section aria-labelledby="inv-hist" className="ui-card">
              <h2 id="inv-hist">{ivt(language, "history_t")}</h2>
              <ol className="ui-timeline">
                {history.map(([when, what], index) => (
                  <li key={index}>
                    <div>
                      {what}
                      {when !== "" && (
                        <small className="ui-num">
                          {when.length > 10 ? momentText(when) : dayText(when)}
                        </small>
                      )}
                    </div>
                  </li>
                ))}
              </ol>
            </section>
          </>
        }
      />
    </>
  );
}
