import { useCallback, useEffect, useState } from "react";
import { fdt } from "../frontdeskai/text";
import { dayText, momentText, usdFromCents } from "../shell/format";
import { Icon } from "../shell/icons";
import { Chip, Dialog } from "../shell/ui";
import { openPageInAddress } from "../shell/useHashPage";
import { type Language } from "../signInText";
import { Done, Waiting } from "./parts";
import {
  type TelegramApi,
  TelegramError,
  type VisitAction,
  type VisitDeskMark,
  type VisitHistoryStep,
  type VisitRequestDetail,
  type VisitRequestsPage,
  type VisitStepBody,
} from "./telegramClient";
import { tt } from "./text";
import {
  contactBy,
  isOpen,
  moveIn,
  prefers,
  shownStatus,
  statusName,
  statusTone,
  textOf,
  unitTypeName,
  visitText,
} from "./visitParts";

/** Front desk AI step 6 (DL-280): what the AI filled in on a request: the short-stay dates and
 * guests, the price it showed, and the call note in English and Khmer. */
export function VisitDeskLines({
  language,
  mark,
}: {
  language: Language;
  mark: VisitDeskMark;
}) {
  const kind = mark.kind === "SHORT_STAY" ? "k_SHORT_STAY" : "k_VISIT";
  const note = language === "km" ? mark.call_note_km : mark.call_note_en;
  return (
    <>
      <dt>{fdt(language, "filled")}</dt>
      <dd>
        {fdt(language, kind)}
        {mark.check_in_on !== null && mark.check_out_on !== null && (
          <span className="ui-sub2">
            {fdt(
              language,
              "stay",
              dayText(mark.check_in_on),
              dayText(mark.check_out_on),
              mark.guest_count ?? "–",
            )}
          </span>
        )}
        {mark.price_shown_usd_cents !== null && (
          <span className="ui-sub2">
            {fdt(
              language,
              "price_shown",
              usdFromCents(mark.price_shown_usd_cents),
            )}
          </span>
        )}
        {(note ?? mark.call_note_en) !== null && (
          <span className="ui-sub2">
            {fdt(language, "call_note", note ?? mark.call_note_en ?? "")}
          </span>
        )}
      </dd>
    </>
  );
}

const VISIT_TIMES = Array.from({ length: 21 }, (_, index) => {
  const minutes = 7 * 60 + index * 30;
  const hour = String(Math.floor(minutes / 60)).padStart(2, "0");
  return `${hour}:${minutes % 60 === 0 ? "00" : "30"}`;
});

const CLOSE_REASONS = [
  "PRICE",
  "TYPE_NOT_FREE",
  "LOCATION",
  "FOUND_OTHER",
  "MOVE_IN_FAR",
  "OTHER",
] as const;

function historyLine(language: Language, step: VisitHistoryStep): string {
  switch (step.kind) {
    case "TAKEN":
      return tt(language, "h_TAKEN", step.staff ?? "");
    case "GIVEN":
      return tt(language, "h_GIVEN", step.staff ?? "");
    case "CALL":
      return tt(language, step.answered === true ? "h_CALL_yes" : "h_CALL_no");
    case "VISIT_BOOKED":
      return tt(
        language,
        "h_VISIT_BOOKED",
        tt(
          language,
          "d_shown_by",
          step.visit_at === null ? "" : momentText(step.visit_at),
          step.staff ?? "",
        ),
      );
    case "CLOSED":
      return tt(
        language,
        "h_CLOSED",
        textOf(language, "reason_", step.reason ?? ""),
      );
    case "SENT_BY_HAND":
      return tt(
        language,
        "h_SENT_BY_HAND",
        textOf(language, "what_", step.what ?? ""),
      );
    default:
      return textOf(language, "h_", step.kind);
  }
}

