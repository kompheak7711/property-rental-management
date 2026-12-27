// V1-058 R2: New Unit, Update Unit and Change status (DESIGN.md "Units (round 2)"; owner
// 2026-10-24 19:24: the Unit number is fixed, the Unit Type comes from the Settings list).

import { FormEvent, useState } from "react";

import {
  type Building,
  type BuildingApi,
  BuildingChangedError,
  BuildingRefusedError,
  BuildingRequestError,
  buildingName,
} from "../buildingClient";
import type { Language } from "../signInText";
import {
  type BuildingsRead,
  newUnitWords,
  useBuildingBox,
} from "../shell/buildingChoice";
import { Icon } from "../shell/icons";
import { Dialog } from "../shell/ui";
import {
  UnitApi,
  UnitConflictError,
  UnitDetails,
  UnitInUseError,
  UnitInvalidError,
  UnitRequestError,
  UnitResource,
  UnitSetupItem,
  UnitSetupLists,
  UnitStatus,
  UnitUnavailableError,
} from "../unitClient";
import { ForRentField, isForRent, isInUse } from "./ForRent";
import {
  RentTermsFields,
  type RentTermsServicesApi,
  rentCents,
  useServices,
} from "./RentTerms";
import { type UnitTextKey, ut } from "./text";

function text(data: FormData, name: string): string {
  const value = data.get(name);
  return typeof value === "string" ? value.trim() : "";
}

function itemLabel(item: UnitSetupItem, language: Language): string {
  return language === "km" && item.name_km !== null
    ? item.name_km
    : item.name_en;
}

// The items a form may pick: those not removed, plus the one the Unit already uses.
function choices(items: UnitSetupItem[], current?: string | null) {
  return items.filter((item) => !item.removed || item.item_id === current);
}

// V1.1 (DL-115 (I)): Bedrooms, Bathrooms, Kitchen and the Room features are no longer asked;
// the Unit page's features list says them. An update leaves the old values as they were.
function detailsFrom(
  data: FormData,
): Pick<UnitDetails, "size_square_metres" | "view_item_id" | "notes"> {
  const size = text(data, "size");
  return {
    size_square_metres: size === "" ? null : Number(size).toFixed(2),
    view_item_id: text(data, "view") || null,
    notes: text(data, "notes") || null,
  };
}

/** Closes the window; the page reads the Unit again. It says `said`, and `onceRead` after the read.
 * `current` is the newest Unit that the server sent, when the page does not have it yet. */
type OnReadAgain = (
  said: UnitTextKey,
  onceRead: UnitTextKey,
  current?: UnitResource,
) => void;

const mayBeSaved = (error: unknown) =>
  error instanceof UnitRequestError && error.mayBeSaved;

function refusal(error: unknown): UnitTextKey {
  if (error instanceof UnitInvalidError) return "invalid";
  if (error instanceof UnitConflictError) return "conflict";
  if (error instanceof UnitInUseError) return "fr_in_use";
  if (error instanceof UnitUnavailableError)
    return error.status === 401 ? "sign_in_ended" : "not_allowed";
  return "not_saved";
}

/** Why a save did not go through; `check` says what to do when it may be saved (UX-45). */
function failure(
  language: Language,
  error: unknown,
  check: "check_reload" | "check_cancel",
  half = false,
): string {
  const say = (...keys: UnitTextKey[]) =>
    keys.map((key) => ut(language, key)).join(" ");
  if (mayBeSaved(error)) return say(half ? "half_unknown" : "not_clear", check);
  const why = refusal(error);
  if (!half) return say(why);
  return why === "not_saved" ? say("half_refused") : say("half_refused", why);
}

function Problem({ message }: { message: string | null }) {
  if (message === null) return null;
  return (
    <p className="ui-error" role="alert">
      <Icon name="alert" small />
      <span>{message}</span>
    </p>
  );
}

function FloorField({
  language,
  lists,
  current,
  missing,
}: {
  language: Language;
  lists: UnitSetupLists;
  current: string | null;
  missing: boolean;
}) {
  return (
    <div className="ui-field">
      <label htmlFor="unit-floor">
        {ut(language, "floor")}
        <span className="req">{ut(language, "required")}</span>
      </label>
      <select
        aria-invalid={missing}
        defaultValue={current ?? ""}
        id="unit-floor"
        name="floor"
      >
        <option value="">{ut(language, "pick_floor")}</option>
        {choices(lists.lists.FLOOR, current).map((item) => (
          <option key={item.item_id} value={item.item_id}>
            {itemLabel(item, language)}
          </option>
        ))}
      </select>
      {missing && <Problem message={ut(language, "floor_req")} />}
    </div>
  );
}

