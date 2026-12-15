// UI v81 shared layouts (owner 08/11/2026 06:55): built once from design v81, then every page
// moves onto them. PageHeader (Back link on top; title, status badge and one-line summary on
// the left; the buttons on the right, with "Manager only" as text beside a button, never inside
// it), DetailLayout (two columns, about 60/40, one column under 1024 px), FormLayout (a grid of
// fields, two short fields per row on a desktop and one on a phone; the summary panel on the
// right stays in view while scrolling), CardGrid and ListLayout (the card rules of round 3 and
// the list page whose table scrolls while the top stays). Layout only: nothing here changes
// what a page saves.

import {
  type FormEvent,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { type HeaderTabs, PageHeadContext } from "./pageHead";

export type { HeaderTab, HeaderTabs } from "./pageHead";

/** Whether this element sits in a shell page box, and whether that box is on screen. */
function boxState(node: HTMLElement | null): {
  inBox: boolean;
  shown: boolean;
} {
  const box = node?.closest<HTMLElement>(".shell-page") ?? null;
  return { inBox: box !== null, shown: box === null ? true : !box.hidden };
}

export function PageHeader({
  back,
  title,
  badge,
  summary,
  actions,
  numeric = false,
  lead,
  tabs,
  shellHead = false,
}: {
  /** The "Back to X" link, on its own line above the title. */
  back?: ReactNode;
  /** A record, a form or Home names itself. A menu page leaves this out: the shell then gives
   *  the title and the menu item's tabs (UI standard UX-05). */
  title?: ReactNode;
  /** The status chip beside the title. */
  badge?: ReactNode;
  /** The one-line summary under the title. */
  summary?: ReactNode;
  /** The buttons on the right; a `RightNote` beside a button says who may use it. */
  actions?: ReactNode;
  /** A title with a number in it (a document number) uses the number font. */
  numeric?: boolean;
  /** A picture left of the title and summary, such as an AI's face (DL-367). */
  lead?: ReactNode;
  /** The page's own sections as tabs, under the title line and the summary (UX-04). Left out,
   *  a menu page shows the tabs of its menu item. */
  tabs?: HeaderTabs;
  /** Only the shell sets this, on the header it draws for a page that draws none (UX-01): that
   *  header is the page title. */
  shellHead?: boolean;
}) {
  const slots = useContext(PageHeadContext);
  const anchor = useRef<HTMLElement>(null);
  const tabRow = useRef<HTMLElement>(null);
  const [owner, setOwner] = useState(false);
  const [away, setAway] = useState(false);
  // While the page is on screen the shell draws no page title and no tab bar: this header is
  // the page's head. Looked at again after each page change (the shell's page box hides).
  useLayoutEffect(() => {
    const { inBox, shown } = boxState(anchor.current);
    const owns = inBox && shown;
    setOwner(owns);
    setAway(inBox && !shown);
    if (!owns) return;
    slots.ownHead(true);
    return () => {
      slots.ownHead(false);
    };
  }, [slots, slots.page]);
  const menuPage = title === undefined;
  const heading = menuPage ? slots.title : title;
  const row = tabs ?? (menuPage ? slots.tabs : null);
  const openTab = row?.items.find((tab) => tab.current)?.key;
  // UX-19: a long tab row slides sideways in its own box, and the open tab is brought into
  // view when the page or the tab changes (the row scrolls; the page does not move).
  useEffect(() => {
    const strip = tabRow.current;
    const open = strip?.querySelector<HTMLElement>('[aria-current="page"]');
    if (strip === null || open === null || open === undefined) return;
    if (strip.scrollWidth <= strip.clientWidth) return;
    const at =
      open.getBoundingClientRect().left -
      strip.getBoundingClientRect().left +
      strip.scrollLeft;
    strip.scrollLeft = Math.max(
      0,
      at - (strip.clientWidth - open.offsetWidth) / 2,
    );
  }, [openTab, slots.page, away]);
  // UX-08: a hidden page draws no head, so a screen has one title.
  if (away) return <header className="ui-pagehead" hidden ref={anchor} />;
  const text = (
    <div className="ui-pagehead-text">
      <div className="ui-hrow">
        {heading !== null && (
          <h1
            className={
              numeric ? "ui-pagehead-title ui-num" : "ui-pagehead-title"
            }
            data-page-label={menuPage ? (slots.label ?? undefined) : undefined}
            data-record-title={menuPage ? undefined : ""}
            id={owner || shellHead ? "page-title" : undefined}
          >
            {heading}
          </h1>
        )}
        {badge}
      </div>
      {summary !== undefined && summary !== null && summary !== false && (
        <p className="ui-pagehead-sub">{summary}</p>
      )}
    </div>
  );
  return (
    <header className="ui-pagehead" ref={anchor}>
      {back}
      <div className="ui-pagehead-row">
        {lead === undefined ? (
          text
        ) : (
          <div className="ui-pagehead-lead">
            {lead}
            {text}
          </div>
        )}
        {actions !== undefined && actions !== null && actions !== false && (
          <div className="ui-actions ui-pagehead-actions">{actions}</div>
        )}
      </div>
      {row !== null && (
        <nav aria-label={row.label} className="shell-tabs" ref={tabRow}>
          {row.items.map((tab) => (
            <a
              aria-current={tab.current ? "page" : undefined}
              className="shell-tab"
              href={tab.href}
              key={tab.key}
              onClick={tab.onClick}
            >
              {tab.label}
            </a>
          ))}
        </nav>
      )}
    </header>
  );
}

/** Plain text beside a button in the actions row, such as "Manager only"; never inside it. */
export function RightNote({ children }: { children: ReactNode }) {
  return <span className="ui-only">{children}</span>;
}

/**
 * A button and the note beside it as one unit (owner 23/11/2026, phone button fixes): when the
 * row wraps on a phone they wrap together, so "Manager only" never ends up beside another
 * button. Where the line is too short for both, the note goes under its own button. The note
 * stays plain text outside the button.
 *
 * UI standard UX-15 (DL-392): a user without the right sees the button disabled with the note
 * beside it (`locked`); a user with the right sees the button alone, with no note.
 */
export function WithNote({
  children,
  note,
  locked,
  className,
}: {
  /** The button. */
  children: ReactNode;
  /** The words beside it, such as "Manager only". */
  note: ReactNode;
  /** True when the user does not have the right: the note shows. False: no note. */
  locked: boolean;
  /** More classes for the unit, such as "ui-nophone". */
  className?: string;
}) {
  return (
    <span
      className={
        className === undefined ? "ui-withnote" : `ui-withnote ${className}`
      }
    >
      {children}
      {locked && <RightNote>{note}</RightNote>}
    </span>
  );
}

/** A record page: the main cards on the left (about 60%), the side cards on the right. */
export function DetailLayout({
  main,
  side,
}: {
  main: ReactNode;
  side: ReactNode;
}) {
  return (
    <div className="ui-detail">
      <div className="ui-stack">{main}</div>
      <div className="ui-stack ui-detail-side">{side}</div>
    </div>
  );
}

/**
 * An overview page (UI standard UX-33): its section cards in two equal columns, the cards of
 * one row at one height, and one column under 1024 px. A card that is alone in its row has the
 * class `wide` and takes the full row.
 */
export function OverviewGrid({ children }: { children: ReactNode }) {
  return <div className="ui-overview">{children}</div>;
}

/**
 * A form page: the fields card on the left, the summary panel on the right, which stays in
 * view while the fields scroll. The whole page is one form, so Enter and the buttons work.
 */
export function FormLayout({
  main,
  side,
  onSubmit,
  className,
  label,
}: {
  main: ReactNode;
  side: ReactNode;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  className?: string;
  /** The form's name for a screen reader, when no title inside it names it. */
  label?: string;
}) {
  return (
    <form
      aria-label={label}
      className={
        className === undefined ? "ui-formlayout" : `ui-formlayout ${className}`
      }
      noValidate
      onSubmit={onSubmit}
    >
      <div className="ui-stack">{main}</div>
      <div className="ui-stack ui-formlayout-side">{side}</div>
    </form>
  );
}

/** The fields of a form card: two short fields per row on a desktop, one per row on a phone. */
export function FieldGrid({ children }: { children: ReactNode }) {
  return <div className="ui-fields">{children}</div>;
}

/** A field that takes the whole row (a long text, a choice list, the buttons). */
export function FullRow({ children }: { children: ReactNode }) {
  return <div className="ui-span2">{children}</div>;
}

/**
 * The facts of a record in columns (design v81 .facts): a small label over each value, with an
 * optional note under it. As many columns as fit, one on a phone.
 */
export interface Fact {
  key: string;
  label: ReactNode;
  value: ReactNode;
  note?: ReactNode;
}

export function FactList({ facts }: { facts: readonly Fact[] }) {
  return (
    <dl className="ui-factlist">
      {facts.map((fact) => (
        <div key={fact.key}>
          <dt>{fact.label}</dt>
          <dd>{fact.value}</dd>
          {fact.note !== undefined &&
            fact.note !== null &&
            fact.note !== false && (
              <dd className="ui-factlist-note">{fact.note}</dd>
            )}
        </div>
      ))}
    </dl>
  );
}

/**
 * The number cards of a page (UI standard UX-20 to UX-24, DL-388). The grid measures its own
 * width, not the window's: 4 cards a row when it is 920 px wide or more, 2 a row when it is
 * narrower, never 3 and never 5. Every card has one width and one height; a last row that is
 * not full is left-aligned, with empty places. The gap is 12 px. The rules are `.ui-kpis` in
 * screens.css. `tasks` gives the Home Tasks cards their look, not a count per row. A `label`
 * names the cards as one group; `list` makes the grid a list whose cards are list items (the
 * Telegram health cards). `className` adds a page's own card look (the Home cards, the
 * Financial summary row, the Payments cards, the Units and Parking rows `ui-kpis-row`, the AI
 * team staff cards `ao-staff-row`).
 */
export function CardGrid({
  children,
  tasks = false,
  list = false,
  label,
  className,
}: {
  children: ReactNode;
  tasks?: boolean;
  list?: boolean;
  label?: string;
  className?: string;
}) {
  const classes = ["ui-kpis", tasks ? "ui-tasks" : "", className ?? ""]
    .filter((name) => name !== "")
    .join(" ");
  return (
    <div
      aria-label={label}
      className={classes}
      role={list ? "list" : label === undefined ? undefined : "group"}
    >
      {children}
    </div>
  );
}

/**
 * A list page's table card (round 3): the bar with the count and filters on top, then the
 * table, which scrolls in its own area on a desktop while the top of the page stays
 * (shell/tableFit.ts sets the height).
 */
export function ListLayout({
  bar,
  children,
  labelledBy,
}: {
  bar?: ReactNode;
  children: ReactNode;
  labelledBy?: string;
}) {
  return (
    <section aria-labelledby={labelledBy} className="ui-card pad0 ui-list">
      {bar}
      <div className="ui-tablewrap">{children}</div>
    </section>
  );
}
