// Front desk AI step 6 (DL-280, mock-up phase 4 "Administration · Settings · Front desk AI"): the
// Owner's settings tab. Three cards: the settings (on or off, the monthly cost limit, answers per
// person per day, the days the AI remembers, the months chats are kept), the office days shared
// with the Tenant helper, and the photos of each Unit type. Only the Owner
// (front_desk_ai.manage) sees the tab; the server checks it again. Each change needs a reason;
// the settings and the office days are saved with the version read (412 if someone saved first).

import {
  type FormEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import { centsFromText, usdText } from "../aimanager/aiManagerClient";
import { FieldError } from "../settings/BusinessTab";
import { Icon } from "../shell/icons";
import { Dialog } from "../shell/ui";
import type { Language } from "../signInText";
import {
  type FrontDeskAiApi,
  type FrontDeskAiCard as Card,
  FrontDeskChangedError,
  FrontDeskForbiddenError,
  FrontDeskInvalidError,
  type OfficeDays,
  PHOTO_MAX_BYTES,
  photoType,
  type UnitTypePhotos,
  unitPhotoUrl,
} from "./frontDeskAiClient";
import { type DeskTextKey, fdt } from "./text";

/** A whole number from `low` to `high`, else null. */
export function wholeFromText(
  text: string,
  low: number,
  high: number,
): number | null {
  if (!/^\s*\d{1,4}\s*$/.test(text)) return null;
  const value = Number(text.trim());
  return value >= low && value <= high ? value : null;
}

type LoadState = "loading" | "ready" | "failed" | "forbidden";

function Status({
  language,
  state,
  onRetry,
}: {
  language: Language;
  state: LoadState;
  onRetry: () => void;
}) {
  if (state === "forbidden") {
    return (
      <div className="ui-notice warn" role="status">
        <Icon name="alert" />
        <p>{fdt(language, "fd_forbidden")}</p>
      </div>
    );
  }
  if (state === "failed") {
    return (
      <div className="ui-notice warn" role="status">
        <Icon name="alert" />
        <p>{fdt(language, "fd_failed")}</p>
        <button className="ui-btn" onClick={onRetry} type="button">
          {fdt(language, "fd_retry")}
        </button>
      </div>
    );
  }
  return (
    <p className="ui-muted" role="status">
      {fdt(language, "fd_loading")}
    </p>
  );
}

function ReasonField({
  id,
  language,
  value,
  error,
  onChange,
}: {
  id: string;
  language: Language;
  value: string;
  error: string | undefined;
  onChange: (value: string) => void;
}) {
  return (
    <div className="ui-field">
      <label htmlFor={id}>
        {fdt(language, "fd_reason")}
        <span className="req">{fdt(language, "fd_required")}</span>
      </label>
      <input
        aria-describedby={error === undefined ? undefined : `${id}-e`}
        aria-invalid={error !== undefined}
        autoComplete="off"
        id={id}
        maxLength={500}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        value={value}
      />
      <FieldError id={`${id}-e`} text={error ?? null} />
    </div>
  );
}

// ---------------------------------------------------------------- settings

interface Draft {
  enabled: boolean;
  limit: string;
  perDay: string;
  memory: string;
  keep: string;
  reason: string;
}

function draftOf(card: Card): Draft {
  return {
    enabled: card.enabled,
    limit: usdText(card.monthly_limit_usd_cents).slice(1).replace(/,/g, ""),
    perDay: String(card.daily_answers_per_person),
    memory: String(card.memory_days),
    keep: String(card.keep_months),
    reason: "",
  };
}

type FieldErrors = Partial<
  Record<"limit" | "perDay" | "memory" | "keep" | "reason", string>
>;

const NUMBER_FIELDS: readonly {
  key: "perDay" | "memory" | "keep";
  id: string;
  label: DeskTextKey;
  help: DeskTextKey;
}[] = [
  {
    key: "perDay",
    id: "fd-per-day",
    label: "fd_per_day",
    help: "fd_per_day_help",
  },
  {
    key: "memory",
    id: "fd-memory",
    label: "fd_memory",
    help: "fd_memory_help",
  },
  { key: "keep", id: "fd-keep", label: "fd_keep", help: "fd_keep_help" },
];

export function FrontDeskAiSettingsCard({
  api,
  language,
  propertyId,
  active,
}: {
  api: FrontDeskAiApi;
  language: Language;
  propertyId: string;
  active: boolean;
}) {
  const [card, setCard] = useState<Card | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [state, setState] = useState<LoadState>("loading");
  const [problem, setProblem] = useState<string | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setState("loading");
    try {
      const found = await api.read(propertyId);
      setCard(found);
      setDraft(draftOf(found));
      setState("ready");
    } catch (error) {
      setState(
        error instanceof FrontDeskForbiddenError ? "forbidden" : "failed",
      );
    }
  }, [api, propertyId]);

  useEffect(() => {
    if (active && propertyId !== "") void load();
  }, [active, propertyId, load]);

  function change(patch: Partial<Draft>) {
    setDraft((current) =>
      current === null ? current : { ...current, ...patch },
    );
    setSaved(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (card === null || draft === null) return;
    const limit = centsFromText(draft.limit);
    const perDay = wholeFromText(draft.perDay, 1, 200);
    const memory = wholeFromText(draft.memory, 1, 30);
    const keep = wholeFromText(draft.keep, 1, 60);
    // Every wrong field is marked at once, next to the field (screen checklist rule 13i).
    const found: FieldErrors = {};
    if (limit === null || limit > 100_000) {
      found.limit = fdt(language, "fd_bad_money");
    }
    if (perDay === null) found.perDay = fdt(language, "fd_bad_count");
    if (memory === null) found.memory = fdt(language, "fd_bad_days");
    if (keep === null) found.keep = fdt(language, "fd_bad_months");
    if (draft.reason.trim() === "") {
      found.reason = fdt(language, "fd_need_reason");
    }
    setErrors(found);
    setProblem(null);
    if (
      Object.keys(found).length > 0 ||
      limit === null ||
      perDay === null ||
      memory === null ||
      keep === null
    ) {
      return;
    }
    setBusy(true);
    try {
      const next = await api.save(propertyId, card.version, {
        enabled: draft.enabled,
        monthly_limit_usd_cents: limit,
        daily_answers_per_person: perDay,
        memory_days: memory,
        keep_months: keep,
        reason: draft.reason.trim(),
      });
      setCard(next);
      setDraft(draftOf(next));
      setSaved(true);
    } catch (error) {
      if (error instanceof FrontDeskChangedError) {
        setProblem(fdt(language, "fd_changed"));
        try {
          const latest = await api.read(propertyId);
          setCard(latest);
          setDraft({ ...draftOf(latest), reason: draft.reason });
        } catch {
          setState("failed");
        }
      } else if (error instanceof FrontDeskInvalidError) {
        setProblem(fdt(language, "fd_invalid"));
      } else {
        setProblem(fdt(language, "fd_failed"));
      }
    } finally {
      setBusy(false);
    }
  }

  if (state !== "ready" || card === null || draft === null) {
    return (
      <Status language={language} onRetry={() => void load()} state={state} />
    );
  }
  return (
    <section aria-labelledby="fd-card-title" className="ui-card">
      <header className="ui-chead">
        <h2 id="fd-card-title">{fdt(language, "fd_tab")}</h2>
        <p className="ui-small ui-muted">{fdt(language, "fd_card_sub")}</p>
      </header>
      <form
        className="ui-formpage ui-form"
        noValidate
        onSubmit={(event) => void submit(event)}
      >
        <div className="ui-field">
          <label className="ui-chk">
            <input
              aria-describedby="fd-on-help"
              checked={draft.enabled}
              onChange={(event) => {
                change({ enabled: event.target.checked });
              }}
              type="checkbox"
            />
            {fdt(language, "fd_on")}
          </label>
          <p className="help" id="fd-on-help">
            {fdt(language, draft.enabled ? "fd_on_help" : "fd_off_help")}
          </p>
        </div>
        <div className="ui-row2">
          <div className="ui-field">
            <label htmlFor="fd-limit">{fdt(language, "fd_limit")}</label>
            <div className="ui-money">
              <span aria-hidden="true">$</span>
              <input
                aria-describedby={
                  errors.limit === undefined ? "fd-used" : "fd-used fd-limit-e"
                }
                aria-invalid={errors.limit !== undefined}
                id="fd-limit"
                inputMode="decimal"
                onChange={(event) => {
                  change({ limit: event.target.value });
                }}
                value={draft.limit}
              />
            </div>
            <p className="help" id="fd-used">
              {fdt(
                language,
                "fd_used",
                card.month_cost,
                card.month_used_percent,
              )}
            </p>
            <FieldError id="fd-limit-e" text={errors.limit ?? null} />
          </div>
          {NUMBER_FIELDS.map((field) => (
            <div className="ui-field" key={field.key}>
              <label htmlFor={field.id}>{fdt(language, field.label)}</label>
              <input
                aria-describedby={
                  errors[field.key] === undefined
                    ? `${field.id}-help`
                    : `${field.id}-help ${field.id}-e`
                }
                aria-invalid={errors[field.key] !== undefined}
                id={field.id}
                inputMode="numeric"
                onChange={(event) => {
                  change({ [field.key]: event.target.value });
                }}
                value={draft[field.key]}
              />
              <p className="help" id={`${field.id}-help`}>
                {fdt(language, field.help)}
              </p>
              <FieldError
                id={`${field.id}-e`}
                text={errors[field.key] ?? null}
              />
            </div>
          ))}
        </div>
        <ReasonField
          error={errors.reason}
          id="fd-reason"
          language={language}
          onChange={(reason) => {
            change({ reason });
          }}
          value={draft.reason}
        />
        {problem !== null && (
          <p className="ui-error" role="alert">
            {problem}
          </p>
        )}
        {saved && (
          <div className="ui-notice info" role="status">
            <Icon name="check" />
            <p>
              {fdt(language, card.enabled ? "fd_saved_on" : "fd_saved_off")}
            </p>
          </div>
        )}
        <div className="ui-actions">
          <button className="ui-btn primary" disabled={busy} type="submit">
            {fdt(language, busy ? "fd_saving" : "fd_save")}
          </button>
        </div>
      </form>
    </section>
  );
}

