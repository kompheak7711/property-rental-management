import { type FormEvent, useState } from "react";
import {
  deskReason,
  frontDeskAiApi,
  type FrontDeskAiApi,
} from "../frontdeskai/frontDeskAiClient";
import { fdt } from "../frontdeskai/text";
import { momentText } from "../shell/format";
import { Icon } from "../shell/icons";
import { PageHead } from "../shell/pageHead";
import { Chip, Dialog } from "../shell/ui";
import { type Language } from "../signInText";
import { helperReason } from "../tenanthelper/tenantHelperClient";
import { type HelperTextKey, tht } from "../tenanthelper/text";
import {
  CONTACT,
  Done,
  holds,
  NoProperty,
  pageTitle,
  person,
  type TelegramPageProps,
  usePage,
  Waiting,
} from "./parts";
import {
  type ContactDeskMark,
  type ContactMessage,
  type ContactPage,
  type TelegramApi,
  telegramApi as defaultTelegramApi,
  TelegramError,
} from "./telegramClient";
import { hasText, tt } from "./text";

// ---------------------------------------------------------------- Contact office

function botName(language: Language, bot: string): string {
  const key = `bot_${bot}`;
  return hasText(key) ? tt(language, key) : bot;
}

export function ContactOfficePage({
  language,
  propertyId,
  active,
  capabilities,
  api = defaultTelegramApi,
  deskApi = frontDeskAiApi,
}: TelegramPageProps) {
  const page = usePage<ContactPage>(propertyId, active, api.contact);
  const [tab, setTab] = useState<"NEW" | "DONE">("NEW");
  const [answering, setAnswering] = useState<{
    message: ContactMessage;
    how: "TELEGRAM" | "PHONE";
  } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const answer = holds(capabilities, CONTACT);

  if (propertyId === "") return <NoProperty language={language} />;

  const head = (
    <PageHead>
      <p>{tt(language, "contact_sub")}</p>
    </PageHead>
  );
  if (page.data === null)
    return (
      <>
        {head}
        <Waiting failed={page.failed} language={language} onRetry={page.load} />
      </>
    );
  const { waiting, answered } = page.data;
  const shown = tab === "NEW" ? waiting : answered;

  return (
    <>
      {head}
      <Done text={done} />
      {stale && (
        <div className="ui-notice warn" role="status">
          <Icon name="alert" />
          <p>{tt(language, "e_answered")}</p>
        </div>
      )}
      <section aria-labelledby="tg-contact" className="ui-card pad0">
        <div className="ui-listbar">
          <h2 className="ui-sr" id="tg-contact">
            {pageTitle(language, "contact")}
          </h2>
          <div
            aria-label={pageTitle(language, "contact")}
            className="ui-seg"
            role="group"
          >
            {(["NEW", "DONE"] as const).map((value) => (
              <button
                aria-pressed={tab === value}
                key={value}
                onClick={() => {
                  setTab(value);
                }}
                type="button"
              >
                {tt(language, `ib_${value}`)}{" "}
                <span className="ui-num">
                  {value === "NEW" ? waiting.length : answered.length}
                </span>
              </button>
            ))}
          </div>
        </div>
        {shown.length === 0 ? (
          <p className="ui-empty">
            {tt(language, tab === "NEW" ? "none_waiting" : "none_answered")}
          </p>
        ) : (
          <div className="ui-tablewrap">
            <table className="ui-table">
              <thead>
                <tr>
                  <th scope="col">{tt(language, "c_from")}</th>
                  <th className="ui-wide" scope="col">
                    {tt(language, "c_phone")}
                  </th>
                  <th scope="col">{tt(language, "c_msg")}</th>
                  <th className="ui-wide" scope="col">
                    {tt(language, "c_at")}
                  </th>
                  {tab === "NEW" && answer && (
                    <th scope="col">
                      <span className="ui-sr">{tt(language, "reply")}</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {shown.map((message) => (
                  <tr key={message.id}>
                    <td>
                      {person(message.name, "")}
                      <span className="ui-sub2">
                        <Chip
                          tone={message.bot === "TENANT" ? "info" : "neutral"}
                        >
                          {botName(language, message.bot)}
                        </Chip>
                      </span>
                      {message.unit_number !== null && (
                        <span className="ui-sub2 ui-num">
                          {message.unit_number}
                        </span>
                      )}
                    </td>
                    <td className="ui-wide ui-num">{message.phone ?? ""}</td>
                    <td>
                      {message.helper !== null && (
                        <span className="ui-sub2">
                          <Chip tone="info">
                            {tht(language, "from_helper")}
                          </Chip>
                          {helperReason(message.helper.reason) !== null && (
                            <Chip tone="warn">
                              {tht(
                                language,
                                `r_${message.helper.reason}` as HelperTextKey,
                              )}
                            </Chip>
                          )}
                        </span>
                      )}
                      {message.front_desk !== null && (
                        <span className="ui-sub2">
                          <Chip tone="info">{fdt(language, "from_desk")}</Chip>
                          {deskReason(message.front_desk.reason) !== null && (
                            <Chip tone="warn">
                              {fdt(
                                language,
                                `r_${deskReason(message.front_desk.reason) ?? "NOT_KNOWN"}`,
                              )}
                            </Chip>
                          )}
                          {tab === "NEW" && message.front_desk.late && (
                            <Chip tone="err">{fdt(language, "late")}</Chip>
                          )}
                        </span>
                      )}
                      {message.message}
                      {message.helper !== null && (
                        <span className="ui-sub2">
                          {tht(language, "ai_summary", message.helper.summary)}
                        </span>
                      )}
                      {message.front_desk !== null && (
                        <DeskMarkLines
                          language={language}
                          mark={message.front_desk}
                        />
                      )}
                      {message.answer !== null && (
                        <span className="ui-sub2">
                          {tt(
                            language,
                            `ans_${message.answer.how}`,
                            message.answer.by ?? "",
                            momentText(message.answer.at),
                          )}
                          {": "}
                          {message.answer.text}
                        </span>
                      )}
                    </td>
                    <td className="ui-wide ui-num">
                      {momentText(message.received_at)}
                    </td>
                    {tab === "NEW" && answer && (
                      <td>
                        <div className="ui-actions">
                          <button
                            className="ui-btn primary"
                            onClick={() => {
                              setDone(null);
                              setStale(false);
                              setAnswering({ message, how: "TELEGRAM" });
                            }}
                            type="button"
                          >
                            {tt(language, "reply")}
                          </button>
                          <button
                            className="ui-btn"
                            onClick={() => {
                              setDone(null);
                              setStale(false);
                              setAnswering({ message, how: "PHONE" });
                            }}
                            type="button"
                          >
                            {tt(language, "called")}
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="ui-tfoot">{tt(language, "contact_n")}</p>
      </section>
      {answering !== null && (
        <AnswerDialog
          api={api}
          deskApi={deskApi}
          how={answering.how}
          language={language}
          message={answering.message}
          onClose={() => {
            setAnswering(null);
          }}
          onDone={(next) => {
            page.set(next);
            const who = person(answering.message.name, "");
            setDone(
              tt(
                language,
                answering.how === "TELEGRAM" ? "rep_done" : "call_done",
                who,
              ),
            );
            setAnswering(null);
          }}
          onDiscarded={() => {
            setAnswering(null);
            setDone(fdt(language, "draft_discarded"));
            page.load();
          }}
          onStale={() => {
            setAnswering(null);
            setStale(true);
            page.load();
          }}
          propertyId={propertyId}
        />
      )}
    </>
  );
}

/** Front desk AI step 6 (DL-280): the person's words in English and Khmer, the AI summary and
 * the draft reply under a message the Front desk AI passed on. */
function DeskMarkLines({
  language,
  mark,
}: {
  language: Language;
  mark: ContactDeskMark;
}) {
  return (
    <>
      {mark.message_en !== null && (
        <span className="ui-sub2">
          {fdt(language, "in_en", mark.message_en)}
        </span>
      )}
      {mark.message_km !== null && (
        <span className="ui-sub2">
          {fdt(language, "in_km", mark.message_km)}
        </span>
      )}
      <span className="ui-sub2">
        {fdt(language, "ai_summary", mark.summary)}
      </span>
      {mark.draft !== null && (
        <span className="ui-sub2 ui-muted">
          {fdt(language, "draft")}
          {": "}
          {mark.draft}
        </span>
      )}
      {mark.draft === null && mark.draft_discarded && (
        <span className="ui-sub2 ui-muted">{fdt(language, "draft_gone")}</span>
      )}
    </>
  );
}

/** The AI's draft in the Reply window: Use draft fills the answer; Discard draft asks why. */
function DeskDraft({
  language,
  draft,
  busy,
  onUse,
  onDiscard,
}: {
  language: Language;
  draft: string;
  busy: boolean;
  onUse: () => void;
  onDiscard: (reason: string) => void;
}) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [shown, setShown] = useState(false);
  const missing = reason.trim() === "";
  return (
    <div className="ui-field">
      <p className="ui-small">
        <strong>{fdt(language, "draft")}</strong>
      </p>
      <p className="ui-muted">{draft}</p>
      <div className="ui-actions">
        <button
          className="ui-btn"
          disabled={busy}
          onClick={onUse}
          type="button"
        >
          {fdt(language, "draft_use")}
        </button>
        {!asking && (
          <button
            className="ui-btn link"
            disabled={busy}
            onClick={() => {
              setAsking(true);
            }}
            type="button"
          >
            {fdt(language, "draft_discard")}
          </button>
        )}
      </div>
      {asking && (
        <div className="ui-field">
          <label htmlFor="tg-draft-why">
            {fdt(language, "draft_why")}
            <span className="req">{"*"}</span>
          </label>
          <input
            aria-describedby={shown && missing ? "tg-draft-why-e" : undefined}
            aria-invalid={shown && missing}
            autoComplete="off"
            disabled={busy}
            id="tg-draft-why"
            maxLength={500}
            onChange={(event) => {
              setReason(event.currentTarget.value);
            }}
            value={reason}
          />
          {shown && missing && (
            <p className="ui-error" id="tg-draft-why-e">
              {fdt(language, "fd_need_reason")}
            </p>
          )}
          <div className="ui-actions">
            <button
              className="ui-btn danger"
              disabled={busy}
              onClick={() => {
                setShown(true);
                if (!missing) onDiscard(reason.trim());
              }}
              type="button"
            >
              {fdt(language, "draft_discard")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function AnswerDialog({
  language,
  propertyId,
  message,
  how,
  api,
  deskApi,
  onClose,
  onDone,
  onStale,
  onDiscarded,
}: {
  language: Language;
  propertyId: string;
  message: ContactMessage;
  how: "TELEGRAM" | "PHONE";
  api: TelegramApi;
  deskApi: FrontDeskAiApi;
  onClose: () => void;
  onDone: (next: ContactPage) => void;
  onStale: () => void;
  onDiscarded: () => void;
}) {
  const [words, setWords] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const missing = words.trim() === "";
  const reply = how === "TELEGRAM";

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setShown(true);
    if (missing || busy) return;
    setBusy(true);
    setFailure(null);
    api.answer(propertyId, message.id, how, words.trim()).then(
      (next) => {
        setBusy(false);
        onDone(next);
      },
      (error: unknown) => {
        setBusy(false);
        const status = error instanceof TelegramError ? error.status : null;
        if (status === 404 || status === 409) {
          onStale();
          return;
        }
        setFailure(tt(language, status === 403 ? "e_403" : "e_save"));
      },
    );
  };

  return (
    <Dialog
      busy={busy}
      closeLabel={tt(language, "cancel")}
      onClose={onClose}
      onSubmit={submit}
      submitLabel={tt(language, reply ? "send" : "save")}
      title={`${tt(language, reply ? "reply" : "called")} · ${person(message.name, "")}`}
    >
      <p className="ui-muted">{message.message}</p>
      {reply && message.front_desk?.draft != null && (
        <DeskDraft
          busy={busy}
          draft={message.front_desk.draft}
          language={language}
          onDiscard={(reason) => {
            setBusy(true);
            setFailure(null);
            deskApi.discardDraft(propertyId, message.id, reason).then(
              () => {
                setBusy(false);
                onDiscarded();
              },
              () => {
                setBusy(false);
                setFailure(fdt(language, "draft_e"));
              },
            );
          }}
          onUse={() => {
            setWords(message.front_desk?.draft ?? "");
          }}
        />
      )}
      <div className="ui-field">
        <label htmlFor="tg-answer">
          {tt(language, reply ? "rep_l" : "call_l")}
          <span className="req">{"*"}</span>
        </label>
        <textarea
          aria-describedby={shown && missing ? "tg-answer-err" : undefined}
          aria-invalid={shown && missing}
          disabled={busy}
          id="tg-answer"
          maxLength={600}
          onChange={(event) => {
            setWords(event.currentTarget.value);
          }}
          rows={3}
          value={words}
        />
        <p className="help">
          {reply
            ? tt(language, "rep_n", botName(language, message.bot))
            : tt(language, "call_n")}
        </p>
        {shown && missing && (
          <p className="ui-error" id="tg-answer-err">
            {tt(language, "e_text")}
          </p>
        )}
      </div>
      {failure !== null && (
        <p className="ui-error" role="alert">
          {failure}
        </p>
      )}
    </Dialog>
  );
}
