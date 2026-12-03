import { useState } from "react";
import { fdt } from "../frontdeskai/text";
import { momentText } from "../shell/format";
import { type ShellIcon } from "../shell/icons";
import { PageHead } from "../shell/pageHead";
import { Chip, CountCard, type Tone } from "../shell/ui";
import { useShowFromAddress } from "../shell/useHashPage";
import { type Language } from "../signInText";
import { NoProperty, type TelegramPageProps, usePage, Waiting } from "./parts";
import {
  telegramApi as defaultTelegramApi,
  TelegramError,
  type VisitInquiry,
  type VisitMonth,
  type VisitRequest,
  type VisitRequestsPage,
} from "./telegramClient";
import { type TelegramTextKey, tt } from "./text";
import {
  contactBy,
  handWords,
  isOpen,
  moveIn,
  prefers,
  shownStatus,
  statusName,
  statusTone,
  textOf,
  unitTypeName,
  waited,
} from "./visitParts";
import { VisitRequestDialog } from "./VisitRequestDialog";

function InquiryCells({
  language,
  inquiry,
}: {
  language: Language;
  inquiry: VisitInquiry;
}) {
  // Owner 14/11/2026 01:43: fewer columns, so Status and Staff fit on a laptop; the contact
  // way sits under the phone, the day wanted under the Unit type, and a note only when written.
  return (
    <>
      <td>
        {inquiry.name}
        <span className="ui-sub2">
          <span className="ui-num">{inquiry.phone}</span> ·{" "}
          <span>{contactBy(language, inquiry)}</span>
        </span>
        {inquiry.email !== null && (
          <span className="ui-sub2">{inquiry.email}</span>
        )}
      </td>
      <td>
        <span>{unitTypeName(language, inquiry)}</span> ·{" "}
        <span>{tt(language, "vr_movein", moveIn(language, inquiry))}</span>
        <span className="ui-sub2">{prefers(language, inquiry)}</span>
        {inquiry.note !== null && (
          <span className="ui-sub2 ui-muted vr-note">{inquiry.note}</span>
        )}
      </td>
    </>
  );
}

type VisitCard = "all" | "waiting" | "late" | "booked" | "mine";

const VISIT_CARDS: readonly [
  Exclude<VisitCard, "all">,
  ShellIcon,
  Tone,
  TelegramTextKey,
][] = [
  ["waiting", "clock", "info", "vr_c_waiting"],
  ["late", "alert", "err", "vr_c_late"],
  ["booked", "door", "warn", "vr_c_booked"],
  ["mine", "userplus", "ok", "vr_c_mine"],
];

const MONTH_STEPS = [
  "VISIT_BOOKED",
  "VISITED",
  "NO_SHOW",
  "RESERVED",
  "CLOSED",
  "SPAM",
] as const;