export function VisitRequestDialog({
  language,
  propertyId,
  requestId,
  page,
  api,
  mayReserve,
  onClose,
  onPage,
}: {
  language: Language;
  propertyId: string;
  requestId: string;
  page: VisitRequestsPage;
  api: TelegramApi;
  /** Make Reservation needs reservations.create and payments.record (null rights: shown). */
  mayReserve: boolean;
  onClose: () => void;
  onPage: (next: VisitRequestsPage) => void;
}) {
  const [detail, setDetail] = useState<VisitRequestDetail | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [day, setDay] = useState("");
  const [time, setTime] = useState("10:00");
  const [shower, setShower] = useState(page.me);
  const [reason, setReason] = useState<string>("PRICE");
  const [closeNote, setCloseNote] = useState("");
  const [reopenNote, setReopenNote] = useState("");
  const [spamNote, setSpamNote] = useState("");
  const [blockNote, setBlockNote] = useState("");
  const [giveTo, setGiveTo] = useState(page.workers[0]?.id ?? "");
  const [shown, setShown] = useState<string | null>(null);

  const read = useCallback(() => {
    setReadFailed(false);
    api.visitRequest(propertyId, requestId).then(setDetail, () => {
      setReadFailed(true);
    });
  }, [api, propertyId, requestId]);
  useEffect(() => {
    read();
  }, [read]);

  const step = (action: VisitAction, body: VisitStepBody = {}) => {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    setDone(null);
    api.visitStep(propertyId, requestId, action, body).then(
      (answer) => {
        setBusy(false);
        setDetail(answer.request);
        onPage(answer.page);
        setShown(null);
        setDone(tt(language, "vr_saved"));
      },
      (error: unknown) => {
        setBusy(false);
        const status = error instanceof TelegramError ? error.status : null;
        if (status === 404 || status === 409) {
          setFailure(tt(language, "e_vr_stale"));
          read();
          return;
        }
        setFailure(tt(language, status === 403 ? "e_403" : "e_save"));
      },
    );
  };

  const title = detail === null ? "" : `${detail.number} · ${detail.name}`;
  if (detail === null)
    return (
      <Dialog
        closeLabel={tt(language, "close_dlg")}
        onClose={onClose}
        title={title}
      >
        <Waiting failed={readFailed} language={language} onRetry={read} />
      </Dialog>
    );

  const open = isOpen(detail);
  const manager = page.can_manage;
  const mayWork = page.can_work && (detail.mine || manager);
  const status = shownStatus(detail);
  const visitDayNow =
    detail.visit_local !== null &&
    detail.visit_local.slice(0, 10) <= page.today;
  const sunday = day !== "" && new Date(`${day}T12:00:00Z`).getUTCDay() === 0;
  const badDay = day === "" || day < page.today || sunday;
  const bookable = ["CONTACTED", "VISIT_BOOKED", "NO_SHOW", "VISITED"].includes(
    detail.status,
  );
  const needs = (value: string) => value.trim() === "";

  return (
    <Dialog
      busy={busy}
      closeLabel={tt(language, "close_dlg")}
      onClose={onClose}
      title={title}
      wide
    >
      <p>
        <Chip tone={statusTone(status)}>{statusName(language, status)}</Chip>
      </p>
      {detail.removed && (
        <div className="ui-notice info" role="status">
          <Icon name="info" />
          <p>{tt(language, "d_removed")}</p>
        </div>
      )}
      {detail.blocked && (
        <div className="ui-notice warn" role="status">
          <Icon name="lock" />
          <p>{tt(language, "d_blocked")}</p>
        </div>
      )}
      {detail.reservation_id !== null && (
        <div className="ui-actions">
          <a
            className="ui-btn"
            href={`#/reservations/${encodeURIComponent(detail.reservation_id)}`}
          >
            {tt(language, "d_res_open")}
          </a>
        </div>
      )}
      <Done text={done} />
      {failure !== null && (
        <p className="ui-error" role="alert">
          {failure}
        </p>
      )}
      <dl className="ui-kv">
        <dt>{tt(language, "d_phone")}</dt>
        <dd className="ui-num">{detail.phone}</dd>
        <dt>{tt(language, "vr_col_ch")}</dt>
        <dd>
          {contactBy(language, detail)}
          {detail.email !== null && ` (${detail.email})`}
        </dd>
        <dt>{tt(language, "vr_col_wants")}</dt>
        <dd>
          {unitTypeName(language, detail)} ·{" "}
          {tt(language, "vr_movein", moveIn(language, detail))}
        </dd>
        <dt>{tt(language, "vr_col_pref")}</dt>
        <dd>{prefers(language, detail)}</dd>
        {detail.note !== null && (
          <>
            <dt>{tt(language, "vr_col_note")}</dt>
            <dd>{detail.note}</dd>
          </>
        )}
        {detail.front_desk !== null && (
          <VisitDeskLines language={language} mark={detail.front_desk} />
        )}
        <dt>{tt(language, "d_arrived")}</dt>
        <dd className="ui-num">{momentText(detail.received_at)}</dd>
        <dt>{tt(language, "vr_col_staff")}</dt>
        <dd>{detail.staff ?? tt(language, "vr_nobody")}</dd>
        {detail.visit_local !== null && (
          <>
            <dt>{tt(language, "d_visit")}</dt>
            <dd>
              {tt(
                language,
                "d_shown_by",
                visitText(language, detail.visit_local),
                detail.visit_staff ?? "",
              )}
            </dd>
          </>
        )}
        <dt>{tt(language, "d_calls")}</dt>
        <dd className="ui-num">{detail.calls}</dd>
        {detail.reason !== null && (
          <>
            <dt>{tt(language, "d_reason")}</dt>
            <dd>
              {textOf(language, "reason_", detail.reason)}
              {detail.close_note !== null && ` · ${detail.close_note}`}
            </dd>
          </>
        )}
      </dl>

      {open && page.can_work && detail.staff_id === null && (
        <div className="ui-actions">
          <button
            className="ui-btn primary"
            disabled={busy}
            onClick={() => {
              step("take");
            }}
            type="button"
          >
            {tt(language, "d_take")}
          </button>
        </div>
      )}
      {open && detail.staff_id !== null && !mayWork && (
        <div className="ui-notice info" role="status">
          <Icon name="info" />
          <p>{tt(language, "d_has", detail.staff ?? "")}</p>
        </div>
      )}

      {open && detail.staff_id !== null && mayWork && (
        <>
          <fieldset className="ui-card">
            <legend>{tt(language, "d_call")}</legend>
            <div className="ui-actions">
              <button
                className="ui-btn"
                disabled={busy}
                onClick={() => {
                  step("call", { answered: true });
                }}
                type="button"
              >
                {tt(language, "d_answered")}
              </button>
              <button
                className="ui-btn"
                disabled={busy}
                onClick={() => {
                  step("call", { answered: false });
                }}
                type="button"
              >
                {tt(language, "d_no_answer")}
              </button>
              <span className="ui-muted">
                {tt(language, "d_no_days", detail.no_answer_days)}
              </span>
              {detail.no_answer_days >= 3 && (
                <button
                  className="ui-btn danger"
                  disabled={busy}
                  onClick={() => {
                    step("close", { reason: "NO_REACH" });
                  }}
                  type="button"
                >
                  {tt(language, "d_no_reach")}
                </button>
              )}
            </div>
          </fieldset>

          {bookable && (
            <fieldset className="ui-card">
              <legend>
                {tt(
                  language,
                  detail.visit_local === null ? "d_book" : "d_move",
                )}
              </legend>
              <div className="ui-hrow">
                <div className="ui-field">
                  <label htmlFor="vr-day">{tt(language, "d_day")}</label>
                  <input
                    aria-invalid={shown === "book" && badDay}
                    disabled={busy}
                    id="vr-day"
                    min={page.today}
                    onChange={(event) => {
                      setDay(event.currentTarget.value);
                    }}
                    type="date"
                    value={day}
                  />
                </div>
                <div className="ui-field">
                  <label htmlFor="vr-time">{tt(language, "d_time")}</label>
                  <select
                    disabled={busy}
                    id="vr-time"
                    onChange={(event) => {
                      setTime(event.currentTarget.value);
                    }}
                    value={time}
                  >
                    {VISIT_TIMES.map((value) => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="ui-field">
                  <label htmlFor="vr-shower">{tt(language, "d_shows")}</label>
                  <select
                    disabled={busy}
                    id="vr-shower"
                    onChange={(event) => {
                      setShower(event.currentTarget.value);
                    }}
                    value={shower}
                  >
                    {page.workers.map((worker) => (
                      <option key={worker.id} value={worker.id}>
                        {worker.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <p className="help">
                {tt(language, "d_book_help")}{" "}
                {tt(
                  language,
                  detail.contact_by === "TELEGRAM"
                    ? "d_bot_sends"
                    : "d_hand_sends",
                )}
              </p>
              {shown === "book" && badDay && (
                <p className="ui-error">{tt(language, "e_day")}</p>
              )}
              <button
                className="ui-btn primary"
                disabled={busy}
                onClick={() => {
                  setShown("book");
                  if (badDay) return;
                  step("book", {
                    visit_at: `${day}T${time}`,
                    staff_id: shower,
                  });
                }}
                type="button"
              >
                {tt(
                  language,
                  detail.visit_local === null ? "d_book_btn" : "d_move_btn",
                )}
              </button>
            </fieldset>
          )}

          {mayReserve &&
            ["CONTACTED", "VISIT_BOOKED", "VISITED", "NO_SHOW"].includes(
              detail.status,
            ) && (
              <div className="ui-actions">
                <button
                  className="ui-btn primary"
                  disabled={busy}
                  onClick={() => {
                    onClose();
                    openPageInAddress(
                      "reservations",
                      false,
                      `visit:${detail.id}`,
                    );
                  }}
                  type="button"
                >
                  {tt(language, "d_make_res")}
                </button>
              </div>
            )}
          {detail.status === "VISIT_BOOKED" && visitDayNow && (
            <div className="ui-actions">
              <button
                className="ui-btn primary"
                disabled={busy}
                onClick={() => {
                  step("visited");
                }}
                type="button"
              >
                {tt(language, "d_visited")}
              </button>
              <button
                className="ui-btn"
                disabled={busy}
                onClick={() => {
                  step("no-show");
                }}
                type="button"
              >
                {tt(language, "d_no_show")}
              </button>
            </div>
          )}

          <fieldset className="ui-card">
            <legend>{tt(language, "d_close")}</legend>
            <div className="ui-hrow">
              <div className="ui-field">
                <label htmlFor="vr-reason">{tt(language, "d_reason_l")}</label>
                <select
                  disabled={busy}
                  id="vr-reason"
                  onChange={(event) => {
                    setReason(event.currentTarget.value);
                  }}
                  value={reason}
                >
                  {CLOSE_REASONS.map((value) => (
                    <option key={value} value={value}>
                      {textOf(language, "reason_", value)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="ui-field">
                <label htmlFor="vr-close-note">
                  {tt(language, "d_note_l")}
                </label>
                <input
                  aria-invalid={shown === "close" && needs(closeNote)}
                  disabled={busy}
                  id="vr-close-note"
                  maxLength={300}
                  onChange={(event) => {
                    setCloseNote(event.currentTarget.value);
                  }}
                  value={closeNote}
                />
              </div>
            </div>
            {shown === "close" && reason === "OTHER" && needs(closeNote) && (
              <p className="ui-error">{tt(language, "e_note")}</p>
            )}
            <div className="ui-actions">
              <button
                className="ui-btn danger"
                disabled={busy}
                onClick={() => {
                  setShown("close");
                  if (reason === "OTHER" && needs(closeNote)) return;
                  step("close", {
                    reason,
                    ...(needs(closeNote) ? {} : { note: closeNote.trim() }),
                  });
                }}
                type="button"
              >
                {tt(language, "d_close_btn")}
              </button>
              <button
                className="ui-btn"
                disabled={busy}
                onClick={() => {
                  step("close", { reason: "CANCELLED" });
                }}
                type="button"
              >
                {tt(language, "d_cancelled")}
              </button>
            </div>
          </fieldset>
        </>
      )}

      {open && manager && (
        <fieldset className="ui-card">
          <legend>{tt(language, "d_manager")}</legend>
          <div className="ui-hrow">
            <div className="ui-field">
              <label htmlFor="vr-give">{tt(language, "d_give")}</label>
              <select
                disabled={busy}
                id="vr-give"
                onChange={(event) => {
                  setGiveTo(event.currentTarget.value);
                }}
                value={giveTo}
              >
                {page.workers.map((worker) => (
                  <option key={worker.id} value={worker.id}>
                    {worker.name}
                  </option>
                ))}
              </select>
            </div>
            <button
              className="ui-btn"
              disabled={busy || giveTo === ""}
              onClick={() => {
                step("give", { staff_id: giveTo });
              }}
              type="button"
            >
              {tt(language, "d_give")}
            </button>
          </div>
          {detail.status !== "VISIT_BOOKED" && (
            <div className="ui-hrow">
              <div className="ui-field">
                <label htmlFor="vr-spam">{tt(language, "d_spam_l")}</label>
                <input
                  aria-invalid={shown === "spam" && needs(spamNote)}
                  disabled={busy}
                  id="vr-spam"
                  maxLength={300}
                  onChange={(event) => {
                    setSpamNote(event.currentTarget.value);
                  }}
                  value={spamNote}
                />
              </div>
              <button
                className="ui-btn danger"
                disabled={busy}
                onClick={() => {
                  setShown("spam");
                  if (needs(spamNote)) return;
                  step("spam", { note: spamNote.trim() });
                }}
                type="button"
              >
                {tt(language, "d_spam")}
              </button>
            </div>
          )}
          {shown === "spam" && needs(spamNote) && (
            <p className="ui-error">{tt(language, "e_note")}</p>
          )}
        </fieldset>
      )}

      {!open &&
        page.can_work &&
        (manager || (detail.status === "CLOSED" && detail.mine)) && (
          <fieldset className="ui-card">
            <legend>{tt(language, "d_reopen")}</legend>
            <div className="ui-hrow">
              <div className="ui-field">
                <label htmlFor="vr-reopen">{tt(language, "d_reopen_l")}</label>
                <input
                  aria-invalid={shown === "reopen" && needs(reopenNote)}
                  disabled={busy}
                  id="vr-reopen"
                  maxLength={300}
                  onChange={(event) => {
                    setReopenNote(event.currentTarget.value);
                  }}
                  value={reopenNote}
                />
              </div>
              <button
                className="ui-btn"
                disabled={busy}
                onClick={() => {
                  setShown("reopen");
                  if (needs(reopenNote)) return;
                  step("reopen", { note: reopenNote.trim() });
                }}
                type="button"
              >
                {tt(language, "d_reopen")}
              </button>
            </div>
            {shown === "reopen" && needs(reopenNote) && (
              <p className="ui-error">{tt(language, "e_note")}</p>
            )}
          </fieldset>
        )}

      {manager && !detail.removed && (
        <fieldset className="ui-card">
          <legend>
            {tt(language, detail.blocked ? "d_unblock" : "d_block")}
          </legend>
          {detail.blocked ? (
            <button
              className="ui-btn"
              disabled={busy}
              onClick={() => {
                step("unblock");
              }}
              type="button"
            >
              {tt(language, "d_unblock")}
            </button>
          ) : (
            <div className="ui-hrow">
              <div className="ui-field">
                <label htmlFor="vr-block">{tt(language, "d_block_l")}</label>
                <input
                  aria-invalid={shown === "block" && needs(blockNote)}
                  disabled={busy}
                  id="vr-block"
                  maxLength={300}
                  onChange={(event) => {
                    setBlockNote(event.currentTarget.value);
                  }}
                  value={blockNote}
                />
              </div>
              <button
                className="ui-btn danger"
                disabled={busy}
                onClick={() => {
                  setShown("block");
                  if (needs(blockNote)) return;
                  step("block", { note: blockNote.trim() });
                }}
                type="button"
              >
                {tt(language, "d_block")}
              </button>
            </div>
          )}
          {shown === "block" && needs(blockNote) && (
            <p className="ui-error">{tt(language, "e_note")}</p>
          )}
        </fieldset>
      )}

      <h3>{tt(language, "d_hist")}</h3>
      <ul className="ui-timeline">
        {detail.history.map((item, index) => (
          <li key={`${item.at}-${String(index)}`}>
            <div>
              {historyLine(language, item)}
              {item.note !== null && ` · ${item.note}`}
              <small>
                {momentText(item.at)} · {tt(language, "h_by", item.by ?? "")}
                {item.sent_by_bot && ` · ${tt(language, "h_bot")}`}
              </small>
            </div>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
