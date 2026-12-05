// AI staff design PR 6 (DL-370, mock-up "Tenant helper: Settings"): the short settings sections
// shared by the four AIs. Each section has its own Save bar that counts its unsaved changes, a
// Cancel, and a reason box that shows only after a change; saving one section sends the other
// values as read and keeps the other sections' unsaved changes.

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Language } from "../signInText";
import {
  SettingsSection,
  type SectionsSetup,
  UnitField,
  UsedBar,
  useSections,
} from "./SettingsParts";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

interface Card {
  perDay: number;
  memory: number;
  keep: number;
  version: number;
}

type Field = "perDay" | "memory" | "keep";
type Section = "answers" | "memory";

const CARD: Card = { perDay: 20, memory: 7, keep: 12, version: 0 };

function Form({
  language = "en",
  save,
}: {
  language?: Language;
  save: SectionsSetup<Card, Field, Section>["save"];
}) {
  const [card, setCard] = useStateCard();
  const form = useSections(card, setCard, {
    fieldsOf: (now) => ({
      perDay: String(now.perDay),
      memory: String(now.memory),
      keep: String(now.keep),
    }),
    sections: { answers: ["perDay"], memory: ["memory", "keep"] },
    check: (_section, fields) =>
      /^\d+$/.test(fields.perDay) ? {} : { perDay: "Type a number." },
    save,
    reread: () => Promise.resolve(card),
    failure: () => ({ text: "Could not save. Try again.", changed: false }),
    lost: () => undefined,
  });
  return (
    <>
      <SettingsSection
        form={form}
        id="t-answers"
        language={language}
        section="answers"
        title="Answers"
      >
        <UnitField
          form={form}
          help="After this, the menu only."
          id="t-per-day"
          label="Answers a day"
          language={language}
          name="perDay"
          section="answers"
          unit="answers per tenant a day"
        />
      </SettingsSection>
      <SettingsSection
        form={form}
        id="t-memory"
        language={language}
        section="memory"
        title="Memory"
      >
        <UnitField
          form={form}
          id="t-memory-days"
          label="Days remembered"
          language={language}
          name="memory"
          section="memory"
        />
        <UnitField
          form={form}
          id="t-keep"
          label="Monthly limit"
          language={language}
          money
          name="keep"
          section="memory"
          unit="a month"
        />
      </SettingsSection>
    </>
  );
}

// A small state holder, so the harness reads like the settings cards.
function useStateCard(): [Card, (card: Card) => void] {
  const [card, setCard] = useState(CARD);
  return [card, setCard];
}

function saver() {
  return vi
    .fn<SectionsSetup<Card, Field, Section>["save"]>()
    .mockImplementation((fields) =>
      Promise.resolve({
        perDay: Number(fields.perDay),
        memory: Number(fields.memory),
        keep: Number(fields.keep),
        version: 1,
      }),
    );
}