function DetailFields({
  language,
  lists,
  unit,
}: {
  language: Language;
  lists: UnitSetupLists;
  unit: UnitResource | null;
}) {
  const optionalSelect = (
    kind: "VIEW",
    name: "view",
    current: string | null,
  ) => (
    <div className="ui-field">
      <label htmlFor={`unit-${name}`}>{ut(language, name)}</label>
      <select defaultValue={current ?? ""} id={`unit-${name}`} name={name}>
        <option value="">{ut(language, "not_recorded")}</option>
        {choices(lists.lists[kind], current).map((item) => (
          <option key={item.item_id} value={item.item_id}>
            {itemLabel(item, language)}
          </option>
        ))}
      </select>
    </div>
  );
  const types = lists.lists.UNIT_TYPE.filter(
    (item) => !item.removed || item.code === unit?.unit_type,
  );
  return (
    <>
      <div className="ui-row2">
        <div className="ui-field">
          <label htmlFor="unit-type">{ut(language, "type")}</label>
          <select
            defaultValue={unit?.unit_type ?? types[0]?.code}
            id="unit-type"
            name="type"
          >
            {types.map((item) => (
              <option key={item.item_id} value={item.code}>
                {itemLabel(item, language)}
              </option>
            ))}
          </select>
        </div>
        <div className="ui-field">
          <label htmlFor="unit-size">{ut(language, "size")} (m²)</label>
          <input
            defaultValue={unit?.size_square_metres ?? ""}
            id="unit-size"
            inputMode="decimal"
            max="10000"
            min="0.01"
            name="size"
            step="0.01"
            type="number"
          />
        </div>
      </div>
      {optionalSelect("VIEW", "view", unit?.view_item_id ?? null)}
      <div className="ui-field">
        <label htmlFor="unit-notes">{ut(language, "notes")}</label>
        <textarea
          defaultValue={unit?.notes ?? ""}
          id="unit-notes"
          maxLength={2000}
          name="notes"
          rows={3}
        />
      </div>
    </>
  );
}

