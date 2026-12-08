import { type FormEvent, useState } from "react";
import { momentText } from "../shell/format";
import { Icon } from "../shell/icons";
import { PageHeader } from "../shell/layouts";
import { Chip, Dialog } from "../shell/ui";
import { type Language } from "../signInText";
import {
  Done,
  FAQ,
  holds,
  NoProperty,
  pageTitle,
  type TelegramPageProps,
  usePage,
  Waiting,
} from "./parts";
import {
  FAQ_BOTS,
  type FaqBots,
  type FaqPage,
  type FaqQuestion,
  type FaqWords,
  type TelegramApi,
  telegramApi as defaultTelegramApi,
  TelegramError,
} from "./telegramClient";
import { tt } from "./text";

// ---------------------------------------------------------------- FAQ

const NO_WORDS: FaqWords = {
  for_bots: "BOTH",
  question_en: "",
  answer_en: "",
  question_km: "",
  answer_km: "",
};

function wordsOf(question: FaqQuestion | null): FaqWords {
  const from = question?.pending ?? question?.current ?? null;
  if (from === null) return NO_WORDS;
  return {
    for_bots: from.for_bots,
    question_en: from.question_en,
    answer_en: from.answer_en,
    question_km: from.question_km,
    answer_km: from.answer_km,
  };
}

