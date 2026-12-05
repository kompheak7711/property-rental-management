// Front desk AI step 6 (DL-280, mock-up phase 4 "Administration · Settings · Front desk AI"): the
// Owner's settings tab. Three cards: the settings (on or off, the monthly cost limit, answers per
// person per day, the days the AI remembers, the months chats are kept), the office days shared
// with the Tenant helper, and the photos of each Unit type. Only the Owner
// (front_desk_ai.manage) sees the tab; the server checks it again. Each change needs a reason;
// the settings and the office days are saved with the version read (412 if someone saved first).
// AI staff design PR 6 (DL-370): the settings are three short sections (Answers, Memory and
// keeping, Money limit) and the office days a fourth, each with its own Save bar; the reason box
// shows after a change, and saving one section sends the other values as read. On and off is the
// switch at the top of the page (DL-367).

import {
  type FormEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import { centsFromText, usdText } from "../aimanager/aiManagerClient";
import {
  SettingsSection,
  UnitField,
  UsedBar,
  useSections,
} from "../aistaff/SettingsParts";
import { ast } from "../aistaff/text";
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

type Field = "limit" | "perDay" | "memory" | "keep";
type Section = "answers" | "memory" | "limit";

function fieldsOf(card: Card): Record<Field, string> {
  return {
    limit: usdText(card.monthly_limit_usd_cents).slice(1).replace(/,/g, ""),
    perDay: String(card.daily_answers_per_person),
    memory: String(card.memory_days),
    keep: String(card.keep_months),
  };
}

const SECTIONS: Record<Section, readonly Field[]> = {
  answers: ["perDay"],
  memory: ["memory", "keep"],
  limit: ["limit"],
};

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
  const [state, setState] = useState<LoadState>("loading");

  const load = useCallback(async () => {
    setState("loading");
    try {
      setCard(await api.read(propertyId));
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

  if (state !== "ready" || card === null) {
    return (
      <Status language={language} onRetry={() => void load()} state={state} />
    );
  }
  return (
    <DeskSections
      api={api}
      card={card}
      language={language}
      onCard={setCard}
      onLost={() => {
        setState("failed");
      }}
      propertyId={propertyId}
    />
  );
}

/** The line of a failed save of the settings or the office days. */
function deskFailure(
  language: Language,
  error: unknown,
): { text: string; changed: boolean } {
  if (error instanceof FrontDeskChangedError) {
    return { text: fdt(language, "fd_changed"), changed: true };
  }
  return {
    text: fdt(
      language,
      error instanceof FrontDeskInvalidError ? "fd_invalid" : "fd_failed",
    ),
    changed: false,
  };
}

function DeskSections({
  api,
  language,
  propertyId,
  card,
  onCard,
  onLost,
}: {
  api: FrontDeskAiApi;
  language: Language;
  propertyId: string;
  card: Card;
  onCard: (card: Card) => void;
  onLost: () => void;
}) {
  const form = useSections(card, onCard, {
    fieldsOf,
    sections: SECTIONS,
    check: (section, fields) => {
      const found: Partial<Record<Field, string>> = {};
      if (section === "answers") {
        if (wholeFromText(fields.perDay, 1, 200) === null) {
          found.perDay = fdt(language, "fd_bad_count");
        }
      } else if (section === "memory") {
        if (wholeFromText(fields.memory, 1, 30) === null) {
          found.memory = fdt(language, "fd_bad_days");
        }
        if (wholeFromText(fields.keep, 1, 60) === null) {
          found.keep = fdt(language, "fd_bad_months");
        }
      } else {
        const limit = centsFromText(fields.limit);
        if (limit === null || limit > 100_000) {
          found.limit = fdt(language, "fd_bad_money");
        }
      }
      return found;
    },
    // Checked above: the section's values are right, the others are as read.
    save: (fields, reason) =>
      api.save(propertyId, card.version, {
        enabled: card.enabled,
        monthly_limit_usd_cents: centsFromText(fields.limit) ?? 0,
        daily_answers_per_person: wholeFromText(fields.perDay, 1, 200) ?? 0,
        memory_days: wholeFromText(fields.memory, 1, 30) ?? 0,
        keep_months: wholeFromText(fields.keep, 1, 60) ?? 0,
        reason,
      }),
    reread: () => api.read(propertyId),
    failure: (error) => deskFailure(language, error),
    lost: onLost,
  });
  return (
    <>
      <SettingsSection
        form={form}
        id="fd-answers"
        language={language}
        section="answers"
        title={ast(language, "sec_answers")}
      >
        <UnitField
          form={form}
          help={fdt(language, "fd_per_day_help")}
          id="fd-per-day"
          label={fdt(language, "fd_per_day")}
          language={language}
          name="perDay"
          section="answers"
          unit={ast(language, "u_per_person")}
        />
      </SettingsSection>
      <SettingsSection
        form={form}
        id="fd-mem"
        language={language}
        section="memory"
        title={ast(language, "sec_memory")}
      >
        <UnitField
          form={form}
          help={fdt(language, "fd_memory_help")}
          id="fd-memory"
          label={fdt(language, "fd_memory")}
          language={language}
          name="memory"
          section="memory"
          unit={ast(language, "u_days")}
        />
        <UnitField
          form={form}
          help={fdt(language, "fd_keep_help")}
          id="fd-keep"
          label={fdt(language, "fd_keep")}
          language={language}
          name="keep"
          section="memory"
          unit={ast(language, "u_months")}
        />
      </SettingsSection>
      <SettingsSection
        form={form}
        id="fd-money"
        language={language}
        section="limit"
        title={ast(language, "sec_limit")}
      >
        <UnitField
          form={form}
          id="fd-limit"
          label={fdt(language, "fd_limit")}
          language={language}
          money
          name="limit"
          section="limit"
          unit={ast(language, "u_month")}
        />
        <UsedBar
          percent={card.month_used_percent}
          text={fdt(
            language,
            "fd_used",
            card.month_cost,
            card.month_used_percent,
          )}
        />
      </SettingsSection>
    </>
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

type DayField =
  | "days"
  | "morning_opens"
  | "morning_closes"
  | "afternoon_opens"
  | "afternoon_closes";

/** The office days as text: the open weekdays as "1,2,3", each time as "HH:MM". */
function dayFieldsOf(days: OfficeDays): Record<DayField, string> {
  return {
    days: days.open_weekdays.join(","),
    morning_opens: days.morning_opens,
    morning_closes: days.morning_closes,
    afternoon_opens: days.afternoon_opens,
    afternoon_closes: days.afternoon_closes,
  };
}

function weekdaysOf(text: string): number[] {
  return text === "" ? [] : text.split(",").map(Number);
}

function officeDaysOf(
  fields: Record<DayField, string>,
): Omit<OfficeDays, "version"> {
  return {
    open_weekdays: weekdaysOf(fields.days),
    morning_opens: fields.morning_opens,
    morning_closes: fields.morning_closes,
    afternoon_opens: fields.afternoon_opens,
    afternoon_closes: fields.afternoon_closes,
  };
}

const DAY_SECTIONS: Record<"office", readonly DayField[]> = {
  office: [
    "days",
    "morning_opens",
    "morning_closes",
    "afternoon_opens",
    "afternoon_closes",
  ],
};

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
  const [state, setState] = useState<LoadState>("loading");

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

  if (state !== "ready" || days === null) {
    return (
      <Status language={language} onRetry={() => void load()} state={state} />
    );
  }
  return (
    <OfficeSection
      api={api}
      days={days}
      language={language}
      onDays={setDays}
      onLost={() => {
        setState("failed");
      }}
      propertyId={propertyId}
    />
  );
}

function OfficeSection({
  api,
  language,
  propertyId,
  days,
  onDays,
  onLost,
}: {
  api: FrontDeskAiApi;
  language: Language;
  propertyId: string;
  days: OfficeDays;
  onDays: (days: OfficeDays) => void;
  onLost: () => void;
}) {
  const form = useSections(days, onDays, {
    fieldsOf: dayFieldsOf,
    sections: DAY_SECTIONS,
    check: (_section, fields) => {
      const found: Partial<Record<DayField, string>> = {};
      if (fields.days === "") found.days = fdt(language, "od_bad_days");
      // One line for the four times, kept with the first of them.
      if (!officeTimesInOrder({ ...officeDaysOf(fields), version: 0 })) {
        found.morning_opens = fdt(language, "od_bad_times");
      }
      return found;
    },
    save: (fields, reason) =>
      api.saveOfficeDays(propertyId, days.version, {
        ...officeDaysOf(fields),
        reason,
      }),
    reread: () => api.officeDays(propertyId),
    failure: (error) => deskFailure(language, error),
    lost: onLost,
  });
  const open = weekdaysOf(form.value("days"));
  const daysError = form.error("office", "days");
  const timesError = form.error("office", "morning_opens");
  return (
    <SettingsSection
      form={form}
      id="od"
      language={language}
      savedText={fdt(language, "od_saved")}
      section="office"
      title={fdt(language, "od_title")}
    >
      <p className="ais-sec-note">{fdt(language, "od_sub")}</p>
      <fieldset
        aria-describedby={daysError === null ? undefined : "od-days-e"}
        className="ui-field"
      >
        <legend>{fdt(language, "od_days")}</legend>
        <div className="ui-actions">
          {WEEKDAYS.map((day) => (
            <label className="ui-chk" key={day}>
              <input
                checked={open.includes(day)}
                onChange={(event) => {
                  const others = open.filter((item) => item !== day);
                  form.set(
                    "days",
                    (event.target.checked
                      ? [...others, day].sort((a, b) => a - b)
                      : others
                    ).join(","),
                  );
                }}
                type="checkbox"
              />
              {fdt(language, `day_${String(day)}` as DeskTextKey)}
            </label>
          ))}
        </div>
        <FieldError id="od-days-e" text={daysError} />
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
                      timesError === null ? undefined : "od-times-e"
                    }
                    aria-invalid={timesError !== null}
                    id={id}
                    onChange={(event) => {
                      form.set(key, event.target.value);
                    }}
                    step={300}
                    type="time"
                    value={form.value(key)}
                  />
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <FieldError id="od-times-e" text={timesError} />
    </SettingsSection>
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
