// All reports in one place, step 2 (DL-293, mock-up phase 4 "Settings: Reports group"): the
// Owner's Reports group card, under the AI Manager card. Not linked: the four Telegram steps.
// Linked: the group, who is in it, the topics, the last post, the language, Turn off or on and
// Forget. Someone else joined: an orange line. Link broken: a red line and how to link again.
// Each change is saved with the version read (412 if someone changed it first).

import "./reportsGroup.css";

import { useCallback, useEffect, useState } from "react";

import { Icon } from "../shell/icons";
import { momentText } from "../shell/format";
import { Chip, Dialog } from "../shell/ui";
import type { Language } from "../signInText";
import {
  type ReportsGroupApi,
  type ReportsGroupCard as Card,
  ReportsGroupChangedError,
  ReportsGroupForbiddenError,
  ReportsGroupNotLinkedError,
} from "./reportsGroupClient";
import { type AiTextKey, ait } from "./text";

const WHY: Record<NonNullable<Card["broken_reason"]>, AiTextKey> = {
  bot_removed: "rg_why_bot_removed",
  group_deleted: "rg_why_group_deleted",
  no_rights: "rg_why_no_rights",
  topics_off: "rg_why_topics_off",
};

function topicName(language: Language, topic: Card["topics"][number]) {
  return ait(language, `rg_t_${topic}`);
}

