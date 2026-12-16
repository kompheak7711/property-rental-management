// R8 (DL-322): the form parts the Ledger pages share (Spending, Bank and cash, Fixed assets, Month
// end, Budget, Books check, Opening), moved word for word from SpendingPage.tsx.

import { type ReactNode, useState } from "react";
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

function failureText(language: Language, error: unknown): string {
  if (!surelyNotSaved(error)) return lt(language, "f_unknown");
  if (error.status === 403) return lt(language, "f_right");
  if (error.status === 404) return lt(language, "er_not_found");
  if ((error.status === 422 || error.status === 409) && error.detail !== null)
    return lt(language, "f_refused", error.detail);
  return lt(language, "f_failed");
}

export function addDays(day: string, days: number): string {
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  const moved = new Date(Date.UTC(year, month - 1, date + days));
  return moved.toISOString().slice(0, 10);
}

export function useBusy(language: Language): {
  busy: boolean;
  failure: string | null;
  /** A save got no clear answer, so this dialog must not send it again. True until it closes. */
  notKnown: boolean;
  run: <T>(work: () => Promise<T>, done: (value: T) => void) => void;
} {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [notKnown, setNotKnown] = useState(false);
  const run = <T,>(work: () => Promise<T>, done: (value: T) => void) => {
    setBusy(true);
    setFailure(null);
    work().then(
      (value) => {
        setBusy(false);
        done(value);
      },
      (error: unknown) => {
        setBusy(false);
        setFailure(failureText(language, error));
        if (!surelyNotSaved(error)) setNotKnown(true);
      },
    );
  };
  return { busy, failure, notKnown, run };
}

/** `useBusy` for a dialog whose save takes a key (DL-397): one key from when the dialog opens until
 * it closes, so every press in it sends the same one. */
export function useSave(language: Language): ReturnType<typeof useBusy> & {
  key: string;
  /** The send buttons are off. `notKnown` itself says that closing reads the page again. */
  sendOff: boolean;
} {
  const [key] = useState(() => crypto.randomUUID());
  const work = useBusy(language);
  return { ...work, key, sendOff: work.notKnown };
}

/** The codes of the Ledger's own refusals (`ledger_money_api.py`). The server gives them after it
 * looked for the key of the save and did not find it, so no earlier send with that key is saved
 * (DL-397). Any other code leaves it not known: a 401, a plain 403 and a 422 for a bad body come
 * before the server looks for the key, and a 404 can. `IDEMPOTENCY_KEY_REUSED` (409) must never be
 * in this list: it means that an earlier save with the key is stored. */
const LEDGER_REFUSALS: ReadonlySet<string> = new Set([
  "LEDGER_MONEY_REFUSED",
  "LEDGER_MONEY_INVALID",
  "LEDGER_MONEY_CONFLICT",
  "BILL_NEEDED",
  "BILL_PHOTO_NOT_FOUND",
  "BILL_REPEATED",
  "EXPENSE_OWNER_NOTE_NEEDED",
]);

function refusedByLedger(error: LedgerError): boolean {
  return error.code !== null && LEDGER_REFUSALS.has(error.code);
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
      // Only the Ledger's own refusal says that no earlier send added the supplier. After any other
      // answer the name stays as it was first sent.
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
