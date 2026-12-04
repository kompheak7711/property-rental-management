import { type FormEvent, useState } from "react";
import { useCardLabels } from "../shell/cardLabels";
import { dayText, momentText } from "../shell/format";
import { Icon } from "../shell/icons";
import { PageHead } from "../shell/pageHead";
import { Chip, Dialog } from "../shell/ui";
import { type Language } from "../signInText";
import {
  Done,
  mayOperate,
  NoProperty,
  person,
  type TelegramPageProps,
  usePage,
  Waiting,
} from "./parts";
import {
  type LinkedTenant,
  type LinksPage,
  type TelegramApi,
  telegramApi as defaultTelegramApi,
  TelegramError,
} from "./telegramClient";
import { hasText, tt } from "./text";

// ---------------------------------------------------------------- Linked tenants

export function LinkedTenantsPage({
  language,
  propertyId,
  active,
  capabilities,
  api = defaultTelegramApi,
}: TelegramPageProps) {
  const page = usePage<LinksPage>(propertyId, active, api.links);
  const [removing, setRemoving] = useState<LinkedTenant | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const operate = mayOperate(capabilities);
  // Telegram review fix 3 (owner 17/11/2026): on a phone each table is a list of cards.
  const linkedTable = useCardLabels();
  const triesTable = useCardLabels();
  const endedTable = useCardLabels();

  if (propertyId === "") return <NoProperty language={language} />;

  const head = (
    <PageHead>
      <p>{tt(language, "links_sub")}</p>
    </PageHead>
  );
  if (page.data === null)
    return (
      <>
        {head}
        <Waiting failed={page.failed} language={language} onRetry={page.load} />
      </>
    );
  const { linked, tries, ended, rules } = page.data;
  const block = tt(language, "hours", rules.block_hours);

  return (
    <>
      {head}
      <Done text={done} />
      {stale && (
        <div className="ui-notice warn" role="status">
          <Icon name="alert" />
          <p>{tt(language, "e_rm_409")}</p>
        </div>
      )}
      {tries.length > 0 && (
        <div className="ui-notice warn" role="status">
          <Icon name="alert" />
          <p>{tt(language, "tries_t", tries.length)}</p>
        </div>
      )}
      {/* Telegram review fix 2 (owner 17/11/2026): Linked now, Failed link attempts and Ended
          links are three parts of one card; an empty part is one grey line. */}
      <section aria-labelledby="tg-links" className="ui-card pad0">
        <div className="ui-listbar">
          <h2 id="tg-links">{tt(language, "links_h")}</h2>
        </div>
        <section aria-labelledby="tg-linked">
          <h3 className="tg-part-h" id="tg-linked">
            {tt(language, "linked_now")}
          </h3>
          {linked.length === 0 ? (
            <p className="tg-part-empty">{tt(language, "none_linked")}</p>
          ) : (
            <div className="ui-tablewrap">
              <table
                className="ui-table ui-rowcards ui-rc-one"
                ref={linkedTable}
              >
                <thead>
                  <tr>
                    <th scope="col">{tt(language, "c_acc")}</th>
                    <th scope="col">{tt(language, "c_cust")}</th>
                    <th scope="col">{tt(language, "c_unit")}</th>
                    <th className="ui-wide" scope="col">
                      {tt(language, "c_lease_end")}
                    </th>
                    <th className="ui-wide" scope="col">
                      {tt(language, "c_on")}
                    </th>
                    <th className="ui-wide" scope="col">
                      {tt(language, "c_how")}
                    </th>
                    {operate && (
                      <th scope="col">
                        <span className="ui-sr">{tt(language, "remove")}</span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {linked.map((link) => (
                    <tr key={link.id}>
                      <td className="ui-num">
                        {link.phone ?? ""}
                        <span className="ui-sub2">
                          {String(link.telegram_user_id)}
                        </span>
                      </td>
                      <td>{person(link.name, "")}</td>
                      <td>{link.unit_number ?? ""}</td>
                      <td className="ui-wide ui-num">
                        {dayText(link.lease_end_date ?? link.stay_end_date)}
                        {link.booking_number !== null && (
                          <span className="ui-sub2">
                            {tt(language, "stay_n", link.booking_number)}
                          </span>
                        )}
                      </td>
                      <td className="ui-wide ui-num">
                        {momentText(link.linked_at)}
                      </td>
                      <td className="ui-wide tg-how">{tt(language, "how")}</td>
                      {operate && (
                        <td>
                          <button
                            className="ui-btn danger"
                            onClick={() => {
                              setDone(null);
                              setStale(false);
                              setRemoving(link);
                            }}
                            type="button"
                          >
                            {tt(language, "remove")}
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <section aria-labelledby="tg-tries">
          <h3 className="tg-part-h" id="tg-tries">
            {tt(language, "tries_h")}
          </h3>
          {tries.length === 0 ? (
            <p className="tg-part-empty">{tt(language, "none_tries")}</p>
          ) : (
            <div className="ui-tablewrap">
              <table
                className="ui-table ui-rowcards ui-rc-one"
                ref={triesTable}
              >
                <thead>
                  <tr>
                    <th scope="col">{tt(language, "c_phone")}</th>
                    <th scope="col">{tt(language, "c_name")}</th>
                    <th scope="col">{tt(language, "c_unit_t")}</th>
                    <th scope="col">{tt(language, "c_tries")}</th>
                    <th className="ui-wide" scope="col">
                      {tt(language, "c_last")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {tries.map((row) => (
                    <tr key={row.telegram_user_id}>
                      <td className="ui-num">
                        {row.phone ?? ""}
                        <span className="ui-sub2">
                          {String(row.telegram_user_id)}
                        </span>
                      </td>
                      <td>{row.typed_name ?? ""}</td>
                      <td>{row.typed_unit ?? ""}</td>
                      <td>
                        <span className="ui-num">{row.tries}</span>{" "}
                        {row.blocked_until === null ? (
                          <Chip tone="warn">
                            {tt(language, "left", row.tries_left)}
                          </Chip>
                        ) : (
                          <Chip tone="err">
                            {tt(
                              language,
                              "blocked",
                              momentText(row.blocked_until),
                            )}
                          </Chip>
                        )}
                      </td>
                      <td className="ui-wide ui-num">
                        {momentText(row.last_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <section aria-labelledby="tg-ended">
          <h3 className="tg-part-h">
            <span id="tg-ended">{tt(language, "ended")}</span>{" "}
            <span className="ui-muted">
              {tt(language, "ended_sub", rules.keep_days)}
            </span>
          </h3>
          {ended.length === 0 ? (
            <p className="tg-part-empty">{tt(language, "none_ended")}</p>
          ) : (
            <div className="ui-tablewrap">
              <table
                className="ui-table ui-rowcards ui-rc-one"
                ref={endedTable}
              >
                <thead>
                  <tr>
                    <th scope="col">{tt(language, "c_cust")}</th>
                    <th scope="col">{tt(language, "c_unit")}</th>
                    <th className="ui-wide" scope="col">
                      {tt(language, "c_on")}
                    </th>
                    <th scope="col">{tt(language, "c_end")}</th>
                    <th scope="col">{tt(language, "c_why")}</th>
                  </tr>
                </thead>
                <tbody>
                  {ended.map((row) => {
                    const reason = `end_${row.reason}`;
                    return (
                      <tr key={`${row.id}:${row.ended_at}`}>
                        <td>
                          {person(row.name, "")}
                          <span className="ui-sub2 ui-num">
                            {String(row.telegram_user_id)}
                          </span>
                        </td>
                        <td>{row.unit_number ?? ""}</td>
                        <td className="ui-wide ui-num">
                          {momentText(row.linked_at)}
                        </td>
                        <td className="ui-num">{momentText(row.ended_at)}</td>
                        <td>
                          {hasText(reason) ? tt(language, reason) : row.reason}
                          {row.note !== null && (
                            <span className="ui-sub2">{row.note}</span>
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
        <div className="ui-tfoot">
          <p>{tt(language, "links_n")}</p>
          <p>{tt(language, "tries_n", rules.tries, block)}</p>
        </div>
      </section>
      {removing !== null && (
        <RemoveLinkDialog
          api={api}
          language={language}
          link={removing}
          onClose={() => {
            setRemoving(null);
          }}
          onDone={(next) => {
            page.set(next);
            setDone(
              tt(
                language,
                "rm_done",
                person(removing.name, removing.phone ?? ""),
              ),
            );
            setRemoving(null);
          }}
          onStale={() => {
            setRemoving(null);
            setStale(true);
            page.load();
          }}
          propertyId={propertyId}
        />
      )}
    </>
  );
}

function RemoveLinkDialog({
  language,
  propertyId,
  link,
  api,
  onClose,
  onDone,
  onStale,
}: {
  language: Language;
  propertyId: string;
  link: LinkedTenant;
  api: TelegramApi;
  onClose: () => void;
  onDone: (next: LinksPage) => void;
  onStale: () => void;
}) {
  const [reason, setReason] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const missing = reason.trim() === "";

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setShown(true);
    if (missing || busy) return;
    setBusy(true);
    setFailure(null);
    api.removeLink(propertyId, link.id, reason.trim()).then(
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
      submitLabel={tt(language, "remove")}
      title={tt(language, "rm_t")}
    >
      <p>
        {tt(
          language,
          "rm_q",
          person(link.name, ""),
          link.unit_number ?? "",
          link.phone ?? String(link.telegram_user_id),
        )}
      </p>
      <div className="ui-field">
        <label htmlFor="tg-rm-reason">
          {tt(language, "rm_reason")}
          <span className="req">{"*"}</span>
        </label>
        <textarea
          aria-describedby={shown && missing ? "tg-rm-reason-err" : undefined}
          aria-invalid={shown && missing}
          disabled={busy}
          id="tg-rm-reason"
          maxLength={300}
          onChange={(event) => {
            setReason(event.currentTarget.value);
          }}
          placeholder={tt(language, "rm_ph")}
          rows={2}
          value={reason}
        />
        <p className="help">{tt(language, "rm_n")}</p>
        {shown && missing && (
          <p className="ui-error" id="tg-rm-reason-err">
            {tt(language, "e_reason")}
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
