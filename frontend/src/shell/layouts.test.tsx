// UI v81 shared layouts (owner 08/11/2026 06:55, point 1). TEST-FE-1917 to TEST-FE-1920,
// TEST-FE-2767 and TEST-FE-2768 (UI standard, DL-388: the header's tabs part), and
// TEST-FE-1940 (UX-21 to UX-24, DL-388: the card grid; owner 12/11/2026 10:47: the menu colour
// to the bottom).
import { readFileSync } from "node:fs";

import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  CardGrid,
  DetailLayout,
  FactList,
  FieldGrid,
  FormLayout,
  FullRow,
  PageHeader,
  RightNote,
} from "./layouts";
import { PageHeadContext, type PageHeadSlots } from "./pageHead";

afterEach(() => {
  cleanup();
});

function slotsOf(ownHead: PageHeadSlots["ownHead"]): PageHeadSlots {
  return {
    page: "leases",
    title: null,
    label: null,
    tabs: null,
    ownHead,
  };
}

describe("UI v81 shared layouts", () => {
  it("TEST-FE-1917 PageHeader: Back on top, then the title with its badge and summary, the buttons on the right, and 'Manager only' as text beside a button, never inside it", () => {
    render(
      <PageHeader
        actions={
          <>
            <button type="button">Renew</button>
            <button type="button">Terminate Lease</button>
            <RightNote>Manager only</RightNote>
          </>
        }
        back={<a href="#/leases">Back to Leases</a>}
        badge={<span className="ui-chip">Current</span>}
        numeric
        summary="Keo Vannak · 01/11/2026 – 31/10/2027"
        title="Lease · U206"
      />,
    );
    const head = screen.getByRole("banner");
    const children = Array.from(head.children);
    // The Back link is the first thing in the head, on its own line above the title row.
    expect(children[0]).toBe(
      screen.getByRole("link", { name: "Back to Leases" }),
    );
    const title = screen.getByRole("heading", {
      level: 1,
      name: "Lease · U206",
    });
    expect(title).toHaveClass("ui-num");
    expect(title).toHaveAttribute("data-record-title");
    // The badge sits in the title row, the summary under it, the buttons in the actions box.
    expect(title.parentElement).toContainElement(screen.getByText("Current"));
    expect(
      screen.getByText("Keo Vannak · 01/11/2026 – 31/10/2027"),
    ).toHaveClass("ui-pagehead-sub");
    const actions = head.querySelector(".ui-pagehead-actions");
    expect(actions).toContainElement(
      screen.getByRole("button", { name: "Renew" }),
    );
    // "Manager only" is plain text in the actions row; no button carries it.
    const note = screen.getByText("Manager only");
    expect(actions).toContainElement(note);
    expect(note.closest("button")).toBeNull();
    for (const button of screen.getAllByRole("button"))
      expect(button).not.toHaveTextContent("Manager");
  });

  it("TEST-FE-1918 PageHeader takes the shell's head only while its page box is on screen, and gives it back when it goes", () => {
    const ownHead = vi.fn<PageHeadSlots["ownHead"]>();
    const view = render(
      <PageHeadContext.Provider value={slotsOf(ownHead)}>
        <div className="shell-page">
          <PageHeader title="Lease · U206" />
        </div>
        <div className="shell-page" hidden>
          <PageHeader title="Customers" />
        </div>
      </PageHeadContext.Provider>,
    );
    // The page on screen owns the head: it draws the page title the shell would have drawn.
    expect(ownHead).toHaveBeenCalledWith(true);
    expect(
      screen.getByRole("heading", { name: "Lease · U206" }),
    ).toHaveAttribute("id", "page-title");
    // The hidden page's header stays quiet, so there is one page title at a time.
    expect(ownHead).not.toHaveBeenCalledWith(false);
    expect(document.querySelectorAll("#page-title")).toHaveLength(1);
    view.unmount();
    expect(ownHead).toHaveBeenLastCalledWith(false);
  });

  it("TEST-FE-1919 without a shell page box (a page on its own) PageHeader draws the head in place and claims nothing", () => {
    const ownHead = vi.fn<PageHeadSlots["ownHead"]>();
    render(
      <PageHeadContext.Provider value={slotsOf(ownHead)}>
        <PageHeader title="New Lease" summary="Draft the Lease." />
      </PageHeadContext.Provider>,
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "New Lease" }),
    ).not.toHaveAttribute("id");
    expect(ownHead).not.toHaveBeenCalled();
  });

  it("TEST-FE-2767 (UX-04, UX-16) PageHeader tabs: the page's sections are a row of link tabs under the title line and the summary, named for a screen reader, with the open tab marked", () => {
    const opened = vi.fn();
    render(
      <PageHeader
        actions={<button type="button">Import</button>}
        summary="Readings and meters."
        tabs={{
          label: "Utilities",
          items: [
            {
              key: "read",
              label: "Readings",
              href: "#/utilities",
              current: true,
            },
            {
              key: "meters",
              label: "Meters",
              href: "#/utilities/meters",
              current: false,
              onClick: opened,
            },
          ],
        }}
        title="Utilities"
      />,
    );
    const head = screen.getByRole("banner");
    const row = within(head).getByRole("navigation", { name: "Utilities" });
    // The tab row is the last part of the head: under the title line, which holds the title,
    // the summary and the buttons.
    expect(head.lastElementChild).toBe(row);
    const line = head.querySelector(".ui-pagehead-row");
    expect(line).toContainElement(
      screen.getByRole("heading", { level: 1, name: "Utilities" }),
    );
    expect(line).toContainElement(screen.getByText("Readings and meters."));
    expect(line).toContainElement(screen.getByRole("button"));
    expect(line).not.toContainElement(row);
    const tabs = within(row).getAllByRole("link");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Readings", "Meters"]);
    expect(tabs[0]).toHaveAttribute("aria-current", "page");
    expect(tabs[0]).toHaveAttribute("href", "#/utilities");
    expect(tabs[1]).not.toHaveAttribute("aria-current");
    // One look for every tab row: the underline tab, never a boxed button.
    for (const tab of tabs) expect(tab).toHaveClass("shell-tab");
    fireEvent.click(within(row).getByRole("link", { name: "Meters" }));
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it("TEST-FE-2768 (UX-05, UX-08) a menu page's PageHeader takes its title and its menu item's tabs from the shell; a header with its own title shows no menu tabs; the page's own tabs win; a hidden page draws no head", () => {
    const shell: PageHeadSlots = {
      ...slotsOf(vi.fn<PageHeadSlots["ownHead"]>()),
      title: "Long stays",
      label: "Leases",
      tabs: {
        label: "Long stays",
        items: [
          {
            key: "reservations",
            label: "Reservations",
            href: "#/reservations",
            current: false,
          },
          { key: "leases", label: "Leases", href: "#/leases", current: true },
        ],
      },
    };
    const view = render(
      <PageHeadContext.Provider value={shell}>
        <div className="shell-page">
          <PageHeader summary="Every Lease." />
        </div>
        <div className="shell-page" hidden>
          <PageHeader summary="Every Reservation." />
        </div>
      </PageHeadContext.Provider>,
    );
    // The title names the menu item and the tabs name its pages, so the open tab's name shows
    // once. A Back link still calls the page by the open tab's name.
    const title = screen.getByRole("heading", { level: 1 });
    expect(title).toHaveTextContent("Long stays");
    expect(title).toHaveAttribute("id", "page-title");
    expect(title).toHaveAttribute("data-page-label", "Leases");
    expect(title).not.toHaveAttribute("data-record-title");
    expect(
      within(screen.getByRole("navigation", { name: "Long stays" })).getByRole(
        "link",
        { name: "Leases" },
      ),
    ).toHaveAttribute("aria-current", "page");
    // The hidden page's header is empty: one title and one tab row in the whole screen.
    expect(document.querySelectorAll("h1")).toHaveLength(1);
    expect(document.querySelectorAll("nav")).toHaveLength(1);
    expect(screen.queryByText("Every Reservation.")).toBeNull();
    view.unmount();

    // A record names itself and is a level below the menu: no menu tabs.
    const record = render(
      <PageHeadContext.Provider value={shell}>
        <div className="shell-page">
          <PageHeader title="Lease · U206" />
        </div>
      </PageHeadContext.Provider>,
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "Lease · U206" }),
    ).toHaveAttribute("data-record-title");
    expect(screen.queryByRole("navigation")).toBeNull();
    record.unmount();

    // A page with sections of its own sends them; they take the place of the menu's tabs.
    render(
      <PageHeadContext.Provider value={shell}>
        <div className="shell-page">
          <PageHeader
            tabs={{
              label: "Sections",
              items: [
                { key: "a", label: "Calendar", href: "#/a", current: true },
              ],
            }}
          />
        </div>
      </PageHeadContext.Provider>,
    );
    expect(
      screen.getByRole("navigation", { name: "Sections" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Long stays" })).toBeNull();
  });

  it("TEST-FE-1920 DetailLayout, FormLayout, FieldGrid and FactList give every part its place: main and side columns, one form around the fields, two-per-row fields with full rows, and labelled facts with their notes", () => {
    const onSubmit = vi.fn((event: { preventDefault(): void }) => {
      event.preventDefault();
    });
    render(
      <>
        <DetailLayout
          main={<section aria-label="Lease">Lease card</section>}
          side={<section aria-label="Deposits">Deposits card</section>}
        />
        <FormLayout
          className="ui-leaseform"
          main={
            <FieldGrid>
              <label>
                Unit <input name="unit" />
              </label>
              <label>
                Primary tenant <input name="tenant" />
              </label>
              <FullRow>
                <button type="submit">Save as draft</button>
              </FullRow>
            </FieldGrid>
          }
          onSubmit={onSubmit}
          side={<aside aria-label="What will be billed">Billing</aside>}
        />
        <FactList
          facts={[
            { key: "unit", label: "Unit", value: "U206" },
            {
              key: "rent",
              label: "Monthly rent",
              value: "$330.00",
              note: "Fixed for the whole term",
            },
          ]}
        />
      </>,
    );
    // Detail: the main column holds the Lease card, the side column the Deposits card.
    const main = screen.getByLabelText("Lease").parentElement;
    const side = screen.getByLabelText("Deposits").parentElement;
    expect(main).toHaveClass("ui-stack");
    expect(side).toHaveClass("ui-stack", "ui-detail-side");
    expect(main?.parentElement).toHaveClass("ui-detail");
    expect(main?.parentElement).toBe(side?.parentElement);
    // Form: one form holds the fields and the side panel; Save submits it.
    const form = screen
      .getByRole("button", { name: "Save as draft" })
      .closest("form");
    expect(form).toHaveClass("ui-formlayout", "ui-leaseform");
    expect(form).toHaveAttribute("novalidate");
    expect(form).toContainElement(screen.getByLabelText("What will be billed"));
    expect(
      screen.getByLabelText("What will be billed").parentElement,
    ).toHaveClass("ui-formlayout-side");
    expect(screen.getByLabelText("Unit").closest(".ui-fields")).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "Save as draft" }).parentElement,
    ).toHaveClass("ui-span2");
    fireEvent.click(screen.getByRole("button", { name: "Save as draft" }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    // Facts: a term over each value; the note only where one is given.
    const facts = screen.getByText("Monthly rent").closest("dl");
    expect(facts).toHaveClass("ui-factlist");
    const unit = screen.getByText("Unit", { selector: "dt" }).parentElement;
    expect(unit?.querySelectorAll("dd")).toHaveLength(1);
    const rent = screen.getByText("Monthly rent").parentElement;
    expect(rent?.querySelectorAll("dd")).toHaveLength(2);
    expect(screen.getByText("Fixed for the whole term")).toHaveClass(
      "ui-factlist-note",
    );
  });

  it("TEST-FE-1940 (UX-21 to UX-24, DL-388) CardGrid has 4 columns from 920 px of its own width and 2 under it, never 3 or 5, cards of one width and height and a 12 px gap; no word of a card's name broken beside its number; the menu's colour fills its column to the bottom of the page on a wide screen", () => {
    const { container, rerender } = render(
      <CardGrid className="ui-home-kpis">
        <span>One</span>
      </CardGrid>,
    );
    // CardGrid draws the grid class and the page's own class, and nothing for a count per row.
    expect(container.firstElementChild?.className).toBe("ui-kpis ui-home-kpis");
    // UX-20 (T03b): a page that moves to CardGrid draws the very element it wrote before, byte
    // for byte: the grid class, then the page's own class, and no other attribute.
    rerender(
      <CardGrid>
        <span>One</span>
      </CardGrid>,
    );
    expect(container.innerHTML, "a plain CardGrid").toBe(
      '<div class="ui-kpis"><span>One</span></div>',
    );
    rerender(
      <CardGrid className="ui-kpis-row">
        <span>One</span>
      </CardGrid>,
    );
    expect(container.innerHTML, "a CardGrid with a page class").toBe(
      '<div class="ui-kpis ui-kpis-row"><span>One</span></div>',
    );
    // The Tasks row is a card grid too; its class gives the Tasks card look only.
    rerender(
      <CardGrid label="Tasks" tasks>
        <span>One</span>
      </CardGrid>,
    );
    expect(screen.getByRole("group", { name: "Tasks" }).className).toBe(
      "ui-kpis ui-tasks",
    );

    // The look comes from the stylesheets.
    const css = readFileSync("src/shell/screens.css", "utf8");
    const block = (text: string, start: string) => {
      const from = text.indexOf(start);
      if (from < 0) throw new Error(`No block ${start}`);
      return text.slice(from, text.indexOf("\n}\n", from));
    };
    // UX-21: the cards measure the grid, not the window: 4 a row from 920 px of the grid's own
    // width (each card one column of 4), 2 a row under it (each card two columns of 4).
    const wide = block(css, "@container cardgrid (min-width: 920px) {");
    expect(wide, "the 920 px rule of the card grid").toMatch(
      /\.ui-kpis > \* \{\s+grid-column: span 1;\s+\}/,
    );
    const grid = block(css, "\n.ui-kpis {");
    expect(grid, "the .ui-kpis rule").toContain(
      "container: cardgrid / inline-size;",
    );
    expect(grid, "the .ui-kpis rule").toContain("display: grid;");
    // UX-22: four tracks of one width, so a short last row leaves empty places at the right.
    expect(grid, "the .ui-kpis rule").toContain(
      "grid-template-columns: repeat(4, minmax(0, 1fr));",
    );
    // UX-23 (SHL-11): every row of the grid has one height.
    expect(grid, "the .ui-kpis rule").toContain("grid-auto-rows: 1fr;");
    // UX-24: a gap of 12 px.
    expect(grid, "the .ui-kpis rule").toContain("gap: 12px;");
    expect(block(css, "\n.ui-kpis > * {"), "the .ui-kpis > * rule").toContain(
      "grid-column: span 2;",
    );
    // No other rule sets the card grid's gap or a card's place, by window width or by count:
    // the grid's own rule and its 920 px rule are the only `.ui-kpis > *` rules, and no last
    // odd card fills the row (SHL-10).
    const gaps = [...css.matchAll(/(?:^|\n)\s*\.ui-kpis \{([^}]*)\}/g)]
      .map((rule) => /gap:\s*([^;]+);/.exec(rule[1] ?? "")?.[1])
      .filter((gap) => gap !== undefined);
    expect(gaps, "the gaps of the .ui-kpis rules").toEqual(["12px"]);
    expect(
      [...css.matchAll(/(?:^|\n)\s*\.ui-kpis > \* \{/g)].length,
      "the number of .ui-kpis > * rules",
    ).toBe(2);
    expect(css).not.toContain(".ui-kpis > :nth-child(odd):last-child");
    expect(css).not.toContain("ui-five");
    expect(css).not.toContain("@media (min-width: 700px)");
    expect(css).not.toContain(".ui-kpis:has(> :nth-child(");
    // A name is as wide as its longest word, so the number goes under it before a word breaks.
    const name = block(css, "\n.ui-kpi-head > .ui-kpi-label {");
    expect(name).toContain("flex-basis: min-content;");
    expect(name).toContain("overflow-wrap: break-word;");
    expect(css).not.toContain("overflow-wrap: anywhere;\n}\n\n.ui-kpi-head");
    // A very narrow card scales its number, so a long amount is not cut; since U3 (DL-313) the
    // number stays between two of the text sizes, 12 and 16 px.
    const narrow = block(css, "@container kpi (max-width: 130px) {");
    expect(narrow).toContain(
      "font-size: clamp(var(--fs-xs), 13cqi, var(--fs-body));",
    );

    const shell = readFileSync("src/shell/shell.css", "utf8");
    const column = block(
      shell,
      "@media screen and (min-width: 1081px) {\n  .shell {",
    );
    expect(column).toContain(
      "background: linear-gradient(var(--nav-bg), var(--nav-bg)) left top /",
    );
    expect(column).toContain("var(--nav-width) 100% no-repeat;");
    expect(column).toMatch(
      /html\.shell-rail \.shell \{\s+background-size: 84px 100%;/,
    );
  });
});