describe("Short settings sections (DL-370)", () => {
  it("TEST-FE-2733 shows no reason box and no Save bar until a change; Cancel puts the section back as read", () => {
    render(<Form save={saver()} />);
    const answers = screen.getByRole("region", { name: "Answers" });
    expect(
      within(answers).queryByLabelText(/Reason for the change/),
    ).toBeNull();
    expect(within(answers).queryByRole("button")).toBeNull();
    fireEvent.change(screen.getByLabelText("Answers a day"), {
      target: { value: "x" },
    });
    expect(
      within(answers).getByLabelText(/Reason for the change \(required\)/),
    ).toBeTruthy();
    expect(
      within(answers).getByText(
        "Kept in the history with your name and the time.",
      ),
    ).toBeTruthy();
    fireEvent.click(within(answers).getByRole("button", { name: "Save" }));
    expect(within(answers).getAllByRole("alert")).toHaveLength(2);
    fireEvent.click(within(answers).getByRole("button", { name: "Cancel" }));
    expect(screen.getByLabelText<HTMLInputElement>("Answers a day").value).toBe(
      "20",
    );
    expect(within(answers).queryByRole("alert")).toBeNull();
    expect(
      within(answers).queryByLabelText(/Reason for the change/),
    ).toBeNull();
    expect(within(answers).queryByText(/Was/)).toBeNull();
  });

  it("TEST-FE-2734 counts only its own section's changes, and a value typed back is no change", () => {
    render(<Form save={saver()} />);
    const answers = screen.getByRole("region", { name: "Answers" });
    const memory = screen.getByRole("region", { name: "Memory" });
    fireEvent.change(screen.getByLabelText("Days remembered"), {
      target: { value: "3" },
    });
    expect(within(memory).getByText("1 change not saved")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Monthly limit"), {
      target: { value: "24" },
    });
    expect(within(memory).getByText("2 changes not saved")).toBeTruthy();
    expect(within(answers).queryByText(/not saved/)).toBeNull();
    fireEvent.change(screen.getByLabelText("Days remembered"), {
      target: { value: "7" },
    });
    expect(within(memory).getByText("1 change not saved")).toBeTruthy();
    expect(within(memory).queryByText("Was 7")).toBeNull();
    expect(within(memory).getByText("Was $12")).toBeTruthy();
  });

  it("TEST-FE-2735 saving one section sends the other values as read and keeps the other section's unsaved changes", async () => {
    const save = saver();
    render(<Form save={save} />);
    const answers = screen.getByRole("region", { name: "Answers" });
    const memory = screen.getByRole("region", { name: "Memory" });
    fireEvent.change(screen.getByLabelText("Monthly limit"), {
      target: { value: "24" },
    });
    fireEvent.change(screen.getByLabelText("Answers a day"), {
      target: { value: "25" },
    });
    fireEvent.change(within(answers).getByLabelText(/Reason for the change/), {
      target: { value: "  More tenants  " },
    });
    fireEvent.click(within(answers).getByRole("button", { name: "Save" }));
    expect(
      await within(answers).findByText("Saved. It works at once."),
    ).toBeTruthy();
    expect(save).toHaveBeenCalledWith(
      { perDay: "25", memory: "7", keep: "12" },
      "More tenants",
    );
    expect(within(answers).queryByText(/not saved/)).toBeNull();
    expect(within(answers).queryByText(/Was/)).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>("Monthly limit").value).toBe(
      "24",
    );
    expect(within(memory).getByText("1 change not saved")).toBeTruthy();
    // The next change hides the saved line.
    fireEvent.change(screen.getByLabelText("Answers a day"), {
      target: { value: "26" },
    });
    expect(within(answers).queryByText("Saved. It works at once.")).toBeNull();
  });

  it("TEST-FE-2736 a value shows its unit after it, $ before money, and its help; the box says what describes it", () => {
    render(<Form save={saver()} />);
    const perDay = screen.getByLabelText("Answers a day");
    expect(perDay.getAttribute("inputmode")).toBe("numeric");
    expect(perDay.getAttribute("aria-describedby")).toBe(
      "t-per-day-unit t-per-day-help",
    );
    expect(screen.getByText("answers per tenant a day").id).toBe(
      "t-per-day-unit",
    );
    const keep = screen.getByLabelText("Monthly limit");
    expect(keep.getAttribute("inputmode")).toBe("decimal");
    expect(keep.closest(".ui-money")?.textContent).toContain("$");
    expect(
      screen.getByLabelText("Days remembered").getAttribute("aria-describedby"),
    ).toBeNull();
    fireEvent.change(perDay, { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(perDay.getAttribute("aria-invalid")).toBe("true");
    expect(perDay.getAttribute("aria-describedby")).toBe(
      "t-per-day-unit t-per-day-help t-per-day-e",
    );
  });

  it("TEST-FE-2737 the used bar is green, amber near the limit and red at the limit, never wider than full", () => {
    const { container } = render(
      <>
        <UsedBar percent={31} text="Used $9.40 (31%)" />
        <UsedBar percent={80} text="Used $24.00 (80%)" />
        <UsedBar percent={130} text="Used $39.00 (130%)" />
      </>,
    );
    const meters = [...container.querySelectorAll(".ais-meter")];
    expect(meters.map((meter) => meter.getAttribute("data-status"))).toEqual([
      "WORKING",
      "NEAR_LIMIT",
      "LIMIT",
    ]);
    expect(meters.map((meter) => meter.getAttribute("aria-hidden"))).toEqual([
      "true",
      "true",
      "true",
    ]);
    expect(
      (meters[2]?.firstElementChild as HTMLElement | null)?.style.width,
    ).toBe("100%");
    expect(screen.getByText("Used $9.40 (31%)")).toBeTruthy();
  });

  it("TEST-FE-2738 says Saving while it saves, then shows a refused save and keeps the change and the reason", async () => {
    let refuse: (error: Error) => void = () => undefined;
    const save = vi.fn<SectionsSetup<Card, Field, Section>["save"]>(
      () =>
        new Promise<Card>((_resolve, reject) => {
          refuse = reject;
        }),
    );
    render(<Form save={save} />);
    fireEvent.change(screen.getByLabelText("Answers a day"), {
      target: { value: "25" },
    });
    fireEvent.change(screen.getByLabelText(/Reason for the change/), {
      target: { value: "Busy" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const saving = await screen.findByRole("button", { name: "Saving…" });
    expect((saving as HTMLButtonElement).disabled).toBe(true);
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Cancel" })
        .disabled,
    ).toBe(true);
    refuse(new Error("down"));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Could not save. Try again.",
    );
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
    });
    expect(screen.getByLabelText<HTMLInputElement>("Answers a day").value).toBe(
      "25",
    );
    expect(
      screen.getByLabelText<HTMLInputElement>(/Reason for the change/).value,
    ).toBe("Busy");
  });

  it("TEST-FE-2739 shows the Save bar, the reason and Was in Khmer when the person picked Khmer", () => {
    render(<Form language="km" save={saver()} />);
    fireEvent.change(screen.getByLabelText("Answers a day"), {
      target: { value: "25" },
    });
    expect(screen.getByText("ការផ្លាស់ប្ដូរ 1 មិនទាន់រក្សាទុក")).toBeTruthy();
    expect(screen.getByText("ពីមុន 20")).toBeTruthy();
    expect(screen.getByRole("button", { name: "បោះបង់" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "រក្សាទុក" })).toBeTruthy();
    expect(screen.getByLabelText(/មូលហេតុនៃការផ្លាស់ប្ដូរ/)).toBeTruthy();
  });
});
