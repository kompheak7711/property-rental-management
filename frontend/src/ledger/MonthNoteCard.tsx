// Accountant AI step 5 (DL-283, mock-up phase 4): the Month note under a month's Profit and loss.
// After a month is closed, the AI writes a short note; the server works out every number and
// checks every number in the note, and sends the words only when they all match. When no note
// is shown, the Owner may tap "Write again". The server checks every right again.

import "../shell/screens.css";

import { useCallback, useEffect, useRef, useState } from "react";

import { momentText, usdFromCents } from "../shell/format";
import { Icon } from "../shell/icons";
import { Chip } from "../shell/ui";
import type { Language } from "../signInText";
import { LedgerError } from "./ledgerClient";
import {
  type MonthNote,
  type MonthNoteApi,
  type MonthNoteTry,
  monthNoteApi as defaultMonthNoteApi,
} from "./monthNoteClient";
import { hasLedgerText, lt, monthLabel } from "./text";

export interface MonthNoteCardProps {
  language: Language;
  propertyId: string;
  /** The first day of the month (YYYY-MM-01). */
  month: string;
  /** The Owner (`accountant_ai.manage`) may tap "Write again" and sees the cost. */
  canWriteAgain: boolean;
  api?: MonthNoteApi;
}

function failureText(language: Language, error: unknown): string {
  if (error instanceof LedgerError) {
    const key = `mn_e_${error.code ?? ""}`;
    if (hasLedgerText(key)) return lt(language, key);
    if (error.status === 403) return lt(language, "f_right");
  }
  return lt(language, "f_failed");
}

/** The note's words: paragraphs, and "- " lines as a list under their heading. */
function Words({ words }: { words: string }) {
  return (
    <div className="mn-words">
      {words.split(/\n{2,}/).map((block, index) => {
        const lines = block.split("\n");
        const items = lines.filter((line) => line.startsWith("- "));
        const heading = lines.filter((line) => !line.startsWith("- "));
        return (
          <div key={index}>
            {heading.length > 0 && <p>{heading.join(" ")}</p>}
            {items.length > 0 && (
              <ul>
                {items.map((item, place) => (
                  <li key={place}>{item.slice(2)}</li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

function stateText(
  language: Language,
  data: MonthNote,
  note: MonthNoteTry,
): string {
  const month = monthLabel(language, data.month);
  if (note.status === "WAITING" || note.status === "ASKING")
    return lt(language, "mn_writing", month);
  if (note.status === "STOPPED")
    return note.why === "NUMBER"
      ? lt(language, "mn_stopped_number", month, note.wrong_number ?? "—")
      : lt(language, "mn_stopped_long", month);
  if (note.status === "NO_AI")
    return lt(language, note.why === "LIMIT" ? "mn_limit" : "mn_off", month);
  return lt(language, "mn_failed", month);
}

export function MonthNoteCard({
  language,
  propertyId,
  month,
  canWriteAgain,
  api = defaultMonthNoteApi,
}: MonthNoteCardProps) {
  const [data, setData] = useState<MonthNote | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [asked, setAsked] = useState(false);
  // One request id for each "Write again" of a month, so a retry is not a second try.
  const request = useRef<string | null>(null);

  const read = useCallback(() => {
    let current = true;
    setFailed(false);
    api.read(propertyId, month).then(
      (found) => {
        if (current) setData(found);
      },
      () => {
        if (current) setFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [api, propertyId, month]);

  useEffect(() => {
    setData(null);
    setAsked(false);
    setFailure(null);
    request.current = null;
    return read();
  }, [read]);

  const again = () => {
    request.current ??= crypto.randomUUID();
    const requestId = request.current;
    setBusy(true);
    setFailure(null);
    api.again(propertyId, month, requestId).then(
      () => {
        setBusy(false);
        setAsked(true);
        request.current = null;
        read();
      },
      (error: unknown) => {
        setBusy(false);
        setFailure(failureText(language, error));
      },
    );
  };

  const note = data?.note ?? null;
  const shown = note !== null && note.status === "SHOWN" && note.words !== null;
  const writing =
    note !== null && (note.status === "WAITING" || note.status === "ASKING");
  const mayAgain =
    canWriteAgain && data !== null && data.closed && !shown && !writing;

  return (
    <section aria-labelledby="mn-title" className="ui-card mn-card">
      <h2 id="mn-title">{lt(language, "mn_t")}</h2>
      <p className="mn-sub">{lt(language, "mn_sub")}</p>
      {failed && (
        <div className="mn-state">
          <p className="ui-error" role="alert">
            {lt(language, "mn_read_failed")}
          </p>
          <button className="ui-btn" onClick={read} type="button">
            {lt(language, "mn_retry")}
          </button>
        </div>
      )}
      {data !== null && !data.closed && (
        <p className="mn-state">
          {lt(language, "mn_open", monthLabel(language, data.month))}
        </p>
      )}
      {data !== null && data.closed && note === null && (
        <p className="mn-state">
          {lt(language, "mn_none", monthLabel(language, data.month))}
        </p>
      )}
      {shown && (
        <>
          <Words words={note.words ?? ""} />
          <div className="mn-foot">
            <Chip tone="info">{lt(language, "mn_ai")}</Chip>
            <span>
              {lt(language, "mn_written", momentText(note.finished_at))}
            </span>
            <Chip icon="check" tone="ok">
              {note.numbers_checked === 1
                ? lt(language, "mn_match_one")
                : lt(language, "mn_match", String(note.numbers_checked ?? 0))}
            </Chip>
            {canWriteAgain && (
              <span>
                {lt(
                  language,
                  "mn_cost",
                  usdFromCents(Math.ceil(note.cost_micro_usd / 10_000)),
                )}
              </span>
            )}
          </div>
        </>
      )}
      {data !== null && note !== null && !shown && (
        <div
          className={`ui-notice ${writing ? "info" : "warn"} mn-state`}
          role="status"
        >
          <Icon name={writing ? "clock" : "alert"} />
          <p>{stateText(language, data, note)}</p>
        </div>
      )}
      {writing && (
        <button className="ui-btn" onClick={read} type="button">
          {lt(language, "mn_refresh")}
        </button>
      )}
      {asked && writing && (
        <p className="mn-state" role="status">
          {lt(language, "mn_again_done")}
        </p>
      )}
      {failure !== null && (
        <p className="ui-error" role="alert">
          {failure}
        </p>
      )}
      {mayAgain && (
        <button
          className="ui-btn primary"
          disabled={busy}
          onClick={again}
          type="button"
        >
          {lt(language, "mn_again")}
        </button>
      )}
    </section>
  );
}