// ---------------------------------------------------------------- office days

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
const PARTS = [
  ["morning", "od_morning"],
  ["afternoon", "od_afternoon"],
] as const;

/** The times are in order: each part opens before it closes, the morning ends first. */
export function officeTimesInOrder(days: OfficeDays): boolean {
  return (
    days.morning_opens < days.morning_closes &&
    days.morning_closes <= days.afternoon_opens &&
    days.afternoon_opens < days.afternoon_closes
  );
}

export function OfficeDaysCard({
  api,
  language,
  propertyId,
  active,
}: {
  api: FrontDeskAiApi;
  language: Language;
  propertyId: string;
  active: boolean;
}) {
  const [days, setDays] = useState<OfficeDays | null>(null);
  const [reason, setReason] = useState("");
  const [state, setState] = useState<LoadState>("loading");
  const [errors, setErrors] = useState<
    Partial<Record<"days" | "times" | "reason", string>>
  >({});
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setState("loading");
    try {
      setDays(await api.officeDays(propertyId));
      setState("ready");
    } catch (error) {
      setState(
        error instanceof FrontDeskForbiddenError ? "forbidden" : "failed",
      );
    }
  }, [api, propertyId]);

  useEffect(() => {
    if (active && propertyId !== "") void load();
  }, [active, propertyId, load]);

  function change(patch: Partial<OfficeDays>) {
    setDays((current) =>
      current === null ? current : { ...current, ...patch },
    );
    setSaved(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (days === null) return;
    const found: typeof errors = {};
    if (days.open_weekdays.length === 0) {
      found.days = fdt(language, "od_bad_days");
    }
    if (!officeTimesInOrder(days)) found.times = fdt(language, "od_bad_times");
    if (reason.trim() === "") found.reason = fdt(language, "fd_need_reason");
    setErrors(found);
    setProblem(null);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    try {
      const { version, ...rest } = days;
      setDays(
        await api.saveOfficeDays(propertyId, version, {
          ...rest,
          reason: reason.trim(),
        }),
      );
      setReason("");
      setSaved(true);
    } catch (error) {
      if (error instanceof FrontDeskChangedError) {
        setProblem(fdt(language, "fd_changed"));
        try {
          setDays(await api.officeDays(propertyId));
        } catch {
          setState("failed");
        }
      } else if (error instanceof FrontDeskInvalidError) {
        setProblem(fdt(language, "fd_invalid"));
      } else {
        setProblem(fdt(language, "fd_failed"));
      }
    } finally {
      setBusy(false);
    }
  }

  if (state !== "ready" || days === null) {
    return (
      <Status language={language} onRetry={() => void load()} state={state} />
    );
  }
  return (
    <section aria-labelledby="od-title" className="ui-card">
      <header className="ui-chead">
        <h2 id="od-title">{fdt(language, "od_title")}</h2>
        <p className="ui-small ui-muted">{fdt(language, "od_sub")}</p>
      </header>
      <form
        className="ui-formpage ui-form"
        noValidate
        onSubmit={(event) => void submit(event)}
      >
        <fieldset
          aria-describedby={errors.days === undefined ? undefined : "od-days-e"}
          className="ui-field"
        >
          <legend>{fdt(language, "od_days")}</legend>
          <div className="ui-actions">
            {WEEKDAYS.map((day) => (
              <label className="ui-chk" key={day}>
                <input
                  checked={days.open_weekdays.includes(day)}
                  onChange={(event) => {
                    const others = days.open_weekdays.filter(
                      (item) => item !== day,
                    );
                    change({
                      open_weekdays: event.target.checked
                        ? [...others, day].sort((a, b) => a - b)
                        : others,
                    });
                  }}
                  type="checkbox"
                />
                {fdt(language, `day_${String(day)}` as DeskTextKey)}
              </label>
            ))}
          </div>
          <FieldError id="od-days-e" text={errors.days ?? null} />
        </fieldset>
        <div className="ui-row2">
          {PARTS.map(([part, name]) => (
            <div className="ui-row2" key={part}>
              {(["opens", "closes"] as const).map((end) => {
                const key = `${part}_${end}` as const;
                const id = `od-${part}-${end}`;
                return (
                  <div className="ui-field" key={end}>
                    <label htmlFor={id}>
                      {fdt(
                        language,
                        end === "opens" ? "od_opens" : "od_closes",
                        fdt(language, name),
                      )}
                    </label>
                    <input
                      aria-describedby={
                        errors.times === undefined ? undefined : "od-times-e"
                      }
                      aria-invalid={errors.times !== undefined}
                      id={id}
                      onChange={(event) => {
                        change({ [key]: event.target.value });
                      }}
                      step={300}
                      type="time"
                      value={days[key]}
                    />
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        <FieldError id="od-times-e" text={errors.times ?? null} />
        <ReasonField
          error={errors.reason}
          id="od-reason"
          language={language}
          onChange={(value) => {
            setReason(value);
            setSaved(false);
          }}
          value={reason}
        />
        {problem !== null && (
          <p className="ui-error" role="alert">
            {problem}
          </p>
        )}
        {saved && (
          <div className="ui-notice info" role="status">
            <Icon name="check" />
            <p>{fdt(language, "od_saved")}</p>
          </div>
        )}
        <div className="ui-actions">
          <button className="ui-btn primary" disabled={busy} type="submit">
            {fdt(language, busy ? "fd_saving" : "fd_save")}
          </button>
        </div>
      </form>
    </section>
  );
}

// ---------------------------------------------------------------- photos

const MAX_PHOTOS = 5;

const PHOTO_PROBLEMS: Record<string, DeskTextKey> = {
  FRONT_DESK_PHOTO_FILE_TYPE_NOT_ALLOWED: "ph_e_type",
  FRONT_DESK_PHOTO_FILE_TYPE_MISMATCH: "ph_e_type",
  FRONT_DESK_PHOTO_FILE_TOO_LARGE: "ph_e_big",
  FRONT_DESK_PHOTO_PICTURE_TOO_LARGE: "ph_e_big",
  FRONT_DESK_PHOTO_PICTURE_TOO_SMALL: "ph_e_small",
  FRONT_DESK_PHOTO_PICTURE_TOO_THIN: "ph_e_thin",
  FRONT_DESK_PHOTO_FILE_EMPTY: "ph_e_read",
  FRONT_DESK_PHOTO_FILE_UNREADABLE: "ph_e_read",
  FRONT_DESK_PHOTO_PICTURE_UNREADABLE: "ph_e_read",
  FRONT_DESK_PHOTO_SAME_PHOTO: "ph_e_same",
  FRONT_DESK_PHOTO_TOO_MANY: "ph_full",
};

/** What the screen says when a photo is refused. */
export function photoProblem(error: unknown): DeskTextKey {
  if (error instanceof FrontDeskForbiddenError) return "fd_forbidden";
  if (error instanceof FrontDeskInvalidError && error.code !== null) {
    return PHOTO_PROBLEMS[error.code] ?? "ph_e_failed";
  }
  return "ph_e_failed";
}

function typeName(language: Language, type: UnitTypePhotos): string {
  return language === "km" && type.name_km !== "" ? type.name_km : type.name_en;
}

type PhotoAction =
  | { kind: "add"; type: UnitTypePhotos; file: File }
  | { kind: "remove"; type: UnitTypePhotos; photoId: string };

export function UnitPhotosCard({
  api,
  language,
  propertyId,
  active,
}: {
  api: FrontDeskAiApi;
  language: Language;
  propertyId: string;
  active: boolean;
}) {
  const [types, setTypes] = useState<UnitTypePhotos[]>([]);
  const [state, setState] = useState<LoadState>("loading");
  const [action, setAction] = useState<PhotoAction | null>(null);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | undefined>();
  const [failure, setFailure] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const picking = useRef<UnitTypePhotos | null>(null);

  const load = useCallback(async () => {
    try {
      setTypes(await api.photos(propertyId));
      setState("ready");
    } catch (error) {
      setState(
        error instanceof FrontDeskForbiddenError ? "forbidden" : "failed",
      );
    }
  }, [api, propertyId]);

  useEffect(() => {
    if (active && propertyId !== "") {
      setState("loading");
      void load();
    }
  }, [active, propertyId, load]);

  function open(next: PhotoAction) {
    setAction(next);
    setReason("");
    setReasonError(undefined);
    setFailure(null);
    setDone(null);
  }

  function picked(file: File) {
    const type = picking.current;
    if (type === null) return;
    setDone(null);
    if (photoType(file) === "") {
      setFailure(fdt(language, "ph_e_type"));
      return;
    }
    if (file.size > PHOTO_MAX_BYTES) {
      setFailure(fdt(language, "ph_e_big"));
      return;
    }
    open({ kind: "add", type, file });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (action === null || busy) return;
    if (reason.trim() === "") {
      setReasonError(fdt(language, "fd_need_reason"));
      return;
    }
    setReasonError(undefined);
    setBusy(true);
    setFailure(null);
    try {
      if (action.kind === "add") {
        await api.addPhoto(
          propertyId,
          action.type.code,
          action.file,
          reason.trim(),
        );
        setDone(fdt(language, "ph_added", typeName(language, action.type)));
      } else {
        await api.removePhoto(propertyId, action.photoId, reason.trim());
        setDone(fdt(language, "ph_removed"));
      }
      setAction(null);
      await load();
    } catch (error) {
      setFailure(fdt(language, photoProblem(error)));
    } finally {
      setBusy(false);
    }
  }

  if (state !== "ready") {
    return (
      <Status language={language} onRetry={() => void load()} state={state} />
    );
  }
  return (
    <section aria-labelledby="ph-title" className="ui-card">
      <header className="ui-chead">
        <h2 id="ph-title">{fdt(language, "ph_title")}</h2>
        <p className="ui-small ui-muted">{fdt(language, "ph_sub")}</p>
      </header>
      <input
        accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
        aria-label={fdt(language, "ph_add")}
        data-testid="front-desk-photo-file"
        hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file !== undefined) picked(file);
        }}
        ref={picker}
        type="file"
      />
      {done !== null && (
        <div className="ui-notice info" role="status">
          <Icon name="check" />
          <p>{done}</p>
        </div>
      )}
      {failure !== null && action === null && (
        <p className="ui-error" role="alert">
          {failure}
        </p>
      )}
      {types.length === 0 && (
        <p className="ui-muted">{fdt(language, "ph_no_types")}</p>
      )}
      {types.map((type) => {
        const name = typeName(language, type);
        const full = type.photos.length >= MAX_PHOTOS;
        return (
          <div className="ui-field" key={type.code}>
            <div className="ui-listbar">
              <h3>
                {name}{" "}
                <span className="ui-small ui-muted ui-num">
                  {fdt(language, "ph_count", type.photos.length)}
                </span>
              </h3>
              <button
                aria-label={fdt(language, "ph_add_to", name)}
                className="ui-btn"
                disabled={busy || full}
                onClick={() => {
                  picking.current = type;
                  picker.current?.click();
                }}
                type="button"
              >
                <Icon name="plus" small />
                {fdt(language, "ph_add")}
              </button>
            </div>
            {full && <p className="help">{fdt(language, "ph_full")}</p>}
            {type.photos.length === 0 ? (
              <p className="ui-muted">{fdt(language, "ph_none")}</p>
            ) : (
              <ul className="ui-photos">
                {type.photos.map((photo, index) => (
                  <li key={photo.id}>
                    <img
                      alt={fdt(language, "ph_alt", index + 1, name)}
                      height={120}
                      loading="lazy"
                      src={unitPhotoUrl(propertyId, photo.id)}
                      width={160}
                    />
                    <button
                      className="ui-btn link"
                      disabled={busy}
                      onClick={() => {
                        open({ kind: "remove", type, photoId: photo.id });
                      }}
                      type="button"
                    >
                      {fdt(language, "ph_remove")}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
      {action !== null && (
        <Dialog
          busy={busy}
          closeLabel={fdt(language, "fd_cancel")}
          onClose={() => {
            if (!busy) setAction(null);
          }}
          onSubmit={(event) => void submit(event)}
          submitLabel={fdt(
            language,
            action.kind === "add"
              ? busy
                ? "ph_uploading"
                : "ph_upload"
              : "ph_remove",
          )}
          title={fdt(
            language,
            action.kind === "add" ? "ph_add_to" : "ph_remove_title",
            typeName(language, action.type),
          )}
        >
          <p className="ui-muted">
            {action.kind === "add"
              ? fdt(language, "ph_file", action.file.name)
              : fdt(language, "ph_remove_q")}
          </p>
          <ReasonField
            error={reasonError}
            id="ph-reason"
            language={language}
            onChange={setReason}
            value={reason}
          />
          {failure !== null && (
            <p className="ui-error" role="alert">
              {failure}
            </p>
          )}
        </Dialog>
      )}
    </section>
  );
}

/** The whole Front desk AI tab: settings, office days and photos. */
export function FrontDeskAiTab(props: {
  api: FrontDeskAiApi;
  language: Language;
  propertyId: string;
  active: boolean;
}) {
  return (
    <>
      <FrontDeskAiSettingsCard {...props} />
      <OfficeDaysCard {...props} />
      <UnitPhotosCard {...props} />
    </>
  );
}
