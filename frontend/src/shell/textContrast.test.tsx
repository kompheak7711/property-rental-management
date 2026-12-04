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
});
