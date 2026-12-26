// V1-058 R5: Adjust and Void on the Invoice page (DESIGN.md "Invoice page": both locked to a
// Manager). An issued Invoice is never edited: an Adjustment is a new record that raises or
// lowers one line, and Void ends what is owed while the Invoice stays with its History. The
// server checks every amount; the same request keeps its key, so pressing again after no
// answer saves once.

import { type FormEvent, useRef, useState } from "react";

import {
  InvoiceClientError,
  type InvoiceApi,
  type InvoiceResource,
} from "../invoiceClient";
import { usdFromCents } from "../shell/format";
import { Icon } from "../shell/icons";
import { Dialog } from "../shell/ui";
import type { Language } from "../signInText";
import { cents, centsOf } from "./invoicesData";
import { ivt, type InvoicesTextKey } from "./text";

type Outcome = InvoicesTextKey | null;

/** One key per distinct request, kept while the dialog is open. */
export function useKeys() {
  const keys = useRef(new Map<string, string>());
  return (sent: string) => {
    const key = keys.current.get(sent) ?? crypto.randomUUID();
    keys.current.set(sent, key);
    return key;
  };
}

/**
 * Sends a change and sorts the ending: saved, changed meanwhile, unknown, refused. `unclear`: an
 * earlier press of this change had no clear answer. A refusal then proves nothing about that
 * press, and a press that is never sent changes nothing (DL-397).
 */
export function useSend(unclear: boolean) {
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(unclear ? "unknown" : null);
  const send = <Saved,>(
    request: () => Promise<Saved>,
    ends: {
      onSaved: (saved: Saved) => void;
      onUnclear: () => void;
      onChanged: (status: number) => void;
      onLinePaid?: () => void;
    },
  ) => {
    setBusy(true);
    // "We could not tell" stays while the next press runs, until its answer comes.
    setOutcome((current) => (current === "unknown" ? current : null));
    void request()
      .then(ends.onSaved)
      .catch((error: unknown) => {
        if (!(error instanceof InvoiceClientError) || error.outcomeUnknown) {
          ends.onUnclear();
          setOutcome("unknown");
        } else if (unclear && error.status === null) {
          setOutcome("unknown");
        } else if (
          error.code === "INVOICE_LINE_FULLY_PAID" &&
          ends.onLinePaid !== undefined
        ) {
          setOutcome(null);
          ends.onLinePaid();
        } else if (error.status === 409 || error.status === 412) {
          ends.onChanged(error.status);
        } else {
          setOutcome(unclear ? "not_known" : "refused");
        }
      })
      .finally(() => {
        setBusy(false);
      });
  };
  return { busy, outcome, send };
}

function Problem({ id, text }: { id: string; text: string }) {
  return (
    <p className="ui-error" id={id}>
      <Icon name="alert" small />
      <span>{text}</span>
    </p>
  );
}

/** `unclear`: an earlier press had no clear answer, so the change may be saved. */
interface Props {
  language: Language;
  invoice: InvoiceResource;
  onClose: (unclear: boolean) => void;
  onSaved: (saved: InvoiceResource, unclear: boolean) => void;
  /** The Invoice changed meanwhile; the page reads it again. */
  onChanged: (unclear: boolean) => void;
}

type AdjustApi = Pick<InvoiceApi, "adjust" | "createWithItems">;
type Direction = "CREDIT" | "DEBIT";

/** A press of Adjust or Bill the missed amount with no clear answer. The page keeps it, also after
 * Cancel, so every later press sends the same key, values and version (DL-419). */
export interface KeptPress {
  kind: "adjust" | "bill";
  /** The Invoice as it was then. */
  invoice: InvoiceResource;
  lineId: string;
  direction: Direction | null;
  amount: string;
  reason: string;
  source: string;
  request: (api: AdjustApi) => Promise<InvoiceResource>;
}