function CountTable({
  language,
  title,
  rows,
  prefix,
}: {
  language: Language;
  title: TelegramTextKey;
  rows: { code: string; count: number }[];
  prefix: string;
}) {
  return (
    <div>
      <h3>{tt(language, title)}</h3>
      {rows.length === 0 ? (
        <p className="ui-muted">{tt(language, "m_none")}</p>
      ) : (
        // A short list, not a table: it stays inside the card at every size.
        <ul className="vr-counts">
          {rows.map((row) => (
            <li key={row.code}>
              <span>{textOf(language, prefix, row.code)}</span>
              <b className="ui-num">{row.count}</b>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function monthCounts(month: VisitMonth): [TelegramTextKey, number][] {
  return [
    ["m_new", month.new],
    ["m_joined", month.joined],
    ...MONTH_STEPS.map((step): [TelegramTextKey, number] => [
      `m_${step}`,
      month.steps[step] ?? 0,
    ]),
  ];
}

/** This month, for Managers and the Owner (DL-173). */
function MonthSection({
  language,
  month,
}: {
  language: Language;
  month: VisitMonth;
}) {
  return (
    <section aria-labelledby="vr-month" className="ui-card">
      <h2 id="vr-month">
        {tt(language, "m_title")}{" "}
        <span className="ui-muted ui-num">
          {month.month.split("-").reverse().join("/")}
        </span>
      </h2>
      {/* Owner 14/11/2026 01:43: number cards in rows, not one long thin list. */}
      <ul className="vr-month">
        {monthCounts(month).map(([key, count]) => (
          <li key={key}>
            <span>{tt(language, key)}</span>
            <b className="ui-num">{count}</b>
          </li>
        ))}
      </ul>
      <div className="ui-split">
        <CountTable
          language={language}
          prefix="reason_"
          rows={month.reasons}
          title="m_reasons"
        />
        <CountTable
          language={language}
          prefix="src_"
          rows={month.sources}
          title="m_sources"
        />
      </div>
    </section>
  );
}

function inVisitCard(request: VisitRequest, card: VisitCard): boolean {
  if (card === "waiting")
    return request.status === "NEW" && request.staff_id === null;
  if (card === "late") return request.late;
  if (card === "booked") return request.status === "VISIT_BOOKED";
  if (card === "mine") return request.mine && isOpen(request);
  return request.status !== "SPAM";
}

function SendByHand({
  language,
  page,
  busy,
  onSent,
}: {
  language: Language;
  page: VisitRequestsPage;
  busy: boolean;
  onSent: (request: VisitRequest, what: "CONFIRMATION" | "REMINDER") => void;
}) {
  const [copied, setCopied] = useState<string | null>(null);
  const items = page.requests.flatMap((request) =>
    request.to_send.map((what) => ({ request, what })),
  );
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="vr-hand" className="ui-card">
      <h2 id="vr-hand">{tt(language, "sbh_title")}</h2>
      <p className="ui-muted">{tt(language, "sbh_sub")}</p>
      <ul className="ui-timeline">
        {items.map(({ request, what }) => {
          const words = handWords(request, what, page.address);
          const id = `${request.id}-${what}`;
          const allowed = page.can_work && (request.mine || page.can_manage);
          return (
            <li key={id}>
              <div>
                <strong className="ui-num">{request.number}</strong>{" "}
                {request.name} · {contactBy(language, request)}{" "}
                <span className="ui-num">{request.email ?? request.phone}</span>
                <small>{textOf(language, "what_", what)}</small>
                <p className="ui-sub2" style={{ whiteSpace: "pre-line" }}>
                  {words}
                </p>
                <div className="ui-actions">
                  <button
                    className="ui-btn"
                    onClick={() => {
                      // A browser without a clipboard here fails quietly; the words stay on screen.
                      void Promise.resolve()
                        .then(() => navigator.clipboard.writeText(words))
                        .then(() => {
                          setCopied(id);
                        })
                        .catch(() => {
                          setCopied(null);
                        });
                    }}
                    type="button"
                  >
                    {tt(language, copied === id ? "sbh_copied" : "sbh_copy")}
                  </button>
                  {allowed && (
                    <button
                      className="ui-btn primary"
                      disabled={busy}
                      onClick={() => {
                        onSent(
                          request,
                          what === "REMINDER" ? "REMINDER" : "CONFIRMATION",
                        );
                      }}
                      type="button"
                    >
                      {tt(language, "sbh_sent")}
                    </button>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function VisitRequestsPageView({
  language,
  propertyId,
  active,
  capabilities,
  api = defaultTelegramApi,
}: TelegramPageProps) {
  const page = usePage<VisitRequestsPage>(
    propertyId,
    active,
    api.visitRequests,
  );
  const [card, setCardState] = useState<VisitCard>("all");
  // UI v81 round 11: Home's "Viewing requests waiting" card opens "#/visitreqs?show=waiting"; a
  // card chosen by hand is kept in the address too.
  const keepShow = useShowFromAddress("visitreqs", (show) => {
    const asked = VISIT_CARDS.find(([value]) => value === show)?.[0];
    if (asked !== undefined || show === "all") setCardState(asked ?? "all");
  });
  const setCard = (next: VisitCard) => {
    setCardState(next);
    keepShow(next === "all" ? null : next);
  };
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  if (propertyId === "") return <NoProperty language={language} />;
  const head = (
    <PageHead>
      <p>{tt(language, "vr_sub")}</p>
    </PageHead>
  );
  if (page.data === null)
    return (
      <>
        {head}
        <Waiting failed={page.failed} language={language} onRetry={page.load} />
      </>
    );
  const data = page.data;
  const requests = data.requests.filter((request) =>
    inVisitCard(request, card),
  );
  const markSent = (
    request: VisitRequest,
    what: "CONFIRMATION" | "REMINDER",
  ) => {
    setBusy(true);
    setFailure(null);
    api.visitStep(propertyId, request.id, "sent", { what }).then(
      (done) => {
        setBusy(false);
        page.set(done.page);
      },
      (error: unknown) => {
        setBusy(false);
        const status = error instanceof TelegramError ? error.status : null;
        setFailure(
          tt(
            language,
            status === 403 ? "e_403" : status === 409 ? "e_vr_stale" : "e_save",
          ),
        );
        page.load();
      },
    );
  };
  const cardName = VISIT_CARDS.find(([value]) => value === card)?.[3];
  return (
    <>
      {head}
      <div className="ui-kpis">
        {VISIT_CARDS.map(([value, icon, tone, key]) => (
          <CountCard
            icon={icon}
            key={value}
            label={tt(language, key)}
            onPress={() => {
              setCard(card === value ? "all" : value);
            }}
            pressed={card === value}
            tone={tone}
            value={
              data.requests.filter((request) => inVisitCard(request, value))
                .length
            }
          />
        ))}
      </div>
      {failure !== null && (
        <p className="ui-error" role="alert">
          {failure}
        </p>
      )}
      <SendByHand
        busy={busy}
        language={language}
        onSent={markSent}
        page={data}
      />
      <section aria-labelledby="vr-list" className="ui-card pad0">
        <div className="ui-listbar">
          <h2 id="vr-list">
            {tt(language, "vr_title")}{" "}
            <span className="ui-muted ui-num">
              {tt(language, "vr_n", requests.length)}
            </span>
          </h2>
          {cardName !== undefined && (
            <>
              <span className="ui-muted">
                {tt(language, "vr_showing", tt(language, cardName))}
              </span>
              <button
                className="ui-btn link"
                onClick={() => {
                  setCard("all");
                }}
                type="button"
              >
                {tt(language, "vr_show_all")}
              </button>
            </>
          )}
        </div>
        {requests.length === 0 ? (
          <p className="ui-empty">{tt(language, "vr_none")}</p>
        ) : (
          <div className="ui-tablewrap">
            <table className="ui-table fit vr-list">
              <thead>
                <tr>
                  <th scope="col">{tt(language, "vr_col_req")}</th>
                  <th scope="col">{tt(language, "vr_col_wait")}</th>
                  <th scope="col">{tt(language, "vr_col_who")}</th>
                  <th scope="col">{tt(language, "vr_col_wants")}</th>
                  <th scope="col">{tt(language, "vr_col_status")}</th>
                  <th scope="col">{tt(language, "vr_col_staff")}</th>
                </tr>
              </thead>
              <tbody>
                {requests.map((request) => [
                  <tr
                    className="ui-row"
                    key={request.id}
                    onClick={() => {
                      setOpenId(request.id);
                    }}
                  >
                    <td>
                      <button
                        aria-label={tt(language, "vr_open", request.number)}
                        className="ui-btn link ui-num"
                        onClick={(event) => {
                          event.stopPropagation();
                          setOpenId(request.id);
                        }}
                        type="button"
                      >
                        {request.number}
                      </button>
                      <span className="ui-sub2 ui-num">
                        {momentText(request.received_at)}
                      </span>
                      {request.front_desk !== null && (
                        <span className="ui-sub2">
                          <Chip tone="info">{fdt(language, "filled")}</Chip>
                        </span>
                      )}
                    </td>
                    <td className="ui-num">{waited(language, request)}</td>
                    <InquiryCells inquiry={request} language={language} />
                    <td>
                      <Chip tone={statusTone(shownStatus(request))}>
                        {statusName(language, shownStatus(request))}
                      </Chip>
                    </td>
                    <td>{request.staff ?? tt(language, "vr_nobody")}</td>
                  </tr>,
                  ...request.joined.map((kid) => (
                    <tr className="ui-joined" key={kid.id}>
                      <td>
                        <span className="ui-num">{kid.number}</span>
                        <span className="ui-sub2">
                          {tt(language, "vr_joins", request.number)}
                        </span>
                      </td>
                      <td />
                      <InquiryCells inquiry={kid} language={language} />
                      <td>
                        <Chip tone="neutral">{tt(language, "vst_JOINED")}</Chip>
                      </td>
                      <td />
                    </tr>
                  )),
                ])}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {data.month !== null && (
        <MonthSection language={language} month={data.month} />
      )}
      <p className="ui-muted">{tt(language, "vr_how")}</p>
      {openId !== null && (
        <VisitRequestDialog
          api={api}
          mayReserve={
            capabilities === null ||
            (capabilities.has("reservations.create") &&
              capabilities.has("payments.record"))
          }
          language={language}
          onClose={() => {
            setOpenId(null);
          }}
          onPage={page.set}
          page={data}
          propertyId={propertyId}
          requestId={openId}
        />
      )}
    </>
  );
}