export function ReportsGroupCard({
  api,
  language,
  propertyId,
  active,
}: {
  api: ReportsGroupApi;
  language: Language;
  propertyId: string;
  active: boolean;
}) {
  const [card, setCard] = useState<Card | null>(null);
  const [state, setState] = useState<
    "loading" | "ready" | "failed" | "forbidden"
  >("loading");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<AiTextKey | null>(null);
  const [asking, setAsking] = useState(false);

  const load = useCallback(async () => {
    setState("loading");
    try {
      setCard(await api.read(propertyId));
      setState("ready");
    } catch (error) {
      setState(
        error instanceof ReportsGroupForbiddenError ? "forbidden" : "failed",
      );
    }
  }, [api, propertyId]);

  useEffect(() => {
    if (active && propertyId !== "") void load();
  }, [active, propertyId, load]);

  async function act(run: () => Promise<Card>, saved: AiTextKey) {
    setBusy(true);
    setProblem(null);
    setDone(null);
    try {
      setCard(await run());
      setDone(saved);
    } catch (error) {
      if (
        error instanceof ReportsGroupChangedError ||
        error instanceof ReportsGroupNotLinkedError
      ) {
        setProblem(
          ait(
            language,
            error instanceof ReportsGroupChangedError
              ? "rg_changed"
              : "rg_gone",
          ),
        );
        try {
          setCard(await api.read(propertyId));
        } catch {
          setState("failed");
        }
      } else if (error instanceof ReportsGroupForbiddenError) {
        setState("forbidden");
      } else {
        setProblem(ait(language, "rg_failed"));
      }
    } finally {
      setBusy(false);
      setAsking(false);
    }
  }

  if (state === "forbidden") return null; // The AI Manager card above says who may see this.
  if (state === "failed") {
    return (
      <section aria-labelledby="rg-title" className="ui-card">
        <header className="ui-chead">
          <h2 id="rg-title">{ait(language, "rg_title")}</h2>
        </header>
        <div className="ui-notice warn" role="status">
          <Icon name="alert" />
          <p>{ait(language, "rg_failed")}</p>
          <button className="ui-btn" onClick={() => void load()} type="button">
            {ait(language, "ai_retry")}
          </button>
        </div>
      </section>
    );
  }
  if (state === "loading" || card === null) {
    return (
      <p className="ui-muted" role="status">
        {ait(language, "ai_loading")}
      </p>
    );
  }

  const title = card.title ?? ait(language, "rg_the_group");
  const others = card.check?.others ?? 0;
  const someone = card.joined.length > 0 || others > 0;
  const chip =
    card.state !== "LINKED" ? (
      <Chip tone={card.state === "BROKEN" ? "err" : "neutral"}>
        {ait(language, "rg_not_linked")}
      </Chip>
    ) : !card.enabled ? (
      <Chip tone="neutral">{ait(language, "rg_turned_off")}</Chip>
    ) : someone ? (
      <Chip icon="alert" tone="warn">
        {ait(language, "rg_someone")}
      </Chip>
    ) : (
      <Chip icon="check" tone="ok">
        {ait(language, "rg_linked")}
      </Chip>
    );
  const inGroup = (found: boolean | null | undefined, name?: string) =>
    found === true
      ? name === undefined
        ? ait(language, "rg_in")
        : ait(language, "rg_in_named", name)
      : found === false
        ? ait(language, "rg_not_in")
        : ait(language, "rg_not_checked");
  const forget = (
    <button
      className="ui-btn link"
      disabled={busy}
      onClick={() => {
        setAsking(true);
      }}
      type="button"
    >
      {ait(language, "rg_forget")}
    </button>
  );

  return (
    <section aria-labelledby="rg-title" className="ui-card">
      <header className="ui-chead">
        <h2 id="rg-title">{ait(language, "rg_title")}</h2>
        <p className="ui-small ui-muted">{ait(language, "rg_sub")}</p>
      </header>
      <div className="ui-formpage">
        <p>{chip}</p>
        {!card.ai_manager_on && card.state !== "BROKEN" && (
          <div className="ui-notice warn" role="status">
            <Icon name="alert" />
            <p>{ait(language, "rg_need_ai")}</p>
          </div>
        )}
        {card.state === "NOT_LINKED" && (
          <ol className="rg-steps">
            <li>{ait(language, "rg_step1")}</li>
            <li>{ait(language, "rg_step2")}</li>
            <li>{ait(language, "rg_step3")}</li>
            <li>{ait(language, "rg_step4")}</li>
          </ol>
        )}
        {card.state === "BROKEN" && (
          <>
            <div className="ui-notice err" role="status">
              <Icon name="alert" />
              <p>
                {ait(
                  language,
                  card.broken_reason === null
                    ? "rg_why_other"
                    : WHY[card.broken_reason],
                  title,
                  momentText(card.broken_at),
                )}{" "}
                {ait(language, "rg_broken_after")}
              </p>
            </div>
            <p>{ait(language, "rg_relink")}</p>
            <div className="ui-actions">{forget}</div>
          </>
        )}
        {card.state === "LINKED" && (
          <>
            {card.joined.map((person) => (
              <div
                className="ui-notice warn"
                key={`${person.name}-${person.at}`}
                role="status"
              >
                <Icon name="alert" />
                <p>
                  {ait(
                    language,
                    "rg_joined",
                    person.name,
                    momentText(person.at),
                  )}
                </p>
              </div>
            ))}
            <dl className="ui-kv">
              <dt>{ait(language, "rg_group")}</dt>
              <dd>{title}</dd>
              <dt>{ait(language, "rg_linked_at")}</dt>
              <dd>
                {card.linked_by_owner
                  ? ait(language, "rg_by_you", momentText(card.linked_at))
                  : momentText(card.linked_at)}
              </dd>
              <dt>{ait(language, "rg_you")}</dt>
              <dd>{inGroup(card.check?.owner_in)}</dd>
              <dt>{ait(language, "rg_manager")}</dt>
              <dd>
                {card.manager_set
                  ? inGroup(
                      card.check?.manager_in,
                      card.manager_name ?? undefined,
                    )
                  : ait(language, "rg_no_manager")}
              </dd>
              <dt>{ait(language, "rg_others")}</dt>
              <dd className={others > 0 ? "rg-warn" : undefined}>
                {card.check?.others == null
                  ? ait(language, "rg_not_checked")
                  : String(others)}
              </dd>
              {others > 0 && (
                <dd className="note">{ait(language, "rg_others_warn")}</dd>
              )}
              <dt>{ait(language, "rg_topics")}</dt>
              <dd>
                {card.topics.length === 0
                  ? ait(language, "rg_none_yet")
                  : card.topics
                      .map((topic) => topicName(language, topic))
                      .join(", ")}
              </dd>
              <dt>{ait(language, "rg_last")}</dt>
              <dd>
                {card.last_post === null
                  ? ait(language, "rg_nothing_yet")
                  : ait(
                      language,
                      "rg_last_value",
                      momentText(card.last_post.at),
                      topicName(language, card.last_post.topic),
                    )}
              </dd>
            </dl>
            <div className="ui-field">
              <label htmlFor="rg-language">
                {ait(language, "rg_language")}
              </label>
              <select
                aria-describedby="rg-language-help"
                disabled={busy}
                id="rg-language"
                onChange={(event) => {
                  const next = event.target.value === "km" ? "km" : "en";
                  void act(
                    () =>
                      api.save(propertyId, card.version, {
                        enabled: card.enabled,
                        language: next,
                      }),
                    "rg_saved_language",
                  );
                }}
                value={card.language}
              >
                <option value="en">{ait(language, "rg_lang_en")}</option>
                <option value="km">{ait(language, "rg_lang_km")}</option>
              </select>
              <p className="help" id="rg-language-help">
                {ait(language, "rg_lang_help")}
              </p>
            </div>
            <p className="ui-small ui-muted">
              {ait(language, card.enabled ? "rg_on_help" : "rg_off_help")}
            </p>
            <div className="ui-actions">
              <button
                className={card.enabled ? "ui-btn" : "ui-btn primary"}
                disabled={busy}
                onClick={() => {
                  void act(
                    () =>
                      api.save(propertyId, card.version, {
                        enabled: !card.enabled,
                        language: card.language,
                      }),
                    card.enabled ? "rg_saved_off" : "rg_saved_on",
                  );
                }}
                type="button"
              >
                {busy
                  ? ait(language, "rg_saving")
                  : ait(language, card.enabled ? "rg_turn_off" : "rg_turn_on")}
              </button>
              {forget}
            </div>
          </>
        )}
        {problem !== null && (
          <p className="ui-error" role="alert">
            {problem}
          </p>
        )}
        {done !== null && problem === null && (
          <div className="ui-notice info" role="status">
            <Icon name="check" />
            <p>{ait(language, done)}</p>
          </div>
        )}
      </div>
      {asking && (
        <Dialog
          actions={
            <button
              className="ui-btn danger"
              disabled={busy}
              onClick={() => {
                void act(
                  () => api.forget(propertyId, card.version),
                  "rg_forgotten",
                );
              }}
              type="button"
            >
              {ait(language, busy ? "rg_saving" : "rg_forget_yes")}
            </button>
          }
          busy={busy}
          closeLabel={ait(language, "rg_cancel")}
          onClose={() => {
            setAsking(false);
          }}
          title={ait(language, "rg_forget_title")}
        >
          <p>{ait(language, "rg_forget_ask", title)}</p>
        </Dialog>
      )}
    </section>
  );
}
