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
import { StrictMode, useState, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PHONE } from "./screenWidths";
import { Dialog } from "./ui";
import { useHashPage } from "./useHashPage";

const FIRST = "#/units";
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

type SaveResult = "saved" | "not known";

/** The app in small: a page that is left stays mounted but hidden, and its dialog with it. */
function Pages({ save }: { save: () => Promise<SaveResult> }) {
  const page = useHashPage();
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  return (
    <>
      {page !== "customers" && <h1>{page}</h1>}
      <div hidden={page !== "customers"}>
        <h1>customers</h1>
        {open && (
          <Dialog
            busy={busy}
            closeLabel="Cancel"
            onClose={() => {
              setOpen(false);
            }}
            onSubmit={(event) => {
              event.preventDefault();
              setBusy(true);
              void save().then((result) => {
                setBusy(false);
                if (result === "saved") setOpen(false);
              });
            }}
            submitLabel="Save"
            title="Edit name"
          >
            <label>
              Name
              <input />
            </label>
          </Dialog>
        )}
      </div>
    </>
  );
}

/** Does one thing, then waits until the history and the page are still. */
async function settled(action: () => void): Promise<void> {
  // Twice: a dialog that closes takes its own history step away, and the page hears that later.
  for (const step of [action, () => undefined])
    await act(async () => {
      step();
      await new Promise((resolve) => {
        window.setTimeout(resolve, 20);
      });
    });
}

/** One Back of so many steps: two fast presses, or a choice from the browser's history list. */
async function goBack(steps: number): Promise<void> {
  await settled(() => {
    window.history.go(-steps);
  });
}

/** Opens the dialog on Customers, after two other pages. Returns the answer to its save. */
async function openCustomers(): Promise<(result: SaveResult) => void> {
  await clearPage();
  for (const address of [FIRST, BEFORE, PAGE])
    window.history.pushState(null, "", address);
  let answer: (result: SaveResult) => void = () => undefined;
  render(
    <Pages
      save={() =>
        new Promise((resolve) => {
          answer = resolve;
        })
      }
    />,
  );
  return (result) => {
    answer(result);
  };
}

/** What the person has in front of them, in words. */
function seen(
  dialog: "open" | "closed" | "hidden with its page",
  address: string,
  page = address.replace("#/", ""),
): string {
  return `the dialog is ${dialog}, the page is ${page}, the address is ${address}`;
}

function seenNow(): string {
  const dialog =
    screen.queryByRole("dialog") !== null
      ? "open"
      : screen.queryByRole("dialog", { hidden: true }) !== null
        ? "hidden with its page"
        : "closed";
  const page = screen.getByRole("heading", { level: 1 }).textContent;
  return seen(dialog, window.location.hash, page);
}

function checkSeen(when: string, right: string[]): void {
  const now = seenNow();
  expect
    .soft(right, `${when}: ${now}; expected: ${right.join(", or ")}`)
    .toContain(now);
}

/**
 * A Back sent by the app itself, as a real browser does it: a step that is added after it does not
 * cancel it, and it goes to the step before the one it was sent from. The test browser (jsdom)
 * cancels it, so a form that is closed by such a Back would stay open here.
 */
function backAsInABrowser(): void {
  const pushed = vi.spyOn(window.history, "pushState");
  vi.spyOn(window.history, "back").mockImplementation(() => {
    const before = pushed.mock.calls.length;
    window.setTimeout(() => {
      window.history.go(before - pushed.mock.calls.length - 1);
    }, 0);
  });
}

/** Shows Customers after two other pages, and waits until the history and the page are still. */
async function showCustomers(app: ReactElement): Promise<void> {
  await clearPage();
  for (const address of [FIRST, BEFORE, PAGE])
    window.history.pushState(null, "", address);
  await settled(() => {
    render(app);
  });
}

/** Two forms, never open together: each one opens the other in the moment it closes. */
function TwoForms() {
  const page = useHashPage();
  const [form, setForm] = useState<"first" | "second" | null>("first");
  return (
    <>
      <h1>{page}</h1>
      {form === "first" && (
        <Dialog
          closeLabel="Close"
          onClose={() => {
            setForm(null);
          }}
          onSubmit={(event) => {
            event.preventDefault();
          }}
          submitLabel="Save"
          title="First form"
        >
          <button
            onClick={() => {
              setForm("second");
            }}
            type="button"
          >
            Open the second form
          </button>
        </Dialog>
      )}
      {form === "second" && (
        <Dialog
          closeLabel="Close"
          onClose={() => {
            setForm("first");
          }}
          onSubmit={(event) => {
            event.preventDefault();
          }}
          submitLabel="Save"
          title="Second form"
        >
          <p>Name</p>
        </Dialog>
      )}
    </>
  );
}

