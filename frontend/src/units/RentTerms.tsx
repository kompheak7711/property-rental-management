// V1-061 (owner 29/10/2026, DL-110): the Unit's default Rent and the Services every new Lease of
// the Unit must have. A new Reservation or Lease starts at the default Rent; staff may agree more,
// and less needs a Manager or the Owner ("Lower Rent needs a Manager"). The required Services are
// ticked on New Lease and cannot be unticked ("Ticked and locked"). A Manager or the Owner changes
// both here; each change is kept in the Unit's History.

import { FormEvent, useEffect, useState } from "react";

import {
  type ServiceSetting,
  type ServiceSettingsApi,
  ServiceSettingsError,
  type ServiceType,
} from "../settings/serviceSettingsClient";
import { dayText, usdFromCents } from "../shell/format";
import { Icon } from "../shell/icons";
import { Dialog } from "../shell/ui";
import type { Language } from "../signInText";
import {
  type UnitApi,
  UnitConflictError,
  UnitInvalidError,
  type UnitResource,
} from "../unitClient";
import { centsOf } from "../payments/depositMoney";
import { type UnitTextKey, ut } from "./text";

export type RentTermsServicesApi = Pick<ServiceSettingsApi, "read">;

function serviceName(service: ServiceSetting, language: Language): string {
  return language === "km" && service.name_km !== null
    ? service.name_km
    : service.name_en;
}

/** The required Service on the card: its type and monthly rate, as "Trash $8.00 per month"
 * (owner 29/10/2026); the Service's own name when it has no type. A rate that starts later
 * says from when, and a Service with no rate says so. */
function serviceLine(
  service: ServiceSetting,
  types: readonly ServiceType[],
  language: Language,
): string {
  const type = types.find(
    (item) => item.service_type_id === service.service_type_id,
  );
  const name =
    type === undefined
      ? serviceName(service, language)
      : language === "km" && type.name_km !== null
        ? type.name_km
        : type.name_en;
  if (service.rate_today_usd_cents !== null)
    return ut(
      language,
      "rt_service_rate",
      name,
      usdFromCents(service.rate_today_usd_cents),
    );
  if (service.next_rate !== null)
    return ut(
      language,
      "rt_service_from",
      name,
      usdFromCents(service.next_rate.monthly_rate_usd_cents),
      dayText(service.next_rate.effective_date),
    );
  return ut(language, "rt_service_no_rate", name);
}

export interface ServicesRead {
  services: ServiceSetting[];
  types: ServiceType[];
}

/** T130: why the Services could not be read. Retry can help only after "failed". */
export type ServicesFailure = "failed" | "signed_out" | "no_right";

/** The Services themselves, why they could not be read, or null while reading. */
type ServicesShown = ServiceSetting[] | ServicesFailure | null;

function whyFailed(error: unknown): ServicesFailure {
  const status =
    error instanceof ServiceSettingsError ? error.status : undefined;
  if (status === 401) return "signed_out";
  return status === 403 ? "no_right" : "failed";
}

/** The Property's Services, read once and again when `attempt` changes; null while reading, and why
 * when they cannot be read. */
export function useServices(
  api: RentTermsServicesApi,
  propertyId: string,
  attempt = 0,
): ServicesRead | ServicesFailure | null {
  const [services, setServices] = useState<
    ServicesRead | ServicesFailure | null
  >(null);
  useEffect(() => {
    const run = { live: true };
    setServices(null);
    api
      .read(propertyId)
      .then((found) => {
        if (run.live)
          setServices({
            services: found.services,
            types: found.service_types,
          });
      })
      .catch((error: unknown) => {
        if (run.live) setServices(whyFailed(error));
      });
    return () => {
      run.live = false;
    };
  }, [api, attempt, propertyId]);
  return services;
}