export function AdjustDialog({
  language,
  api,
  invoice,
  propertyId,
  canBill,
  kept,
  onKept,
  onClose,
  onSaved,
  onChanged,
  onBilled,
}: Props & {
  api: AdjustApi;
  propertyId: string;
  /** May this person make an Invoice (invoices.create)? */
  canBill: boolean;
  /** While there is one, `invoice` is the Invoice of that press. */
  kept: KeptPress | null;
  onKept: (press: KeptPress | null) => void;
  /** D3 (DL-232): the missed amount was billed on this new Draft Invoice. */
  onBilled: (draft: InvoiceResource) => void;
}) {
  const lines = [...invoice.lines].sort(
    (left, right) => left.sequence - right.sequence,
  );
  const [lineId, setLineId] = useState(kept?.lineId ?? lines[0]?.id ?? "");
  // L1 (DL-233): a Late-payment Invoice only goes down (BR-LATE-001).
  const onlyLower = invoice.invoice_type === "LATE_PAYMENT";
  const [direction, setDirection] = useState<Direction | null>(
    kept?.direction ?? (onlyLower ? "CREDIT" : null),
  );
  const [amount, setAmount] = useState(kept?.amount ?? "");
  const [reason, setReason] = useState(kept?.reason ?? "");
  const [source, setSource] = useState(kept?.source ?? "");
  const [problems, setProblems] = useState<Set<string>>(new Set());
  // The server said that the line is paid in full, so the missed amount can be billed.
  const [linePaid, setLinePaid] = useState(kept?.kind === "bill");
  const keyFor = useKeys();
  const unclear = kept !== null;
  const { busy, outcome, send } = useSend(unclear);
  const line = lines.find((entry) => entry.id === lineId);
  const now = line === undefined ? 0 : cents(line.adjusted_amount);
  const typed = centsOf(amount);
  const after =
    typed === null || direction === null
      ? null
      : direction === "CREDIT"
        ? now - typed
        : now + typed;

  const press = (sent: KeptPress) => {
    const bill = sent.kind === "bill";
    if (!bill) setLinePaid(false);
    send(() => sent.request(api), {
      onSaved: (saved) => {
        onKept(null);
        if (bill) onBilled(saved);
        else onSaved(saved, unclear);
      },
      onUnclear: () => {
        onKept(sent);
      },
      // The server looks the key of an Adjustment up before the version and before the paid line,
      // so these two answers say that no earlier press was saved. A 409 does not say it.
      onChanged: (status) => {
        if (!bill && status === 412) onKept(null);
        onChanged(unclear);
      },
      onLinePaid: bill
        ? undefined
        : () => {
            onKept(null);
            setLinePaid(true);
          },
    });
  };
  const typedNow = { invoice, lineId, direction, amount, reason, source };

  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || line === undefined) return;
    if (kept !== null) {
      if (kept.kind === "adjust") press(kept);
      return;
    }
    const found = new Set<string>();
    if (direction === null) found.add("dir");
    // A line cannot go below $0.00; the server also checks what is already paid.
    if (typed === null || (direction === "CREDIT" && typed > now))
      found.add("amt");
    if (reason.trim() === "") found.add("reason");
    if (source.trim() === "") found.add("src");
    setProblems(found);
    if (found.size > 0 || direction === null || typed === null) return;
    const input = {
      invoice_line_id: line.id,
      adjustment_type: direction,
      amount: { currency: "USD" as const, minor_units: typed },
      source_reference: source.trim(),
      reason: reason.trim(),
    };
    const key = keyFor(JSON.stringify(input));
    press({
      ...typedNow,
      kind: "adjust",
      request: (to) => to.adjust(invoice.id, input, invoice.version, key),
    });
  };

  // D3 (DL-232): a fully paid line cannot be raised. The missed amount goes on a new Invoice
  // for the same Customer and Lease. It names this line, so it keeps the type of this Invoice.
  const billMissed = () => {
    if (busy || line === undefined || typed === null) return;
    if (kept !== null) {
      press(kept);
      return;
    }
    const sent = JSON.stringify([line.id, typed, reason.trim(), source.trim()]);
    const input = {
      customer_id: invoice.customer_id,
      lease_id: invoice.lease_id,
      reason: reason.trim(),
      evidence_reference: source.trim(),
      items: [
        {
          charge_id: keyFor(`charge:${sent}`),
          description: ivt(
            language,
            "adj_missed_item",
            line.description,
            invoice.invoice_number,
          ),
          quantity: 1,
          unit_price: { currency: "USD" as const, minor_units: typed },
        },
      ],
      missed_on_invoice_line_id: line.id,
    };
    const key = keyFor(`bill:${sent}`);
    press({
      ...typedNow,
      kind: "bill",
      request: (to) => to.createWithItems(propertyId, input, key),
    });
  };
  const shown = outcome ?? (linePaid ? "adj_err_paid" : null);

  return (
    <Dialog
      busy={busy}
      closeLabel={ivt(language, "cancel")}
      onClose={() => {
        onClose(unclear);
      }}
      onSubmit={save}
      submitLabel={ivt(language, "adj_save")}
      // After an unclear Bill only that button may send, or the money could count twice.
      submitOff={outcome === "not_known" || kept?.kind === "bill"}
      title={ivt(language, "adj_t", invoice.invoice_number)}
    >
      <p className="ui-muted">{ivt(language, "adj_note")}</p>
      {lines.length > 1 && (
        <div className="ui-field">
          <label htmlFor="adj-line">{ivt(language, "adj_line")}</label>
          <select
            disabled={busy || unclear}
            id="adj-line"
            onChange={(event) => {
              setLineId(event.currentTarget.value);
            }}
            value={lineId}
          >
            {lines.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.description} ·{" "}
                {usdFromCents(cents(entry.adjusted_amount))}
              </option>
            ))}
          </select>
        </div>
      )}
      <fieldset
        aria-describedby={problems.has("dir") ? "adj-dir-err" : undefined}
        className="ui-radios"
      >
        <legend>{ivt(language, "adj_dir")}</legend>
        {(
          [
            ["CREDIT", "adj_credit"],
            ["DEBIT", "adj_debit"],
          ] as const
        )
          .filter(([value]) => !onlyLower || value === "CREDIT")
          .map(([value, key]) => (
            <label className="ui-chk" key={value}>
              <input
                checked={direction === value}
                disabled={busy || unclear}
                name="adj-dir"
                onChange={() => {
                  setDirection(value);
                }}
                type="radio"
              />
              {ivt(language, key)}
            </label>
          ))}
        {problems.has("dir") && (
          <Problem id="adj-dir-err" text={ivt(language, "adj_err_dir")} />
        )}
      </fieldset>
      <div className="ui-field">
        <label htmlFor="adj-amt">{ivt(language, "ni_amt")}</label>
        <div className="ui-money">
          <span aria-hidden="true">$</span>
          <input
            aria-describedby={problems.has("amt") ? "adj-amt-err" : undefined}
            aria-invalid={problems.has("amt")}
            autoComplete="off"
            disabled={unclear}
            id="adj-amt"
            inputMode="decimal"
            onChange={(event) => {
              setAmount(event.currentTarget.value);
            }}
            // Locked while a press runs too; read-only keeps the focus.
            readOnly={busy}
            value={amount}
          />
        </div>
        {problems.has("amt") && (
          <Problem
            id="adj-amt-err"
            text={
              direction === "CREDIT" && typed !== null
                ? ivt(language, "adj_err_more", usdFromCents(now))
                : ivt(language, "err_amount")
            }
          />
        )}
      </div>
      {line !== undefined && after !== null && after >= 0 && (
        <p className="ui-live" role="status">
          {ivt(
            language,
            "adj_live",
            line.description,
            usdFromCents(now),
            usdFromCents(after),
          )}
        </p>
      )}
      <div className="ui-field">
        <label htmlFor="adj-reason">{ivt(language, "ni_reason")}</label>
        <input
          aria-describedby={
            problems.has("reason") ? "adj-reason-err" : undefined
          }
          aria-invalid={problems.has("reason")}
          autoComplete="off"
          disabled={unclear}
          id="adj-reason"
          maxLength={500}
          onChange={(event) => {
            setReason(event.currentTarget.value);
          }}
          readOnly={busy}
          value={reason}
        />
        {problems.has("reason") && (
          <Problem id="adj-reason-err" text={ivt(language, "ni_err_reason")} />
        )}
      </div>
      <div className="ui-field">
        <label htmlFor="adj-src">{ivt(language, "ni_src")}</label>
        <input
          aria-describedby={problems.has("src") ? "adj-src-err" : undefined}
          aria-invalid={problems.has("src")}
          autoComplete="off"
          disabled={unclear}
          id="adj-src"
          maxLength={500}
          onChange={(event) => {
            setSource(event.currentTarget.value);
          }}
          readOnly={busy}
          value={source}
        />
        {problems.has("src") && (
          <Problem id="adj-src-err" text={ivt(language, "adj_err_src")} />
        )}
      </div>
      {shown !== null && (
        <div className="ui-notice warn" role="alert">
          <Icon name="alert" />
          <p>{ivt(language, shown)}</p>
          {linePaid &&
            (unclear || canBill) &&
            direction === "DEBIT" &&
            typed !== null &&
            reason.trim() !== "" &&
            source.trim() !== "" && (
              <button
                className="ui-btn"
                disabled={busy || outcome === "not_known"}
                onClick={billMissed}
                type="button"
              >
                {ivt(language, "adj_bill_missed")}
              </button>
            )}
        </div>
      )}
    </Dialog>
  );
}

