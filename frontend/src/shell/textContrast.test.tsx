// U6 (DL-314): every text colour reaches 4.5:1 (WCAG 2.2 AA, normal text) on every background
// colour of the app, in light and in dark. The screen checks measure contrast on the drawn
// screens in light only; this test reads the tokens, so dark is checked too, and a pair that no
// screen shows today is checked before one does.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { colours, contrast, rule } from "./colourChecks";

const shell = readFileSync("src/shell/shell.css", "utf8");

/** The colours words are written in on a page, a card or a notice. */
const TEXT = [
  "--text",
  "--text-2",
  "--muted",
  "--heading",
  "--link",
  "--accent-text",
  "--ok",
  "--warn",
  "--err",
  "--info",
];

/** The backgrounds those words can sit on. */
const BACKGROUNDS = [
  "--bg",
  "--surface",
  "--sunken",
  "--input",
  "--selected",
  "--hover",
  "--btn-bg",
  "--btn-hover",
  "--ok-bg",
  "--warn-bg",
  "--err-bg",
  "--info-bg",
];

describe("Text contrast", () => {
  it("TEST-FE-2566 every text colour reaches 4.5:1 on every background, and the menu's words on the menu, in light and dark", () => {
    const low: string[] = [];
    for (const [mode, colour] of [
      ["light", colours(rule(shell, "\n:root"))],
      ["dark", colours(rule(shell, ':root:not([data-theme="light"])'))],
    ] as const) {
      const check = (text: string, background: string) => {
        const ratio = contrast(colour(text), colour(background));
        if (ratio < 4.5)
          low.push(`${mode} ${text} on ${background}: ${ratio.toFixed(2)}:1`);
      };
      for (const text of TEXT)
        for (const background of BACKGROUNDS) check(text, background);
      for (const text of ["--nav-text", "--nav-muted"])
        for (const background of ["--nav-bg", "--nav-hover"])
          check(text, background);
      check("--nav-active-text", "--nav-active-bg");
    }
    expect(low).toEqual([]);
  });

  // UX-42 (DL-314): a focus ring needs 3:1. The ring is drawn in --focus. The side menu can set
  // its own --focus, so the menu is measured with the colour its controls really get.
  it("TEST-FE-2792 the focus ring reaches 3:1 on the side menu and on every page background, in light and dark", () => {
    expect(rule(shell, "\n:focus-visible")).toMatch(
      /outline:[^;]*var\(--focus\)/,
    );

    const menuRule = rule(shell, "\n.shell-nav").replace(/\/\*.*?\*\//gs, "");
    const menuFocus = /(?<![\w-])--focus:\s*([^;]+);/.exec(menuRule)?.[1];
    // The setting the menu's ring comes from ("--name"), or a colour typed in the rule.
    const menuRing =
      menuFocus === undefined
        ? "--focus"
        : (/^var\((--[a-z0-9-]+)\)$/.exec(menuFocus)?.[1] ?? menuFocus);

    const low: string[] = [];
    for (const [mode, colour] of [
      ["light", colours(rule(shell, "\n:root"))],
      ["dark", colours(rule(shell, ':root:not([data-theme="light"])'))],
    ] as const) {
      const check = (place: string, ring: string, background: string) => {
        const ratio = contrast(
          ring.startsWith("#") ? ring : colour(ring),
          colour(background),
        );
        // "not at least 3", so a colour that cannot be read fails too.
        if (!(ratio >= 3))
          low.push(
            `${mode} ${place} ring ${ring} on ${background}: ${ratio.toFixed(2)}:1, needs 3:1`,
          );
      };
      for (const background of ["--nav-bg", "--nav-hover"])
        check("side menu", menuRing, background);
      for (const background of BACKGROUNDS)
        check("page", "--focus", background);
    }
    expect(low).toEqual([]);
  });
});
