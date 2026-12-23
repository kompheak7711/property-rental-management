// R8 (DL-322): the form parts the Ledger pages share (Spending, Bank and cash, Fixed assets, Month
// end, Budget, Books check, Opening), moved word for word from SpendingPage.tsx.

import { type ReactNode, type RefObject, useRef, useState } from "react";
import { Icon } from "../shell/icons";
import { type Language } from "../signInText";
import { beforeSave, LedgerError } from "./ledgerClient";
import {
  type SpendAccount,
  type SpendingApi,
  type SpendingForm,
} from "./spendingClient";
import { lt } from "./text";

/** The record is not saved: the server refused it, or the save was never sent. Any other failure
 * is no clear answer, and the record may be saved (DL-395). */
function surelyNotSaved(error: unknown): error is LedgerError {
  return error instanceof LedgerError && !error.mayBeSaved;
}

/** The server's reason for a refusal, as a sentence; null when it gave none. */
function refusedText(language: Language, error: LedgerError): string | null {
  return (error.status === 422 || error.status === 409) && error.detail !== null
    ? lt(language, "f_refused", error.detail)
    : null;
}

function failureText(language: Language, error: unknown): string {
  if (!surelyNotSaved(error)) return lt(language, "f_unknown");
  if (error.status === 403) return lt(language, "f_right");
  if (error.status === 404) return lt(language, "er_not_found");
  return refusedText(language, error) ?? lt(language, "f_failed");
}

export function addDays(day: string, days: number): string {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  const moved = new Date(Date.UTC(year, month - 1, date + days));
  return moved.toISOString().slice(0, 10);
}

/** What a dialog or a form does after a try that failed. */
interface AfterFailure {
  text: string;
  /** This try, or an earlier one, may be saved. */
  notKnown: boolean;
  /** Sending it once more cannot help. */
  sendOff: boolean;
}

/** The rule for this failure alone, with nothing unknown before it. */
function firstFailure(language: Language, error: unknown): AfterFailure {
  return {
    text: failureText(language, error),
    notKnown: !surelyNotSaved(error),
    sendOff: false,
  };
}

/** The rule of a save with no key (DL-395). A refusal says nothing about an earlier press with no
 * clear answer, so "it is not known" stays, with the server's reason after it. */
export function afterFailure(
  language: Language,
  error: unknown,
  earlierNotKnown: boolean,
): AfterFailure {
  if (!earlierNotKnown || !surelyNotSaved(error))
    return firstFailure(language, error);
  const unknown = lt(language, "f_unknown");
  const reason = refusedText(language, error);
  return {
    text: reason === null ? unknown : `${unknown} ${reason}`,
    notKnown: true,
    sendOff: false,
  };
}

/** `useSave` gives its own `after` and `keepNotKnown`. Without them it is for a save with no key: a
 * save that goes through ends `notKnown`, because its form can stay on the page for the next one. */
export function useBusy(
  language: Language,
  after: (
    language: Language,
    error: unknown,
    earlierNotKnown: boolean,
  ) => AfterFailure = afterFailure,
  keepNotKnown = false,
): {
  busy: boolean;
  failure: string | null;
  /** A save got no clear answer, or an earlier try was saved, so closing the dialog must read the
   * page again. With `useSave` it is true until the dialog closes. */
  notKnown: boolean;
  /** The send buttons must be off. Only `useSave` turns it on. */
  sendOff: boolean;
  run: <T>(work: () => Promise<T>, done: (value: T) => void) => void;
} {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [notKnown, setNotKnown] = useState(false);
  const [sendOff, setSendOff] = useState(false);
  const run = <T,>(work: () => Promise<T>, done: (value: T) => void) => {
    setBusy(true);
    setFailure(null);
    work().then(
      (value) => {
        setBusy(false);
        if (!keepNotKnown) setNotKnown(false);
        done(value);
      },
      (error: unknown) => {
        const next = after(language, error, notKnown);
        setBusy(false);
        setFailure(next.text);
        if (next.notKnown) setNotKnown(true);
        setSendOff(next.sendOff);
      },
    );
  };
  return { busy, failure, notKnown, sendOff, run };
}