describe("The phone's Back on a form dialog (UX-45)", () => {
  afterEach(async () => {
    await clearPage();
    vi.restoreAllMocks();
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

  it("TEST-FE-2831 (UX-45) on a phone, a Back of two or more steps at once while a save is running keeps the dialog, its page and the address; after the save the address is still that page, and the next Back goes to the page before; with no save running it leaves the page, as before", async () => {
    setWidth("phone");
    const open = seen("open", PAGE);
    const closed = seen("closed", PAGE);

    // Each number is one Back and its steps. A Back of three steps passes the page before, so
    // the next Back may go to that page or to the one before it.
    const presses = [
      { backs: [2, 1, 2], next: [BEFORE] },
      { backs: [3], next: [BEFORE, FIRST] },
    ];
    for (const { backs, next } of presses)
      for (const result of ["saved", "not known"] as const) {
        const answer = await openCustomers();
        await settled(() => {
          fireEvent.click(screen.getByRole("button", { name: "Save" }));
        });
        const pressed = `Back of ${backs.join(", then ")} steps while a save is running`;
        for (const [index, steps] of backs.entries()) {
          await goBack(steps);
          checkSeen(
            `Back of ${backs.slice(0, index + 1).join(", then ")} steps while a save is running`,
            [open],
          );
        }
        await settled(() => {
          answer(result);
        });
        if (result === "saved")
          checkSeen(`${pressed}, then the save went through`, [closed]);
        else {
          checkSeen(`${pressed}, then no clear answer`, [open]);
          await goBack(1);
          checkSeen(`${pressed}, then no clear answer and one Back`, [closed]);
        }
        await goBack(1);
        checkSeen(
          `${pressed}, then the dialog closed (${result}) and the next Back`,
          next.map((address) => seen("closed", address)),
        );
      }

    // No save is running: the dialog closes and the page before opens, as today.
    for (const when of ["before a save", "after no clear answer"]) {
      const answer = await openCustomers();
      if (when !== "before a save") {
        await settled(() => {
          fireEvent.click(screen.getByRole("button", { name: "Save" }));
        });
        await settled(() => {
          answer("not known");
        });
      }
      await goBack(2);
      checkSeen(`Back of 2 steps ${when}`, [seen("closed", BEFORE)]);
      await goBack(1);
      checkSeen(`Back of 2 steps ${when}, then the next Back`, [
        seen("closed", FIRST),
      ]);
    }
  });

  it("TEST-FE-2916 on a phone, a form stays open when React runs its effects twice, as on the test app (StrictMode); one Back closes it and stays on the page, and the next Back goes to the page before", async () => {
    setWidth("phone");
    backAsInABrowser();
    await showCustomers(
      <StrictMode>
        <Pages save={() => Promise.resolve("saved")} />
      </StrictMode>,
    );
    checkSeen("StrictMode, after the form opened", [seen("open", PAGE)]);
    await goBack(1);
    checkSeen("StrictMode, after one Back", [seen("closed", PAGE)]);
    await goBack(1);
    checkSeen("StrictMode, after the next Back", [seen("closed", BEFORE)]);
  });

  it("TEST-FE-2918 on a phone, a form that opens in the moment another form closes stays open, and so does the first form on the way back; then one Back closes it and stays on the page, and the next Back goes to the page before", async () => {
    setWidth("phone");
    backAsInABrowser();
    // Not soft: the next step presses a button of the form that must be open.
    const check = (
      when: string,
      form: "First form" | "Second form" | null,
      address: string,
    ) => {
      const now = seenNow();
      const right = seen(form === null ? "closed" : "open", address);
      expect(now, `${when}: ${now}; expected: ${right}`).toBe(right);
      if (form !== null)
        expect(
          screen.queryByRole("dialog", { name: form }),
          `${when}: a dialog is open, but it is not "${form}"`,
        ).not.toBeNull();
    };

    await showCustomers(<TwoForms />);
    check("the first form opened", "First form", PAGE);
    await settled(() => {
      fireEvent.click(
        screen.getByRole("button", { name: "Open the second form" }),
      );
    });
    check("the second form opened from the first", "Second form", PAGE);
    await settled(() => {
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
    });
    check("the second form went back to the first", "First form", PAGE);
    await goBack(1);
    check("the first form open again, after one Back", null, PAGE);
    await goBack(1);
    check("the first form open again, after the next Back", null, BEFORE);
  });
});