export function RentTermsCard({
  language,
  unit,
  propertyId,
  servicesApi,
  unitApi,
  canManage,
  onOpen,
  onSaved,
  onConflict,
}: {
  language: Language;
  unit: UnitResource;
  propertyId: string;
  servicesApi: RentTermsServicesApi;
  unitApi: Pick<UnitApi, "setRentTerms">;
  canManage: boolean;
  onOpen: () => void;
  onSaved: (unit: UnitResource) => void;
  onConflict: () => void;
}) {
  const read = useServices(servicesApi, propertyId);
  const failed = typeof read === "string";
  const services = read === null || failed ? read : read.services;
  const types = read === null || failed ? [] : read.types;
  const [open, setOpen] = useState(false);
  const rent = unit.default_monthly_rent_usd_cents ?? null;
  const required = unit.required_service_ids ?? [];
  const names = Array.isArray(services)
    ? required.map(
        (id) => services.find((service) => service.service_id === id) ?? null,
      )
    : null;

  return (
    <section aria-labelledby="unit-rent-terms" className="ui-card">
      <div className="ui-chead">
        <h2 id="unit-rent-terms">{ut(language, "rt_title")}</h2>
        {canManage && (
          <button
            className="ui-btn"
            onClick={() => {
              onOpen();
              setOpen(true);
            }}
            type="button"
          >
            <Icon name="swap" />
            {ut(language, "rt_change")}
          </button>
        )}
      </div>
      <dl className="ui-kv">
        <dt>{ut(language, "rt_rent")}</dt>
        <dd className="ui-num" data-testid="unit-default-rent">
          {rent === null
            ? ut(language, "rt_none")
            : unit.rent_from_type === true
              ? ut(language, "rt_from_type", usdFromCents(rent))
              : usdFromCents(rent)}
        </dd>
        <dt>{ut(language, "rt_services")}</dt>
        <dd data-testid="unit-required-services">
          {required.length === 0
            ? ut(language, "rt_no_services")
            : names === null
              ? failed
                ? ut(language, "rt_services_count", required.length)
                : ut(language, "rt_loading")
              : names
                  .map((service) =>
                    service === null
                      ? ut(language, "rt_unknown_service")
                      : serviceLine(service, types, language),
                  )
                  .join(", ")}
        </dd>
      </dl>
      <p className="ui-small ui-muted">{ut(language, "rt_note")}</p>
      {open && (
        <RentTermsDialog
          api={unitApi}
          language={language}
          onClose={() => {
            setOpen(false);
          }}
          onConflict={() => {
            setOpen(false);
            onConflict();
          }}
          onSaved={(saved) => {
            setOpen(false);
            onSaved(saved);
          }}
          services={services}
          unit={unit}
        />
      )}
    </section>
  );
}

function RentTermsDialog({
  api,
  language,
  unit,
  services,
  onClose,
  onSaved,
  onConflict,
}: {
  api: Pick<UnitApi, "setRentTerms">;
  language: Language;
  unit: UnitResource;
  services: ServicesShown;
  onClose: () => void;
  onSaved: (unit: UnitResource) => void;
  onConflict: () => void;
}) {
  const first = unit.default_monthly_rent_usd_cents ?? null;
  const [rent, setRent] = useState(
    first === null ? "" : (first / 100).toFixed(2),
  );
  const [chosen, setChosen] = useState<Set<string>>(
    new Set(unit.required_service_ids ?? []),
  );
  // DL-253: the Unit uses its Unit Type price; the Rent box is then not used.
  const [fromType, setFromType] = useState(unit.rent_from_type === true);
  const [rentProblem, setRentProblem] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ready = Array.isArray(services);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !ready) return;
    const cents = fromType ? first : rentCents(rent);
    if (cents === "wrong") {
      setRentProblem(ut(language, "rt_err_rent"));
      return;
    }
    setRentProblem(null);
    if (chosen.size > 20) {
      setProblem(ut(language, "rt_err_many"));
      return;
    }
    setBusy(true);
    setProblem(null);
    void api
      .setRentTerms(unit, {
        default_monthly_rent_usd_cents: cents,
        required_service_ids: [...chosen],
        ...(fromType ? { uses_type_price: true } : {}),
      })
      .then(onSaved)
      .catch((error: unknown) => {
        setBusy(false);
        if (error instanceof UnitConflictError) {
          onConflict();
          return;
        }
        setProblem(
          ut(
            language,
            error instanceof UnitInvalidError ? "invalid" : "not_saved",
          ),
        );
      });
  }

  return (
    <Dialog
      busy={busy}
      closeLabel={ut(language, "cancel")}
      onClose={onClose}
      onSubmit={submit}
      submitLabel={ut(language, "save")}
      title={`${ut(language, "rt_title")} · ${unit.unit_number}`}
    >
      <label className="ui-chk">
        <input
          checked={fromType}
          onChange={(event) => {
            setFromType(event.currentTarget.checked);
            setRentProblem(null);
          }}
          type="checkbox"
        />
        <span>{ut(language, "rt_use_type")}</span>
      </label>
      <p className="ui-small ui-muted">{ut(language, "rt_use_type_help")}</p>
      <RentTermsFields
        rentLocked={fromType}
        chosen={chosen}
        language={language}
        onChosen={setChosen}
        onRent={setRent}
        rent={rent}
        rentProblem={rentProblem}
        services={services}
      />
      <p className="ui-small ui-muted">{ut(language, "rt_dialog_note")}</p>
      {problem !== null && (
        <p className="ui-error" role="alert">
          <Icon name="alert" small />
          <span>{problem}</span>
        </p>
      )}
    </Dialog>
  );
}

