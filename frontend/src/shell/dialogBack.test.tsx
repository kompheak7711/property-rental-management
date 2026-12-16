// UX-45 (DL-395): on a phone a form dialog is one step of the browser history, and Back closes it.
// While a save is running Back does nothing, as Escape and Cancel do nothing then.
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PHONE } from "./screenWidths";
import { Dialog } from "./ui";

const BEFORE = "#/home";
const PAGE = "#/customers";
const QUESTION = "Discard your changes?";

interface DialogCase {
  name: string;
  /** The money windows have an Escape rule of their own; Back follows it. */
  ownEscape: boolean;
  /** The dialog asks before typed changes are lost, and a field is changed. */
  changed: boolean;
}

const CASES: DialogCase[] = [
  { name: "A form dialog", ownEscape: false, changed: false },
  {
    name: "A form dialog with its own Escape rule",
    ownEscape: true,
    changed: false,
  },
  {
    name: "A form dialog that asks before it drops changes, with a changed field",
    ownEscape: false,
    changed: true,
  },
];

function setWidth(width: "phone" | "wide"): void {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: width === "phone" && query === PHONE,
  }));
}

/** The dialog's own step is the current one of the browser history. */
function onDialogStep(): boolean {
  const state: unknown = window.history.state;
  return typeof state === "object" && state !== null && "v81Drawer" in state;
}

/** Takes the dialog away, and waits until its history step is gone too. */
async function clearPage(): Promise<void> {
  cleanup();
  await waitFor(() => {
    expect(onDialogStep()).toBe(false);
  });
}

/** The phone's Back: the real history of the test browser, until the page has heard it. */
async function pressBack(): Promise<void> {
  await act(async () => {
    const heard = new Promise<void>((resolve) => {
      window.addEventListener(
        "popstate",
        () => {
          resolve();
        },
        { once: true },
      );
    });
    window.history.back();
    await heard;
  });
}

describe("The phone's Back on a form dialog (UX-45)", () => {
  afterEach(async () => {
    await clearPage();
    vi.unstubAllGlobals();
  });

  it("TEST-FE-2827 (UX-45) on a phone, Back closes a form dialog before and after a save, and never while the save is running: it does not ask to close, does not ask about typed changes and stays on the page; a wide window gets no history step", async () => {
    setWidth("phone");
    for (const { name, ownEscape, changed } of CASES) {
      await clearPage();
      window.history.replaceState(null, "", BEFORE);
      window.history.pushState(null, "", PAGE);
      const asked = { close: 0, escape: 0 };
      const dialog = (busy: boolean) => (
        <Dialog
          busy={busy}
          closeLabel="Cancel"
          confirmDiscard={changed}
          onClose={() => {
            asked.close += 1;
          }}
          onEscape={
            ownEscape
              ? () => {
                  asked.escape += 1;
                }
              : undefined
          }
          onSubmit={(event) => {
            event.preventDefault();
          }}
          submitLabel="Save"
          title="Edit name"
        >
          <label>
            Name
            <input />
          </label>
        </Dialog>
      );
      const { rerender } = render(dialog(false));
      if (changed)
        fireEvent.change(screen.getByLabelText("Name"), {
          target: { value: "New name" },
        });
      expect(
        onDialogStep(),
        `${name}: no history step on a phone, so Back cannot be tested`,
      ).toBe(true);

      const check = async (when: string, presses: number, closes: boolean) => {
        asked.close = 0;
        asked.escape = 0;
        for (let press = 0; press < presses; press += 1) await pressBack();
        const where = `${name}. Back ${when}`;
        const times = asked.close + asked.escape;
        const right = closes && !changed ? 1 : 0;
        expect
          .soft(
            times,
            `${where}: the dialog asked to close ${String(times)} times, expected ${String(right)}`,
          )
          .toBe(right);
        if (ownEscape)
          expect
            .soft(
              asked.close,
              `${where}: the dialog used Cancel's rule ${String(asked.close)} times, expected its own Escape rule`,
            )
            .toBe(0);
        const question = screen.queryByText(QUESTION) !== null;
        const questionRight = closes && changed;
        expect
          .soft(
            question,
            `${where}: the question "${QUESTION}" is ${question ? "shown" : "not shown"}, expected ${questionRight ? "shown" : "not shown"}`,
          )
          .toBe(questionRight);
        expect
          .soft(
            window.location.hash,
            `${where}: the address is ${window.location.hash}, expected ${PAGE}`,
          )
          .toBe(PAGE);
        expect
          .soft(
            onDialogStep(),
            `${where}: the dialog's history step was not put back`,
          )
          .toBe(true);
        if (question)
          fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
      };

      await check("before a save", 1, true);
      rerender(dialog(true));
      await check("while a save is running", 2, false);
      rerender(dialog(false));
      await check("after the save ended", 1, true);
    }

    await clearPage();
    setWidth("wide");
    render(
      <Dialog
        closeLabel="Cancel"
        onClose={() => undefined}
        onSubmit={(event) => {
          event.preventDefault();
        }}
        submitLabel="Save"
        title="Edit name"
      >
        <p>Name</p>
      </Dialog>,
    );
    expect
      .soft(
        onDialogStep(),
        "A wide window: the dialog added a history step, expected none",
      )
      .toBe(false);
  });
});
