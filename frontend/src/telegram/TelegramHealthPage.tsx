import { useState } from "react";
import { momentText } from "../shell/format";
import { Icon } from "../shell/icons";
import { PageHead } from "../shell/pageHead";
import { Chip } from "../shell/ui";
import {
  Done,
  errorText,
  mayOperate,
  NoProperty,
  type TelegramPageProps,
  usePage,
  Waiting,
  when,
} from "./parts";
import {
  type HealthPage,
  telegramApi as defaultTelegramApi,
  TelegramError,
} from "./telegramClient";
import { hasText, tt } from "./text";

// ---------------------------------------------------------------- Telegram health

export function TelegramHealthPage({
  language,
  propertyId,
  active,
  capabilities,
  api = defaultTelegramApi,
}: TelegramPageProps) {
  const page = usePage<HealthPage>(propertyId, active, api.health);
  const [done, setDone] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const operate = mayOperate(capabilities);

  if (propertyId === "") return <NoProperty language={language} />;

  const head = (
    <PageHead>
      <p>{tt(language, "h_sub")}</p>
    </PageHead>
  );
  // Telegram review fix 6 (owner 17/11/2026): who sees this page is a small line at its foot,
  // not beside the tabs.
  const lock = (
    <p className="ui-muted tg-foot-note">
      <Icon name="lock" small /> {tt(language, "h_lock")}
    </p>
  );
  if (page.data === null)
    return (
      <>
        {head}
        <Waiting failed={page.failed} language={language} onRetry={page.load} />
      </>
    );
  const health = page.data;
  const lastPull = health.pulls[0];

  const retry = (messageId: string, to: string) => {
    if (busy !== null) return;
    setBusy(messageId);
    setDone(null);
    setFailure(null);
    api.retry(propertyId, messageId).then(
      (next) => {
        setBusy(null);
        page.set(next);
        setDone(tt(language, "retry_done", to));
      },
      (error: unknown) => {
        setBusy(null);
        const status = error instanceof TelegramError ? error.status : null;
        if (status === 404 || status === 409) {
          setFailure(tt(language, "e_retry_409"));
          page.load();
          return;
        }
        setFailure(tt(language, status === 403 ? "e_403" : "e_save"));
      },
    );
  };

  const kpis: [string, string, string, boolean][] = [
    [
      tt(language, "k_pull"),
      health.last_pull_at === null
        ? tt(language, "k_pull_not_yet")
        : momentText(health.last_pull_at),
      lastPull === undefined
        ? ""
        : tt(language, "k_pull_s", lastPull.items_saved),
      health.last_pull_outcome === "FAILED" || health.last_pull_at === null,
    ],
    [
      tt(language, "k_wait"),
      String(health.outbox_waiting),
      tt(language, "k_wait_s"),
      false,
    ],
    [
      tt(language, "k_bad"),
      String(health.outbox_failing_12h),
      tt(language, "k_bad_s"),
      health.outbox_failing_12h > 0,
    ],
    [
      tt(language, "k_old"),
      String(health.relay_dropped),
      tt(language, "k_old_s"),
      health.relay_dropped > 0,
    ],
  ];

  return (
    <>
      {head}
      <Done text={done} />
      {failure !== null && (
        <p className="ui-error" role="alert">
          {failure}
        </p>
      )}
      <div className="ui-kpis" role="list">
        {kpis.map(([label, value, note, bad]) => (
          <div
            className={`ui-kpi ${bad ? "err" : "ok"}`}
            key={label}
            role="listitem"
          >
            <span className="ui-kpi-label">{label}</span>
            <span
              className={`ui-kpi-value ui-num ui-kpi-words${/\d/.test(value) ? "" : " tg-kpi-small"}`}
            >
              {value}
            </span>
            <span className="ui-kpi-note">{note}</span>
          </div>
        ))}
      </div>
      {health.last_pull_outcome === "FAILED" &&
        health.last_pull_at !== null && (
          <div className="ui-notice warn" role="status">
            <Icon name="alert" />
            <p>
              {tt(
                language,
                "last_err",
                momentText(health.last_pull_at),
                errorText(language, health.last_pull_error),
              )}
            </p>
          </div>
        )}
      <section aria-labelledby="tg-bots" className="ui-card pad0">
        <div className="ui-listbar">
          <h2 id="tg-bots">{tt(language, "bots")}</h2>
        </div>
        <div className="ui-tablewrap">
          {/* Administration review fix 6: one card per bot on a phone. */}
          <table className="ui-table ui-rowcards">
            <thead>
              <tr>
                <th scope="col">{tt(language, "c_bot")}</th>
                <th scope="col">{tt(language, "c_state")}</th>
                <th scope="col">{tt(language, "c_in")}</th>
                <th scope="col">{tt(language, "c_out")}</th>
              </tr>
            </thead>
            <tbody>
              {health.bots.map((bot) => {
                const name = `bot_${bot.code}`;
                return (
                  <tr key={bot.code}>
                    <td>{hasText(name) ? tt(language, name) : bot.name}</td>
                    <td>
                      {/* Telegram review fix 6: a bot that has never sent or received a message is
                          not shown as Working. */}
                      {bot.failing ? (
                        <Chip icon="alert" tone="err">
                          {tt(language, "problem")}
                        </Chip>
                      ) : bot.last_in === null && bot.last_out === null ? (
                        <Chip tone="neutral">{tt(language, "not_used")}</Chip>
                      ) : (
                        <Chip tone="ok">{tt(language, "working")}</Chip>
                      )}
                    </td>
                    <td
                      className="ui-num ui-rc-wide"
                      data-label={tt(language, "c_in")}
                    >
                      {when(bot.last_in, language)}
                    </td>
                    <td
                      className="ui-num ui-rc-wide"
                      data-label={tt(language, "c_out")}
                    >
                      {when(bot.last_out, language)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="ui-tfoot">{tt(language, "keys")}</p>
      </section>
      <section aria-labelledby="tg-outbox" className="ui-card pad0">
        <div className="ui-listbar">
          <h2 id="tg-outbox">{tt(language, "outbox")}</h2>
        </div>
        {health.outbox.length === 0 ? (
          <p className="ui-empty">{tt(language, "none_outbox")}</p>
        ) : (
          <div className="ui-tablewrap">
            <table className="ui-table">
              <thead>
                <tr>
                  <th scope="col">{tt(language, "c_to")}</th>
                  <th scope="col">{tt(language, "c_since")}</th>
                  <th className="ui-wide" scope="col">
                    {tt(language, "c_tries")}
                  </th>
                  <th scope="col">{tt(language, "c_err")}</th>
                  <th scope="col">{tt(language, "c_state")}</th>
                </tr>
              </thead>
              <tbody>
                {health.outbox.map((message) => {
                  const bot = `bot_${message.bot}`;
                  const to =
                    message.to === null
                      ? tt(language, "to_chat")
                      : [message.to.name, message.to.unit_number]
                          .filter(Boolean)
                          .join(", ");
                  return (
                    <tr key={message.id}>
                      <td>
                        {to}
                        <span className="ui-sub2">
                          {hasText(bot) ? tt(language, bot) : message.bot}
                          {" · "}
                          {message.text_code}
                        </span>
                      </td>
                      <td className="ui-num">
                        {momentText(message.created_at)}
                      </td>
                      <td className="ui-wide ui-num">{message.tries}</td>
                      <td>
                        {errorText(language, message.last_error)}
                        {message.last_try_at !== null && (
                          <span className="ui-sub2 ui-num">
                            {momentText(message.last_try_at)}
                          </span>
                        )}
                      </td>
                      <td>
                        {message.retried ? (
                          <Chip tone="neutral">{tt(language, "retried")}</Chip>
                        ) : (
                          <Chip
                            tone={message.status === "GAVE_UP" ? "err" : "warn"}
                          >
                            {tt(language, `st_${message.status}`)}
                          </Chip>
                        )}
                        {operate &&
                          message.status === "GAVE_UP" &&
                          !message.retried && (
                            <>
                              {" "}
                              <button
                                className="ui-btn"
                                disabled={busy !== null}
                                onClick={() => {
                                  retry(message.id, to);
                                }}
                                type="button"
                              >
                                {tt(language, "retry")}
                              </button>
                            </>
                          )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="ui-tfoot">{tt(language, "outbox_n")}</p>
      </section>
      <section aria-labelledby="tg-pulls" className="ui-card pad0">
        <div className="ui-listbar">
          <h2 id="tg-pulls">{tt(language, "pulls")}</h2>
        </div>
        {health.pulls.length === 0 ? (
          <p className="ui-empty">{tt(language, "none_pulls")}</p>
        ) : (
          <div className="ui-tablewrap">
            <table className="ui-table">
              <thead>
                <tr>
                  <th scope="col">{tt(language, "c_at")}</th>
                  <th scope="col">{tt(language, "c_items")}</th>
                  <th scope="col">{tt(language, "c_res")}</th>
                </tr>
              </thead>
              <tbody>
                {health.pulls.map((run) => {
                  const outcome = `pull_${run.outcome}`;
                  return (
                    <tr key={run.started_at}>
                      <td className="ui-num">{momentText(run.started_at)}</td>
                      <td className="ui-num">{run.items_saved}</td>
                      <td>
                        {run.outcome === "OK" ? (
                          <Chip tone="ok">{tt(language, "pull_OK")}</Chip>
                        ) : (
                          <Chip tone="err">
                            {hasText(outcome)
                              ? tt(language, outcome)
                              : run.outcome}
                          </Chip>
                        )}
                        {run.error_code !== null && (
                          <span className="ui-sub2">
                            {errorText(language, run.error_code)}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {lock}
    </>
  );
}