/** New Unit: the number and floor are required; the Unit starts as Vacant. */
export function NewUnitDialog({
  api,
  servicesApi,
  language,
  lists,
  propertyId,
  onClose,
  onCreated,
  buildings,
  buildingApi,
  preferredBuildingId = null,
}: {
  api: UnitApi;
  servicesApi: RentTermsServicesApi;
  language: Language;
  lists: UnitSetupLists;
  propertyId: string;
  onClose: () => void;
  onCreated: (unit: UnitResource) => void;
  /** DL-250: the buildings not removed, none with one building. */
  buildings: BuildingsRead;
  /** Left out: the person may not choose the building. */
  buildingApi?: Pick<BuildingApi, "moveUnit">;
  /** DL-250 step 3: the building chosen in the side menu starts in the Building box. */
  preferredBuildingId?: string | null;
}) {
  const first = buildings.buildings[0]?.building_id ?? null;
  const { building, ...box } = useBuildingBox(
    language,
    "unit-building",
    buildingApi === undefined ? { ...buildings, buildings: [] } : buildings,
    preferredBuildingId ?? first,
  );
  // V1-061 (owner 29/10/2026): the default Rent and the required Services are set here too, saved
  // right after the Unit with the same Change command the Unit page uses.
  const read = useServices(servicesApi, propertyId);
  const services = read === null || read === "failed" ? read : read.services;
  const [rent, setRent] = useState("");
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [rentProblem, setRentProblem] = useState<string | null>(null);
  // V1.1 rework part 1 (owner 02/11/2026): For rent is chosen on New Unit too.
  const [forRent, setForRent] = useState(true);
  // The Unit is saved but its Rent and Services were not; the next press only closes.
  const [saved, setSaved] = useState<UnitResource | null>(null);
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState<{ no: boolean; floor: boolean }>({
    no: false,
    floor: false,
  });
  const [problem, setProblem] = useState<string | null>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saved !== null) {
      onCreated(saved);
      return;
    }
    const form = event.currentTarget;
    const data = new FormData(form);
    // Unit numbers are kept in capitals, as in the mock-up (U107).
    const unitNumber = text(data, "number").toUpperCase();
    const floor = text(data, "floor");
    const blanks = { no: unitNumber === "", floor: floor === "" };
    setMissing(blanks);
    box.setAsked(true);
    if (blanks.no || blanks.floor) {
      form
        .querySelector<HTMLElement>(blanks.no ? "#unit-number" : "#unit-floor")
        ?.focus();
      return;
    }
    if (box.missing) {
      form.querySelector<HTMLElement>("#unit-building")?.focus();
      return;
    }
    const cents = rentCents(rent);
    setRentProblem(cents === "wrong" ? ut(language, "rt_err_rent") : null);
    if (cents === "wrong") {
      form.querySelector<HTMLElement>("#unit-rent-default")?.focus();
      return;
    }
    if (chosen.size > 20) {
      setProblem(ut(language, "rt_err_many"));
      return;
    }
    setBusy(true);
    setProblem(null);
    void api
      .create(propertyId, {
        unit_number: unitNumber,
        floor_item_id: floor,
        unit_type: text(data, "type"),
        status: "VACANT",
        ...detailsFrom(data),
      })
      .then(
        (created) => {
          // DL-250: a new Unit goes into the first building; another chosen building is set
          // right after it is saved, while the Unit has no renting history yet.
          const placed: Promise<UnitResource | null> =
            buildingApi === undefined ||
            building === null ||
            building === (created.building_id ?? first)
              ? Promise.resolve(created)
              : buildingApi
                  .moveUnit(created, building, "Building chosen on New Unit")
                  .then(
                    (place): UnitResource => ({
                      ...created,
                      building_id: place.building_id,
                      version: place.version,
                    }),
                  )
                  .catch((error: unknown) => {
                    const home = buildings.buildings.find(
                      (item) => item.building_id === created.building_id,
                    );
                    const no = created.unit_number;
                    setSaved(created);
                    // With no clear answer the Unit may be moved (UX-45).
                    setProblem(
                      error instanceof BuildingRequestError
                        ? newUnitWords(language, "new_not_known", no)
                        : ut(
                            language,
                            "bl_new_not_moved",
                            no,
                            home === undefined
                              ? newUnitWords(language, "new_first")
                              : buildingName(language, home),
                          ),
                    );
                    setBusy(false);
                    return null;
                  });
          // A Unit not for rent is set so right after it is saved, before its Rent terms.
          const marked = placed.then((current) =>
            current === null || forRent
              ? current
              : api.setForRent(current, false).catch(() => {
                  setSaved(current);
                  setProblem(
                    ut(language, "fr_new_not_saved", current.unit_number),
                  );
                  setBusy(false);
                  return null;
                }),
          );
          void marked.then((unit) => {
            if (unit === null) return;
            if (cents === null && chosen.size === 0) {
              onCreated(unit);
              return;
            }
            api
              .setRentTerms(unit, {
                default_monthly_rent_usd_cents: cents,
                required_service_ids: [...chosen],
              })
              .then(onCreated)
              .catch(() => {
                setSaved(unit);
                setProblem(ut(language, "rt_new_not_saved", unit.unit_number));
                setBusy(false);
              });
          });
        },
        (error: unknown) => {
          setProblem(failure(language, error, "check_reload"));
          setBusy(false);
        },
      );
  }

  return (
    <Dialog
      busy={busy}
      closeLabel={ut(language, "cancel")}
      onClose={onClose}
      onSubmit={submit}
      submitLabel={ut(language, saved === null ? "save" : "ok")}
      title={ut(language, "new_unit")}
    >
      <div className="ui-row2">
        <div className="ui-field">
          <label htmlFor="unit-number">
            {ut(language, "unit_no")}
            <span className="req">{ut(language, "required")}</span>
          </label>
          <input
            aria-invalid={missing.no}
            autoComplete="off"
            className="ui-num"
            id="unit-number"
            maxLength={100}
            name="number"
            placeholder="U107"
          />
          {missing.no && <Problem message={ut(language, "no_req")} />}
        </div>
        <FloorField
          current={null}
          language={language}
          lists={lists}
          missing={missing.floor}
        />
      </div>
      {box.field}
      {buildingApi === undefined && first !== null && (
        <div className="ui-notice" role="note">
          <Icon name="info" />
          <p>{newUnitWords(language, "new_no_choice")}</p>
        </div>
      )}
      <DetailFields language={language} lists={lists} unit={null} />
      <ForRentField language={language} onChange={setForRent} value={forRent} />
      <RentTermsFields
        chosen={chosen}
        language={language}
        onChosen={setChosen}
        onRent={setRent}
        rent={rent}
        rentProblem={rentProblem}
        services={services}
      />
      <p className="ui-small ui-muted">{ut(language, "new_note")}</p>
      <Problem message={problem} />
    </Dialog>
  );
}

