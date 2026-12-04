// U7 (DL-315; the owner's answer Q6 in DL-304): the sign-in screen follows the device's dark
// setting, as the signed-in app does, with the reversed logo on a dark panel. Its colours are its
// own --si-* tokens (signIn.css); this test reads them in light and dark.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { colourMap, contrast, rule as ruleIn } from "../shell/colourChecks";

const css = readFileSync("src/signin/signIn.css", "utf8");

/** The declarations of the first rule written as "<selector> {" in signIn.css. */
const rule = (selector: string) => ruleIn(css, selector);

/** Words (4.5:1) and edges or focus rings (3:1), with the backgrounds they sit on. */
const PAIRS: [string[], string[], number][] = [
  [
    ["--si-text", "--si-text-2", "--si-heading", "--si-primary"],
    ["--si-neutral", "--si-surface", "--si-sunken", "--si-input"],
    4.5,
  ],
  [["--si-error", "--si-success"], ["--si-surface", "--si-input"], 4.5],
  [["--si-nav-text", "--si-nav-muted"], ["--si-brand-bg"], 4.5],
  [["--si-on-primary"], ["--si-primary", "--si-primary-hover"], 4.5],
  [["--si-success"], ["--si-success-bg"], 4.5],
  [["--si-warning"], ["--si-warning-bg"], 4.5],
  [["--si-error"], ["--si-error-bg"], 4.5],
  [["--si-border-strong"], ["--si-surface", "--si-input"], 3],
  [["--si-focus"], ["--si-neutral", "--si-surface"], 3],
];

describe("Sign-in colours", () => {
  it("TEST-FE-2567 the sign-in screen has a dark value for every colour, its words reach 4.5:1 and its edges 3:1 in light and dark, and its panel keeps the reversed logo", () => {
    const light = colourMap(rule("\n.sign-in-layer"));
    const dark = colourMap(
      rule(
        '@media (prefers-color-scheme: dark) {\n  :root:not([data-theme="light"]) .sign-in-layer',
      ),
    );
    expect(light.size).toBeGreaterThan(20);
    expect([...dark.keys()].sort()).toEqual([...light.keys()].sort());

    const low: string[] = [];
    for (const [mode, colour] of [
      ["light", light],
      ["dark", dark],
    ] as const)
      for (const [fronts, backs, least] of PAIRS)
        for (const front of fronts)
          for (const back of backs) {
            const ratio = contrast(
              colour.get(front) ?? "#000000",
              colour.get(back) ?? "#000000",
            );
            if (ratio < least)
              low.push(`${mode} ${front} on ${back}: ${ratio.toFixed(2)}:1`);
          }
    expect(low).toEqual([]);

    // The brand panel and the text boxes have their own colours, and the panel shows the
    // reversed (light) logo on its green or dark ground.
    expect(rule("\n.sign-in-brand")).toContain(
      "background: var(--si-brand-bg);",
    );
    expect(rule("\n.sign-in-input")).toContain("background: var(--si-input);");
    expect(readFileSync("src/signin/SignInScreens.tsx", "utf8")).toContain(
      'import logoUrl from "../assets/brand/CHETANA_Logo_Horizontal_Reverse.svg";',
    );
  });
});