/** `useBusy` for a dialog whose save takes a key (DL-397): one key from when the dialog opens until
 * it closes, so every press in it sends the same one. After no clear answer the send buttons stay
 * on, because the same key is saved only once. A press that ends well keeps `notKnown`: the dialog
 * can stay open after it, with the warning about a repeated bill. */
export function useSave(
  language: Language,
): ReturnType<typeof useBusy> & { key: string } {
  const [key] = useState(() => crypto.randomUUID());
  return { ...useBusy(language, afterSaveFailure, true), key };
}

/** What a dialog with a key says after a try that failed, and if its send buttons go off (DL-397).
 * `earlierNotKnown`: an earlier press in this dialog got no clear answer. */
function afterSaveFailure(
  language: Language,
  error: unknown,
  earlierNotKnown: boolean,
): AfterFailure {
  const sameButton: AfterFailure = {
    text: lt(language, "f_same_button"),
    notKnown: true,
    sendOff: false,
  };
  if (!surelyNotSaved(error)) return sameButton;
  // The save itself was refused, because an earlier press with this key is stored. A step beside
  // the save (`sent` is false) can get the same code for a key of its own.
  if (error.sent && error.code === "IDEMPOTENCY_KEY_REUSED")
    return {
      text: lt(language, "f_earlier_saved"),
      notKnown: true,
      sendOff: true,
    };
  if (!earlierNotKnown || (error.sent && refusedByLedger(error)))
    return firstFailure(language, error);
  // From here this press says nothing about the earlier one. It was never sent, or a step beside
  // the save got no clear answer: the same button can still help.
  if (!error.sent && (error.status === null || error.status >= 500))
    return sameButton;
  return { text: lt(language, "f_unknown"), notKnown: true, sendOff: true };
}

/** The codes of the Ledger's own refusals (`ledger_money_api.py`). The server gives them after it
 * looked for the key of the save and did not find it, so no earlier send with that key was saved at
 * the moment of the answer. A send that is still on its way can arrive later and be saved (DL-397).
 * Any other code leaves it not known: a 401, a plain 403 and a 422 for a bad body come before the
 * server looks for the key, and a 404 can. `IDEMPOTENCY_KEY_REUSED` (409) must never be in this
 * list: it means that an earlier save with the key is stored. */
const LEDGER_REFUSALS: ReadonlySet<string> = new Set([
  "LEDGER_MONEY_REFUSED",
  "LEDGER_MONEY_INVALID",
  "LEDGER_MONEY_CONFLICT",
  "BILL_NEEDED",
  "BILL_PHOTO_NOT_FOUND",
  "BILL_REPEATED",
  "EXPENSE_OWNER_NOTE_NEEDED",
  "TRANSFER_RATE_FAR",
]);

function refusedByLedger(error: LedgerError): boolean {
  return error.code !== null && LEDGER_REFUSALS.has(error.code);
}

/** Keeps the focus on a page that is read again (UX-42). `region` goes on a part that stays on the
 * page meanwhile, with `tabIndex={-1}`. Call `keepFocus` before a dialog closes: `Dialog` gives the
 * focus back to the button that opened it, and when that button is gone or off the region keeps
 * it. */
export function useKeptFocus(): {
  region: RefObject<HTMLElement | null>;
  keepFocus: () => void;
} {
  const region = useRef<HTMLElement>(null);
  return {
    region,
    keepFocus: () => {
      region.current?.focus({ preventScroll: true });
    },
  };
}

/* ---------- shared pieces ---------- */

export function Done({ text }: { text: string | null }) {
  if (text === null) return null;
  return (
    <div className="ui-notice ok" role="status">
      <Icon name="check" />
      <p>{text}</p>
    </div>
  );
}

export function Failure({ text }: { text: string | null }) {
  if (text === null) return null;
  return (
    <p className="ui-error" role="alert">
      {text}
    </p>
  );
}

export function FieldError({ id, text }: { id: string; text: string | null }) {
  if (text === null) return null;
  return (
    <p className="ui-error" id={id}>
      {text}
    </p>
  );
}

export function pick(accounts: readonly SpendAccount[], code: string): string {
  return accounts.some((account) => account.code === code)
    ? code
    : (accounts[0]?.code ?? "");
}