export function VoidDialog({
  language,
  api,
  invoice,
  onClose,
  onSaved,
  onChanged,
}: Props & { api: Pick<InvoiceApi, "void"> }) {
  const [reason, setReason] = useState("");
  const [missing, setMissing] = useState(false);
  const keyFor = useKeys();
  // Not kept after Cancel: the server makes an Invoice Void only once (DL-419).
  const [unclear, setUnclear] = useState(false);
  const { busy, outcome, send } = useSend(unclear);
  // Money already paid toward it must be moved or returned first (its own workflow).
  const paid = cents(invoice.active_application_total) > 0;

  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || paid) return;
    const text = reason.trim();
    setMissing(text === "");
    if (text === "") return;
    const key = keyFor(text);
    send(() => api.void(invoice.id, text, invoice.version, key), {
      onSaved: (saved) => {
        onSaved(saved, unclear);
      },
      onUnclear: () => {
        setUnclear(true);
      },
      onChanged: () => {
        onChanged(unclear);
      },
    });
  };

  return (
    <Dialog
      busy={busy}
      closeLabel={ivt(language, paid ? "close" : "cancel")}
      onClose={() => {
        onClose(unclear);
      }}
      onSubmit={paid ? undefined : save}
      submitLabel={ivt(language, "void_save")}
      submitOff={outcome === "not_known"}
      title={ivt(language, "void_t", invoice.invoice_number)}
    >
      {paid ? (
        <div className="ui-notice warn" role="status">
          <Icon name="alert" />
          <p>{ivt(language, "void_paid")}</p>
        </div>
      ) : (
        <>
          <p>
            {ivt(
              language,
              "void_b",
              usdFromCents(Math.max(0, cents(invoice.outstanding_balance))),
            )}
          </p>
          <div className="ui-field">
            <label htmlFor="void-reason">{ivt(language, "ni_reason")}</label>
            <input
              aria-describedby={missing ? "void-reason-err" : undefined}
              aria-invalid={missing}
              autoComplete="off"
              disabled={unclear}
              id="void-reason"
              maxLength={500}
              onChange={(event) => {
                setReason(event.currentTarget.value);
              }}
              readOnly={busy}
              value={reason}
            />
            {missing && (
              <Problem
                id="void-reason-err"
                text={ivt(language, "void_err_reason")}
              />
            )}
          </div>
        </>
      )}
      {outcome !== null && (
        <div className="ui-notice warn" role="alert">
          <Icon name="alert" />
          <p>{ivt(language, outcome)}</p>
        </div>
      )}
    </Dialog>
  );
}

