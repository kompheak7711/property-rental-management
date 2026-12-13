// UI standard UX-16 (DL-388, replaces owner 12/11/2026): the look of the sub-tab row. TEST-FE-1933.
// The sub-tabs are underline tabs with the look of the header's tab row (.shell-tab in
// shell/shell.css): a line under the row and a green line under the open tab, with no box, no
// fill and no pill at any width.
//
// The test was written on the Approvals tabs. Since DL-222 (a short-stay damage charge needs no
// approval) the Approvals page has one view and no tabs, so the test draws the shared parts
// themselves, as Settings and Users and access use them.
import { readFileSync } from "node:fs";

import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SubTabPanel, SubTabs } from "./ui";

afterEach(() => {
  cleanup();
});

/** A stylesheet without its comments. */
function sheet(path: string): string {
  return readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
}

/** The declarations of every rule with exactly this selector outside a media query, each as
 *  "property: value" with its spaces made single. */
function declarations(css: string, selector: string): string[] {
  const found: string[] = [];
  let start = css.indexOf(`\n${selector} {`);
  while (start >= 0) {
    const open = css.indexOf("{", start);
    const body = css.slice(open + 1, css.indexOf("}", open));
    for (const part of body.split(";")) {
      const declaration = part.replace(/\s+/g, " ").trim();
      if (declaration !== "") found.push(declaration);
    }
    start = css.indexOf(`\n${selector} {`, open);
  }
  if (found.length === 0) throw new Error(`No rule ${selector}`);
  return found;
}

/** Every rule of the stylesheet, also those inside a media query: its selector and its body. */
function allRules(css: string): { selector: string; body: string }[] {
  return [...css.matchAll(/([^{};]*)\{([^{}]*)\}/g)].map((match) => ({
    selector: (match[1] ?? "").replace(/\s+/g, " ").trim(),
    body: match[2] ?? "",
  }));
}

describe("Sub-tabs (UI v81)", () => {
  it("TEST-FE-1933 (UX-16, DL-388) the sub-tabs are underline tabs with the header tabs' look: a line under the row and a green line under the open tab, no box, no fill and no pill at any width; the count is a plain number; the panel under them is a stack", () => {
    render(
      <>
        <SubTabs
          current="rules"
          idPrefix="test-tab"
          label="Parts of Business"
          onChange={vi.fn()}
          tabs={[
            { id: "general", label: "General" },
            { id: "rules", label: "Business rules", count: 75 },
          ]}
        />
        <SubTabPanel id="rules" idPrefix="test-tab">
          <div className="ui-kpis">Cards</div>
          <section className="ui-card">List</section>
          <div className="ui-notice info">Note</div>
        </SubTabPanel>
      </>,
    );
    const row = screen.getByRole("tablist", { name: "Parts of Business" });
    expect(row).toHaveClass("ui-subtabs");
    expect(
      within(row)
        .getAllByRole("tab")
        .map((each) => each.textContent),
    ).toEqual(["General", "Business rules75"]);
    const chosenTab = within(row).getByRole("tab", { name: /Business rules/ });
    expect(chosenTab).toHaveAttribute("aria-selected", "true");
    expect(within(chosenTab).getByText("75")).toHaveClass(
      "ui-subtab-count",
      "ui-num",
    );

    // Each part is the panel's own child, so the stack spaces them.
    const panel = screen.getByRole("tabpanel");
    expect(panel).toHaveClass("ui-stack");
    expect(Array.from(panel.children).map((part) => part.className)).toEqual([
      "ui-kpis",
      "ui-card",
      "ui-notice info",
    ]);

    // The look comes from the stylesheets. A sub-tab has every declaration of the header's tab
    // (.shell-tab); the open one gets the green line and the heading colour, never a fill; the
    // row has the 1 px line under it.
    const shell = sheet("src/shell/shell.css");
    const css = sheet("src/shell/screens.css");
    const tab = declarations(css, '.ui-subtabs [role="tab"]');
    for (const declaration of declarations(shell, ".shell-tab"))
      expect
        .soft(
          tab,
          `UX-16: the sub-tab must have the header tab's look; ".ui-subtabs [role="tab"]" lacks "${declaration};"`,
        )
        .toContain(declaration);
    const chosen = declarations(
      css,
      '.ui-subtabs [role="tab"][aria-selected="true"]',
    );
    for (const declaration of [
      "border-bottom-color: var(--primary)",
      "color: var(--heading)",
    ])
      expect
        .soft(
          chosen,
          `UX-16: the open sub-tab must have the header's open tab look; ".ui-subtabs [role="tab"][aria-selected="true"]" lacks "${declaration};"`,
        )
        .toContain(declaration);
    expect
      .soft(
        chosen.filter((declaration) => declaration.startsWith("background")),
        "UX-16: the open sub-tab has no fill",
      )
      .toEqual([]);
    expect
      .soft(
        declarations(css, ".ui-subtabs"),
        'UX-16: the sub-tab row must have the header tab row\'s line; ".ui-subtabs" lacks "border-bottom: 1px solid var(--border);"',
      )
      .toContain("border-bottom: 1px solid var(--border)");

    // No box, no grid and no pill at any width, in either stylesheet.
    for (const rule of [...allRules(shell), ...allRules(css)])
      if (
        rule.selector.includes(".ui-subtab") &&
        /border:\s*1px solid|grid-template-columns|999px|--radius-pill/.test(
          rule.body,
        )
      )
        expect
          .soft(
            rule.selector,
            `UX-16: a .ui-subtabs rule draws a box or a grid: "${rule.selector}"`,
          )
          .toBe("");

    expect
      .soft(declarations(css, ".ui-subtab-count").join("; "))
      .not.toContain("border-radius");
    expect
      .soft(declarations(css, '.shell-page > .ui-subtabs[role="tablist"]'))
      .toContain("margin-bottom: 0");
    expect
      .soft(declarations(css, '.shell-page > .ui-stack[role="tabpanel"]'))
      .toContain("gap: inherit");
    expect.soft(declarations(css, ".ui-stack")).toContain("gap: 16px");
  });
});