/** Update Unit: every detail except the Unit number, which cannot change. */
export function UpdateUnitDialog({
  api,
  language,
  lists,
  unit,
  onClose,
  onSaved,
  onReadAgain,
}: {
  api: UnitApi;
  language: Language;
  lists: UnitSetupLists;
  unit: UnitResource;
  onClose: () => void;
  onSaved: (unit: UnitResource) => void;
  onReadAgain: OnReadAgain;
}) {
  const [busy, setBusy] = useState(false);
  const [missingFloor, setMissingFloor] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // For rent is saved, but not the other changes: the next press goes on from this Unit.
  const [marked, setMarked] = useState<UnitResource | null>(null);
  // What the page says when the window is closed now; null when nothing is or may be saved.
  const [left, setLeft] = useState<UnitTextKey | null>(null);
  // V1.1 rework part 1 (owner 02/11/2026): For rent can be changed here too.
  const [forRent, setForRent] = useState(isForRent(unit));

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const floor = text(data, "floor");
    setMissingFloor(floor === "");
    if (floor === "") {
      form.querySelector<HTMLElement>("#unit-floor")?.focus();
      return;
    }
    setBusy(true);
    setProblem(null);
    // For rent goes first: a Unit in use for renting refuses it and nothing is saved.
    let current = marked ?? unit;
    let half = false;
    const first =
      forRent === isForRent(current)
        ? Promise.resolve(current)
        : api.setForRent(current, forRent);
    void first
      .then((ready) => {
        current = ready;
        half = ready !== unit;
        if (half) setMarked(ready);
        return api.update(ready, {
          floor_item_id: floor,
          unit_type: text(data, "type"),
          ...detailsFrom(data),
        });
      })
      .then(onSaved)
      .catch((error: unknown) => {
        setBusy(false);
        if (error instanceof UnitConflictError) {
          onReadAgain(
            half ? "half_refused" : "af_refused",
            "conflict",
            current,
          );
          return;
        }
        if (mayBeSaved(error)) setLeft(half ? "half_unknown" : "af_unknown");
        else setLeft(current === unit ? null : "half_refused");
        setProblem(failure(language, error, "check_cancel", half));
      });
  }

  return (
    <Dialog
      busy={busy}
      closeLabel={ut(language, "cancel")}
      onClose={() => {
        if (left === null) onClose();
        else onReadAgain(left, "af_now", marked ?? unit);
      }}
      onSubmit={submit}
      submitLabel={ut(language, "save")}
      submitOff={left === "af_unknown" || left === "half_unknown"}
      title={`${ut(language, "update_unit")} · ${unit.unit_number}`}
    >
      <FloorField
        current={unit.floor_item_id}
        language={language}
        lists={lists}
        missing={missingFloor}
      />
      <DetailFields language={language} lists={lists} unit={unit} />
      <ForRentField
        language={language}
        locked={isInUse(unit)}
        onChange={setForRent}
        value={forRent}
      />
      <p className="ui-small ui-muted">{ut(language, "edit_note")}</p>
      <Problem message={problem} />
    </Dialog>
  );
}

const STATUS_CHOICES: UnitStatus[] = [
  "VACANT",
  "CLEANING",
  "UNDER_MAINTENANCE",
  "OUT_OF_SERVICE",
];

/**
 * Change status with a reason, which goes into the Unit's History. Occupied, Reserved and Short
 * stay are worked out from the Unit's records (C2, DL-241); staff set only its condition, and a
 * Unit with a signed Lease or an active Reservation cannot be changed here.
 */