/** T130 (UX-45): what New Unit, which can save without the Services, and Rent and Services of one
 * Unit, which cannot, say when the Services are missing. */
const SERVICES_WORDS: Record<
  ServicesFailure,
  { newUnit: UnitTextKey; oneUnit: UnitTextKey }
> = {
  failed: { newUnit: "rt_services_later", oneUnit: "rt_services_failed" },
  signed_out: {
    newUnit: "rt_services_signed_out",
    oneUnit: "rt_services_signed_out",
  },
  no_right: { newUnit: "rt_services_no_right", oneUnit: "rt_services_needed" },
};

/** The default Rent box and the required Services ticks, shared by New Unit and Change. */
export function RentTermsFields({
  language,
  rent,
  onRent,
  chosen,
  onChosen,
  services,
  rentProblem,
  rentLocked = false,
  onRetry,
}: {
  language: Language;
  /** DL-253: the Unit uses its Unit Type price, so the Rent box cannot be typed in. */
  rentLocked?: boolean;
  rent: string;
  onRent: (rent: string) => void;
  chosen: ReadonlySet<string>;
  onChosen: (chosen: Set<string>) => void;
  services: ServicesShown;
  rentProblem: string | null;
  /** T130: reads the Services again; only for New Unit, which can save without them. Null once this
   * window sends nothing more, so choosing a Service would do nothing. */
  onRetry?: (() => void) | null;
}) {
  const ready = Array.isArray(services);
  const failure = typeof services === "string" ? services : null;
  return (
    <>
      <div className="ui-field">
        <label htmlFor="unit-rent-default">{ut(language, "rt_rent")}</label>
        <input
          aria-invalid={rentProblem !== null}
          disabled={rentLocked}
          id="unit-rent-default"
          inputMode="decimal"
          onChange={(event) => {
            onRent(event.currentTarget.value);
          }}
          value={rent}
        />
        <p className="help">{ut(language, "rt_rent_help")}</p>
        {rentProblem !== null && (
          <p className="ui-error" role="alert">
            <Icon name="alert" small />
            <span>{rentProblem}</span>
          </p>
        )}
      </div>
      <fieldset className="ui-radios" tabIndex={-1}>
        <legend>{ut(language, "rt_services")}</legend>
        {services === null && (
          <p className="ui-small ui-muted" role="status">
            {ut(language, "rt_loading")}
          </p>
        )}
        {failure !== null && onRetry === undefined && (
          <p className="ui-small" role="status">
            {ut(language, SERVICES_WORDS[failure].oneUnit)}
          </p>
        )}
        {failure !== null && onRetry !== undefined && (
          <div className="ui-notice warn" role="status">
            <Icon name="alert" />
            <p>
              {ut(
                language,
                onRetry === null
                  ? "rt_services_missing"
                  : SERVICES_WORDS[failure].newUnit,
              )}
            </p>
            {onRetry !== null && failure === "failed" && (
              <button
                className="ui-btn"
                onClick={(event) => {
                  // Retry goes away while it reads, so the group takes the focus (UX-42).
                  event.currentTarget.closest("fieldset")?.focus();
                  onRetry();
                }}
                type="button"
              >
                {ut(language, "retry")}
              </button>
            )}
          </div>
        )}
        {ready && services.length === 0 && (
          <p className="ui-small ui-muted">
            {ut(language, "rt_no_property_services")}
          </p>
        )}
        {ready &&
          services.map((service) => (
            <label className="ui-chk" key={service.service_id}>
              <input
                checked={chosen.has(service.service_id)}
                onChange={(event) => {
                  const next = new Set(chosen);
                  if (event.currentTarget.checked) next.add(service.service_id);
                  else next.delete(service.service_id);
                  onChosen(next);
                }}
                type="checkbox"
              />
              <span>{serviceName(service, language)}</span>
            </label>
          ))}
      </fieldset>
    </>
  );
}

/** The Rent box's cents, or "wrong" when it is not an amount; a blank box is no default. */
export function rentCents(rent: string): number | null | "wrong" {
  if (rent.trim() === "") return null;
  return centsOf(rent) ?? "wrong";
}
