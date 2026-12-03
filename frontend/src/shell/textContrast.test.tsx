// U6 (DL-314): every text colour reaches 4.5:1 (WCAG 2.2 AA, normal text) on every background
// colour of the app, in light and in dark. The screen checks measure contrast on the drawn
// screens in light only; this test reads the tokens, so dark is checked too, and a pair that no
// screen shows today is checked before one does.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const shell = readFileSync("src/shell/shell.css", "utf8");

/** The declarations of the first rule written as "<selector> {". */
function rule(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`No rule ${selector}`);
  const open = css.indexOf("{", start);
  return css.slice(open + 1, css.indexOf("}", open));
}

function colours(block: string): (name: string) => string {
  const found = new Map(
    [...block.matchAll(/(--[a-z0-9-]+):\s*(#[0-9a-f]{6});/g)].map((match) => [
      match[1] ?? "",
      match[2] ?? "",
    ]),
  );
  return (name) => {
    const value = found.get(name);
    if (value === undefined) throw new Error(`No colour ${name}`);
    return value;
  };
}

function luminance(hex: string): number {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((at) => {
    const channel = parseInt(hex.slice(at, at + 2), 16) / 255;
    return channel <= 0.03928
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(first: string, second: string): number {
  const [light, dark] = [luminance(first), luminance(second)].sort(
    (left, right) => right - left,
  );
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
}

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