export function FaqPageView({
  language,
  propertyId,
  active,
  capabilities,
  api = defaultTelegramApi,
}: TelegramPageProps) {
  const page = usePage<FaqPage>(propertyId, active, api.faq);
  const [editing, setEditing] = useState<FaqQuestion | "new" | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (propertyId === "") return <NoProperty language={language} />;
  const edit = holds(capabilities, FAQ) && page.data?.can_edit === true;
  const head = (
    <PageHeader
      actions={
        edit && (
          <button
            className="ui-btn primary"
            onClick={() => {
              setDone(null);
              setFailure(null);
              setEditing("new");
            }}
            type="button"
          >
            <Icon name="plus" small /> {tt(language, "faq_new")}
          </button>
        )
      }
    />
  );
  if (page.data === null)
    return (
      <>
        {head}
        <Waiting failed={page.failed} language={language} onRetry={page.load} />
      </>
    );
  const { questions, owner } = page.data;
  const km = language === "km";

  const approve = (question: FaqQuestion, versionId: string) => {
    if (busy) return;
    setBusy(true);
    setDone(null);
    setFailure(null);
    api.approveFaq(propertyId, versionId).then(
      (next) => {
        setBusy(false);
        page.set(next);
        setDone(tt(language, "faq_done_ok", question.number));
      },
      (error: unknown) => {
        setBusy(false);
        const status = error instanceof TelegramError ? error.status : null;
        if (status === 404 || status === 409) {
          setFailure(tt(language, "e_faq_stale"));
          page.load();
          return;
        }
        setFailure(tt(language, status === 403 ? "e_403" : "e_save"));
      },
    );
  };

  const loadStarter = () => {
    if (busy) return;
    setBusy(true);
    setDone(null);
    setFailure(null);
    api.loadFaqStarter(propertyId).then(
      (next) => {
        setBusy(false);
        page.set(next);
        setDone(tt(language, "faq_starter_done"));
      },
      (error: unknown) => {
        setBusy(false);
        const status = error instanceof TelegramError ? error.status : null;
        if (status === 409) {
          setFailure(tt(language, "e_faq_stale"));
          page.load();
          return;
        }
        setFailure(tt(language, status === 403 ? "e_403" : "e_save"));
      },
    );
  };

  return (
    <>
      {head}
      <Done text={done} />
      {failure !== null && (
        <div className="ui-notice warn" role="alert">
          <Icon name="alert" />
          <p>{failure}</p>
        </div>
      )}
      <section aria-labelledby="tg-faq" className="ui-card pad0">
        <h2 className="ui-sr" id="tg-faq">
          {pageTitle(language, "faq")}
        </h2>
        {questions.length === 0 ? (
          <div className="ui-empty">
            <p>{tt(language, "none_faq")}</p>
            {edit && (
              <>
                {/* Telegram review fix 7 (owner 17/11/2026): the button, then what happens. */}
                <button
                  className="ui-btn"
                  disabled={busy}
                  onClick={loadStarter}
                  type="button"
                >
                  {tt(language, "faq_starter")}
                </button>
                <p className="ui-muted tg-small">
                  {tt(language, "faq_starter_sub")}
                </p>
              </>
            )}
          </div>
        ) : (
          <div className="ui-tablewrap">
            <table className="ui-table">
              <thead>
                <tr>
                  <th scope="col">{tt(language, "c_no")}</th>
                  <th scope="col">{tt(language, "c_q")}</th>
                  <th className="ui-wide" scope="col">
                    {tt(language, "c_who")}
                  </th>
                  <th className="ui-wide" scope="col">
                    {tt(language, "c_ver")}
                  </th>
                  <th scope="col">
                    <span className="ui-sr">{tt(language, "edit")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {questions.map((question) => {
                  const words = question.current ?? question.pending;
                  const pending = question.pending;
                  return (
                    <tr key={question.id}>
                      <td className="ui-num">{question.number}</td>
                      <td>
                        {words === null
                          ? ""
                          : km
                            ? words.question_km
                            : words.question_en}
                        {words !== null && (
                          <span className="ui-sub2">
                            {km ? words.question_en : words.question_km}
                          </span>
                        )}
                        {pending !== null && (
                          <span className="ui-sub2">
                            <Chip icon="clock" tone="warn">
                              {tt(
                                language,
                                "faq_pend",
                                pending.proposed_by ?? "",
                              )}
                            </Chip>
                          </span>
                        )}
                      </td>
                      <td className="ui-wide">
                        {words !== null && (
                          <Chip
                            tone={
                              words.for_bots === "HIDDEN"
                                ? "neutral"
                                : words.for_bots === "BOTH"
                                  ? "info"
                                  : "ok"
                            }
                          >
                            {tt(language, `who_${words.for_bots}`)}
                          </Chip>
                        )}
                      </td>
                      <td className="ui-wide">
                        {question.current === null ? (
                          tt(language, "not_yet")
                        ) : (
                          <>
                            <span className="ui-num">
                              {tt(
                                language,
                                "ver",
                                question.current.version_number,
                              )}
                            </span>
                            <span className="ui-sub2">
                              {tt(
                                language,
                                "ok_by",
                                question.current.approved_by ?? "",
                                momentText(question.current.approved_at),
                              )}
                            </span>
                          </>
                        )}
                      </td>
                      <td>
                        <div className="ui-actions">
                          {pending !== null && owner && edit && (
                            <button
                              className="ui-btn primary"
                              disabled={busy}
                              onClick={() => {
                                approve(question, pending.version_id);
                              }}
                              type="button"
                            >
                              {tt(language, "faq_ok")}
                            </button>
                          )}
                          {edit && (
                            <button
                              className="ui-btn"
                              onClick={() => {
                                setDone(null);
                                setFailure(null);
                                setEditing(question);
                              }}
                              type="button"
                            >
                              {tt(
                                language,
                                pending !== null ? "faq_see" : "edit",
                              )}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="ui-tfoot">
          <Icon name="lock" small /> {tt(language, "faq_n")}
          {!edit && <> {tt(language, "faq_read_only")}</>}
        </p>
      </section>
      {editing !== null && (
        <FaqDialog
          api={api}
          language={language}
          onClose={() => {
            setEditing(null);
          }}
          onDone={(saved) => {
            page.set(saved.page);
            setDone(
              tt(
                language,
                saved.approved ? "faq_done_ok" : "faq_done",
                saved.number,
              ),
            );
            setEditing(null);
          }}
          onStale={() => {
            setEditing(null);
            setFailure(tt(language, "e_faq_stale"));
            page.load();
          }}
          owner={owner}
          propertyId={propertyId}
          question={editing === "new" ? null : editing}
        />
      )}
    </>
  );
}

const FAQ_FIELDS = [
  ["question_en", "q_en", 160],
  ["answer_en", "a_en", 800],
  ["question_km", "q_km", 160],
  ["answer_km", "a_km", 800],
] as const;

function FaqDialog({
  language,
  propertyId,
  question,
  owner,
  api,
  onClose,
  onDone,
  onStale,
}: {
  language: Language;
  propertyId: string;
  question: FaqQuestion | null;
  owner: boolean;
  api: TelegramApi;
  onClose: () => void;
  onDone: (saved: Awaited<ReturnType<TelegramApi["saveFaq"]>>) => void;
  onStale: () => void;
}) {
  const [words, setWords] = useState<FaqWords>(() => wordsOf(question));
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const missing = FAQ_FIELDS.some(([field]) => words[field].trim() === "");

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setShown(true);
    if (missing || busy) return;
    setBusy(true);
    setFailure(null);
    const trimmed: FaqWords = {
      for_bots: words.for_bots,
      question_en: words.question_en.trim(),
      answer_en: words.answer_en.trim(),
      question_km: words.question_km.trim(),
      answer_km: words.answer_km.trim(),
    };
    api.saveFaq(propertyId, question?.id ?? null, trimmed).then(
      (saved) => {
        setBusy(false);
        onDone(saved);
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
      submitLabel={tt(language, owner ? "faq_save_ok" : "faq_save")}
      title={
        question === null
          ? tt(language, "faq_new")
          : tt(language, "faq_ed", question.number)
      }
      wide
    >
      <div className="ui-field">
        <label htmlFor="tg-faq-who">{tt(language, "c_who")}</label>
        <select
          className="ui-sel"
          disabled={busy}
          id="tg-faq-who"
          onChange={(event) => {
            const value = event.currentTarget.value;
            const found = FAQ_BOTS.find((code) => code === value);
            if (found !== undefined)
              setWords((before) => ({ ...before, for_bots: found }));
          }}
          value={words.for_bots}
        >
          {FAQ_BOTS.map((code: FaqBots) => (
            <option key={code} value={code}>
              {tt(language, `who_${code}`)}
            </option>
          ))}
        </select>
      </div>
      {FAQ_FIELDS.map(([field, label, most]) => {
        const empty = shown && words[field].trim() === "";
        const id = `tg-faq-${field}`;
        const change = (value: string) => {
          setWords((before) => ({ ...before, [field]: value }));
        };
        return (
          <div className="ui-field" key={field}>
            <label htmlFor={id}>
              {tt(language, label)}
              <span className="req">{"*"}</span>
            </label>
            {most === 160 ? (
              <input
                aria-describedby={empty ? `${id}-err` : undefined}
                aria-invalid={empty}
                autoComplete="off"
                disabled={busy}
                id={id}
                maxLength={most}
                onChange={(event) => {
                  change(event.currentTarget.value);
                }}
                value={words[field]}
              />
            ) : (
              <textarea
                aria-describedby={empty ? `${id}-err` : undefined}
                aria-invalid={empty}
                disabled={busy}
                id={id}
                maxLength={most}
                onChange={(event) => {
                  change(event.currentTarget.value);
                }}
                rows={3}
                value={words[field]}
              />
            )}
            {empty && (
              <p className="ui-error" id={`${id}-err`}>
                {tt(language, "e_text")}
              </p>
            )}
          </div>
        );
      })}
      <p className="help">{tt(language, owner ? "faq_own_n" : "faq_mgr_n")}</p>
      {failure !== null && (
        <p className="ui-error" role="alert">
          {failure}
        </p>
      )}
    </Dialog>
  );
}