export function ChangeStatusDialog({
  api,
  language,
  unit,
  blocked,
  onClose,
  onSaved,
  onReadAgain,
}: {
  api: UnitApi;
  language: Language;
  unit: UnitResource;
  blocked: "lease" | "reservation" | null;
  onClose: () => void;
  onSaved: (unit: UnitResource) => void;
  onReadAgain: OnReadAgain;
}) {
  const [busy, setBusy] = useState(false);
  const [unclear, setUnclear] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [reasonMissing, setReasonMissing] = useState(false);
  const title = `${ut(language, "change_status")} · ${unit.unit_number}`;

  if (blocked !== null) {
    return (
      <Dialog closeLabel={ut(language, "ok")} onClose={onClose} title={title}>
        <div className="ui-notice">
          <Icon name="info" />
          <p>
            {ut(
              language,
              blocked === "lease" ? "blocked_lease" : "blocked_res",
            )}
          </p>
        </div>
      </Dialog>
    );
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const status = text(data, "status") as UnitStatus;
    const reason = text(data, "reason");
    setReasonMissing(reason === "");
    if (
      status === (unit.condition ?? unit.status) ||
      !STATUS_CHOICES.includes(status)
    ) {
      setProblem(ut(language, "same_status"));
      return;
    }
    if (reason === "") {
      setProblem(null);
      form.querySelector<HTMLElement>("#status-reason")?.focus();
      return;
    }
    setBusy(true);
    setProblem(null);
    void api
      .update(unit, { status, reason })
      .then(onSaved)
      .catch((error: unknown) => {
        setProblem(failure(language, error, "check_cancel"));
        setUnclear(mayBeSaved(error));
        setBusy(false);
        if (error instanceof UnitConflictError)
          onReadAgain("af_refused", "conflict");
      });
  }

  return (
    <Dialog
      busy={busy}
      closeLabel={ut(language, "cancel")}
      onClose={() => {
        if (unclear) onReadAgain("af_unknown", "af_now");
        else onClose();
      }}
      onSubmit={submit}
      submitLabel={ut(language, "save")}
      submitOff={unclear}
      title={title}
    >
      <fieldset className="ui-radios">
        <legend>{ut(language, "new_status")}</legend>
        {STATUS_CHOICES.map((status) => (
          <label className="ui-chk" key={status}>
            <input
              defaultChecked={(unit.condition ?? unit.status) === status}
              name="status"
              type="radio"
              value={status}
            />
            <span>{ut(language, `s_${status}`)}</span>
          </label>
        ))}
      </fieldset>
      <div className="ui-field">
        <label htmlFor="status-reason">
          {ut(language, "reason")}
          <span className="req">{ut(language, "required")}</span>
        </label>
        <input
          aria-invalid={reasonMissing}
          autoComplete="off"
          id="status-reason"
          maxLength={500}
          name="reason"
        />
        {reasonMissing && <Problem message={ut(language, "reason_req")} />}
      </div>
      <p className="ui-small ui-muted">{ut(language, "status_note")}</p>
      <Problem message={problem} />
    </Dialog>
  );
}

/** DL-250: Change building, for a Unit that has never had a Lease, Reservation or short stay. */
export function ChangeBuildingDialog({
  language,
  unit,
  buildings,
  buildingApi,
  onClose,
  onMoved,
  onConflict,
}: {
  language: Language;
  unit: UnitResource;
  buildings: Building[];
  buildingApi: Pick<BuildingApi, "moveUnit">;
  onClose: () => void;
  onMoved: (unit: UnitResource, building: Building) => void;
  onConflict: () => void;
}) {
  const others = buildings.filter(
    (item) => item.building_id !== unit.building_id,
  );
  const [busy, setBusy] = useState(false);
  const [missingReason, setMissingReason] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const chosen = others.find(
      (item) => item.building_id === text(data, "building"),
    );
    const reason = text(data, "reason");
    setMissingReason(reason === "");
    if (reason === "") {
      form.querySelector<HTMLElement>("#unit-building-reason")?.focus();
      return;
    }
    if (chosen === undefined) return;
    setBusy(true);
    setProblem(null);
    buildingApi
      .moveUnit(unit, chosen.building_id, reason)
      .then((place) => {
        onMoved(
          { ...unit, building_id: place.building_id, version: place.version },
          chosen,
        );
      })
      .catch((error: unknown) => {
        setBusy(false);
        if (error instanceof BuildingRefusedError) {
          setProblem(ut(language, "bl_history"));
        } else if (error instanceof BuildingChangedError) {
          setProblem(ut(language, "conflict"));
          onConflict();
        } else {
          setProblem(ut(language, "bl_failed"));
        }
      });
  }

  return (
    <Dialog
      busy={busy}
      closeLabel={ut(language, "cancel")}
      onClose={onClose}
      onSubmit={submit}
      submitLabel={ut(language, "save")}
      title={`${ut(language, "bl_change")} · ${unit.unit_number}`}
    >
      <div className="ui-field">
        <label htmlFor="unit-building-to">{ut(language, "building")}</label>
        <select
          defaultValue={others[0]?.building_id}
          id="unit-building-to"
          name="building"
        >
          {others.map((item) => (
            <option key={item.building_id} value={item.building_id}>
              {buildingName(language, item)}
            </option>
          ))}
        </select>
      </div>
      <div className="ui-field">
        <label htmlFor="unit-building-reason">
          {ut(language, "reason")}
          <span className="req">{ut(language, "required")}</span>
        </label>
        <input
          aria-invalid={missingReason}
          autoComplete="off"
          id="unit-building-reason"
          maxLength={500}
          name="reason"
        />
        {missingReason && <Problem message={ut(language, "reason_req")} />}
      </div>
      <p className="ui-small ui-muted">{ut(language, "bl_move_note")}</p>
      <Problem message={problem} />
    </Dialog>
  );
}