/**
 * D6 (DL-239): delete a Draft made by a person. Nobody ever owed it, so no reason is asked. A
 * Draft that another record uses (or that the app made by itself) is refused, and may be made
 * Void instead. The server takes no key for it, so nothing here says "saved only once" (DL-425).
 */
export function DeleteDraftDialog({
  language,
  api,
  invoice,
  onClose,
  onDeleted,
  onChanged,
  onVoidInstead,
}: {
  language: Language;
  invoice: InvoiceResource;
  api: Pick<InvoiceApi, "deleteDraft" | "get">;
  /** `unclear`: an earlier press had no clear answer, so the Draft may be deleted. */
  onClose: (unclear: boolean) => void;
  /** The Draft is not found any more: deleted, or this person may not see it. */
  onDeleted: () => void;
  onChanged: (unclear: boolean) => void;
  /** Opens Void for this Draft; none when the person may not void. */
  onVoidInstead?: () => void;
}) {
  const keyFor = useKeys();
  const [unclear, setUnclear] = useState(false);
  const { busy, outcome, send } = useSend(unclear);
  // The server refused to delete this Draft, so it is still there.
  const [kept, setKept] = useState(false);

  /** A 404 says that the Draft is gone, or that this person may not delete it: one read tells. */
  const look = async (refusal: InvoiceClientError): Promise<"gone"> => {
    let found: InvoiceResource;
    try {
      found = await api.get(invoice.id);
    } catch (error) {
      if (error instanceof InvoiceClientError && error.status === 404)
        return "gone";
      throw new InvoiceClientError(null, "LOOK_FAILED", true);
    }
    if (found.version === invoice.version) throw refusal;
    throw new InvoiceClientError(412, "CHANGED_MEANWHILE", false);
  };
  const remove = async (key: string): Promise<"gone" | "kept"> => {
    try {
      await api.deleteDraft(invoice.id, invoice.version, key);
      return "gone";
    } catch (error) {
      if (error instanceof InvoiceClientError && error.status === 404)
        return look(error);
      if (error instanceof InvoiceClientError && error.status === 422)
        return "kept";
      throw error;
    }
  };

  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const key = keyFor(String(invoice.version));
    send(() => remove(key), {
      onSaved: (end) => {
        if (end === "kept") setKept(true);
        else onDeleted();
      },
      onUnclear: () => {
        setUnclear(true);
      },
      onChanged: () => {
        onChanged(unclear);
      },
    });
  };

  const shown = kept
    ? "del_err_kept"
    : outcome === "unknown"
      ? "del_unknown"
      : outcome;
  return (
    <Dialog
      actions={
        kept && onVoidInstead !== undefined ? (
          <button className="ui-btn" onClick={onVoidInstead} type="button">
            {ivt(language, "del_void")}
          </button>
        ) : undefined
      }
      busy={busy}
      closeLabel={ivt(language, kept ? "close" : "cancel")}
      onClose={() => {
        onClose(unclear && !kept);
      }}
      onSubmit={kept ? undefined : save}
      submitLabel={ivt(language, "del_save")}
      // A second press can delete nothing more, so only a later refusal turns the button off.
      submitOff={outcome === "not_known"}
      title={ivt(language, "del_t")}
    >
      <p>{ivt(language, "del_b")}</p>
      {shown !== null && (
        <div className="ui-notice warn" role="alert">
          <Icon name="alert" />
          <p>{ivt(language, shown)}</p>
        </div>
      )}
    </Dialog>
  );
}