/** The supplier's id, adding the supplier when the typed name is new. */
export async function supplierId(
  api: SpendingApi,
  propertyId: string,
  form: SpendingForm,
  typed: string,
): Promise<string | null> {
  const name = typed.trim();
  if (name === "") return null;
  const sameName = name.toLowerCase();
  const known = form.suppliers.find(
    (supplier) => supplier.name.trim().toLowerCase() === sameName,
  );
  if (known !== undefined) return known.id;
  // A supplier added on a save the app then refused is used again on the next try with the same
  // form, not added twice. A form that is read after that holds the supplier itself.
  const suppliers = newSuppliers.get(form) ?? new Map<string, NewSupplier>();
  newSuppliers.set(form, suppliers);
  const supplier: NewSupplier = suppliers.get(sameName) ?? {
    key: crypto.randomUUID(),
    id: null,
    maybeAddedAs: null,
  };
  suppliers.set(sameName, supplier);
  if (supplier.id !== null) return supplier.id;
  const sent = supplier.maybeAddedAs ?? name;
  const made = await beforeSave(async () => {
    try {
      return await api.addSupplier(propertyId, sent, supplier.key);
    } catch (error) {
      if (!surelyNotSaved(error)) supplier.maybeAddedAs = sent;
      // Only the Ledger's own refusal says that no earlier send had added the supplier at the moment
      // of the answer. After any other answer the name stays as it was first sent.
      else if (refusedByLedger(error)) supplier.maybeAddedAs = null;
      throw error;
    }
  });
  supplier.id = made;
  return made;
}

/** A supplier that is not in the form yet (DL-397). */
interface NewSupplier {
  /** Its own key, the same on every try. */
  key: string;
  /** Its id, when the server has answered that it is added. */
  id: string | null;
  /** The name as it was sent, after no clear answer: another spelling with the key is refused. */
  maybeAddedAs: string | null;
}

const newSuppliers = new WeakMap<SpendingForm, Map<string, NewSupplier>>();

export function SupplierField({
  id,
  label,
  form,
  value,
  onChange,
  required = false,
  error,
  language,
  mark = null,
}: {
  id: string;
  label: string;
  form: SpendingForm;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  error: string | null;
  language: Language;
  /** "AI read" when the AI filled it (Accountant AI, DL-281). */
  mark?: ReactNode;
}) {
  return (
    <div className="ui-field">
      <label htmlFor={id}>
        {label}
        {mark}
        {required && <span className="req">{lt(language, "required")}</span>}
      </label>
      <input
        aria-describedby={error === null ? undefined : `${id}-e`}
        aria-invalid={error !== null}
        autoComplete="off"
        id={id}
        list={`${id}-list`}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        value={value}
      />
      <datalist id={`${id}-list`}>
        {form.suppliers
          .filter(
            (supplier, at, all) =>
              all.findIndex(
                (other) =>
                  other.name.trim().toLowerCase() ===
                  supplier.name.trim().toLowerCase(),
              ) === at,
          )
          .map((supplier) => (
            <option key={supplier.id} value={supplier.name} />
          ))}
      </datalist>
      <FieldError id={`${id}-e`} text={error} />
    </div>
  );
}

export function AmountField({
  id,
  label,
  value,
  onChange,
  error,
  language,
  riel = false,
  help,
  mark = null,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  error: string | null;
  language: Language;
  riel?: boolean;
  help?: string;
  mark?: ReactNode;
}) {
  return (
    <div className="ui-field">
      <label htmlFor={id}>
        {label}
        {mark}
        <span className="req">{lt(language, "required")}</span>
      </label>
      <div className="ui-money">
        <span aria-hidden="true">{riel ? "៛" : "$"}</span>
        <input
          aria-describedby={
            [
              help === undefined ? "" : `${id}-h`,
              error === null ? "" : `${id}-e`,
            ]
              .filter(Boolean)
              .join(" ") || undefined
          }
          aria-invalid={error !== null}
          autoComplete="off"
          id={id}
          inputMode={riel ? "numeric" : "decimal"}
          onChange={(event) => {
            onChange(event.target.value);
          }}
          value={value}
        />
      </div>
      {help !== undefined && help !== "" && (
        <p aria-live="polite" className="ui-muted" id={`${id}-h`}>
          {help}
        </p>
      )}
      <FieldError id={`${id}-e`} text={error} />
    </div>
  );
}
