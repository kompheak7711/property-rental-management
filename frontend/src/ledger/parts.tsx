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
  const key = name.toLowerCase();
  const known = form.suppliers.find(
    (supplier) => supplier.name.trim().toLowerCase() === key,
  );
  if (known !== undefined) return known.id;
  // A supplier added on a save the app then refused is used again on the next try with the same
  // form, not added twice. A form that is read after that holds the supplier itself.
  const added = addedSuppliers.get(form) ?? new Map<string, string>();
  addedSuppliers.set(form, added);
  const again = added.get(key);
  if (again !== undefined) return again;
  const made = await beforeSave(() => api.addSupplier(propertyId, name));
  added.set(key, made);
  return made;
}

const addedSuppliers = new WeakMap<SpendingForm, Map<string, string>>();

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
