// Front desk AI step 6 (DL-280): the Owner's settings tab (settings, office days, photos) and the
// Front desk AI history page.

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { pageAllowed } from "../shell/navigation";
import {
  FrontDeskAiSettingsCard,
  OfficeDaysCard,
  officeTimesInOrder,
  photoProblem,
  UnitPhotosCard,
  wholeFromText,
} from "./FrontDeskAiCard";
import {
  deskMarks,
  deskRows,
  FrontDeskAiHistoryPage,
} from "./FrontDeskAiHistoryPage";
import {
  type DeskMessage,
  type FrontDeskAiApi,
  type FrontDeskAiCard,
  FrontDeskChangedError,
  FrontDeskForbiddenError,
  FrontDeskInvalidError,
  type OfficeDays,
  frontDeskAiApi,
  type UnitTypePhotos,
} from "./frontDeskAiClient";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const CARD: FrontDeskAiCard = {
  enabled: false,
  monthly_limit_usd_cents: 3000,
  daily_answers_per_person: 20,
  memory_days: 7,
  keep_months: 12,
  version: 0,
  month_cost: "$4.10",
  month_used_percent: 13,
};

const DAYS: OfficeDays = {
  open_weekdays: [1, 2, 3, 4, 5, 6],
  morning_opens: "07:00",
  morning_closes: "11:00",
  afternoon_opens: "13:00",
  afternoon_closes: "17:00",
  version: 0,
};

function photo(id: string) {
  return {
    id,
    width: 1600,
    height: 1200,
    size_bytes: 200_000,
    added_at: "2026-11-24T02:00:00Z",
  };
}

const TYPES: UnitTypePhotos[] = [
  {
    code: "STUDIO",
    name_en: "Studio",
    name_km: "ស្ទូឌីយោ",
    photos: [photo("ph-1")],
  },
  {
    code: "TWO_BED",
    name_en: "2 bedrooms",
    name_km: "2 បន្ទប់គេង",
    photos: ["a", "b", "c", "d", "e"].map(photo),
  },
];

function message(
  id: string,
  kind: DeskMessage["kind"],
  body: string,
  extra: Partial<DeskMessage> = {},
): DeskMessage {
  return {
    id,
    occurred_at: "2026-11-24T02:12:00+00:00",
    kind,
    reply_to: null,
    sender_name: "Li Wei",
    language: "zh",
    body,
    reason: null,
    tools_used: [],
    cost: "$0.00",
    ...extra,
  };
}

function fakeApi(overrides: Partial<FrontDeskAiApi> = {}): FrontDeskAiApi {
  return {
    read: vi.fn().mockResolvedValue(CARD),
    save: vi
      .fn()
      .mockImplementation((_property: string, version: number, change) =>
        Promise.resolve({ ...CARD, ...change, version: version + 1 }),
      ),
    officeDays: vi.fn().mockResolvedValue(DAYS),
    saveOfficeDays: vi
      .fn()
      .mockImplementation((_property: string, version: number, change) =>
        Promise.resolve({ ...DAYS, ...change, version: version + 1 }),
      ),
    photos: vi.fn().mockResolvedValue(TYPES),
    addPhoto: vi.fn().mockResolvedValue(undefined),
    removePhoto: vi.fn().mockResolvedValue(undefined),
    history: vi.fn().mockResolvedValue({ items: [], next_before: null }),
    discardDraft: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function renderCard(api: FrontDeskAiApi, language: "en" | "km" = "en") {
  render(
    <FrontDeskAiSettingsCard
      active
      api={api}
      language={language}
      propertyId="p1"
    />,
  );
}

describe("Front desk AI settings", () => {
  it("TEST-FE-2436 shows the saved values in short sections with their units and the month's cost", async () => {
    // Changed on purpose (DL-370): three sections (Answers, Memory and keeping, Money limit),
    // each value with its unit; no reason box and no Save until something changes; on and off
    // is the page's switch.
    renderCard(fakeApi());
    const answers = await screen.findByRole("region", { name: "Answers" });
    const memory = screen.getByRole("region", { name: "Memory and keeping" });
    const money = screen.getByRole("region", { name: "Money limit" });
    expect(
      within(answers).getByLabelText<HTMLInputElement>(
        "AI answers per person per day",
      ).value,
    ).toBe("20");
    expect(within(answers).getByText("answers per person a day")).toBeTruthy();
    expect(
      within(memory).getByLabelText<HTMLInputElement>(
        "Days the AI remembers a chat",
      ).value,
    ).toBe("7");
    expect(within(memory).getByText("days")).toBeTruthy();
    expect(
      within(memory).getByLabelText<HTMLInputElement>("Months chats are kept")
        .value,
    ).toBe("12");
    expect(within(memory).getByText("months")).toBeTruthy();
    expect(
      within(money).getByLabelText<HTMLInputElement>("Monthly AI cost limit")
        .value,
    ).toBe("30.00");
    expect(
      within(money).getByText(
        "Used this month: $4.10 (13%). The AI Manager bot warns you at 80%.",
      ),
    ).toBeTruthy();
    expect(screen.queryByLabelText("Front desk AI on")).toBeNull();
    expect(screen.queryByLabelText(/Reason for the change/)).toBeNull();
  });

  it("TEST-FE-2437 marks every wrong value of a section at once, then saves it with the version and the other values as read", async () => {
    // Changed on purpose (DL-370): each section is checked and saved on its own.
    const api = fakeApi();
    renderCard(api);
    const memory = await screen.findByRole("region", {
      name: "Memory and keeping",
    });
    const money = screen.getByRole("region", { name: "Money limit" });
    const set = (label: string, value: string) => {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    };
    set("Monthly AI cost limit", "thirty");
    set("Days the AI remembers a chat", "31");
    set("Months chats are kept", "61");
    expect(within(memory).getByText("2 changes not saved")).toBeTruthy();
    fireEvent.click(within(memory).getByRole("button", { name: "Save" }));
    expect(
      within(memory)
        .getAllByRole("alert")
        .map((n) => n.textContent),
    ).toEqual([
      "Type a whole number from 1 to 30.",
      "Type a whole number from 1 to 60.",
      "Write the reason.",
    ]);
    expect(within(money).queryByRole("alert")).toBeNull();
    expect(api.save).not.toHaveBeenCalled();
    set("Days the AI remembers a chat", "3");
    set("Months chats are kept", "24");
    fireEvent.change(within(memory).getByLabelText(/Reason for the change/), {
      target: { value: "Keep less for privacy" },
    });
    fireEvent.click(within(memory).getByRole("button", { name: "Save" }));
    expect(
      await within(memory).findByText("Saved. It works at once."),
    ).toBeTruthy();
    expect(api.save).toHaveBeenCalledWith("p1", 0, {
      enabled: false,
      monthly_limit_usd_cents: 3000,
      daily_answers_per_person: 20,
      memory_days: 3,
      keep_months: 24,
      reason: "Keep less for privacy",
    });
    expect(within(money).getByText("1 change not saved")).toBeTruthy();
  });

  it("TEST-FE-2438 reads the newest settings when someone saved first, and refuses a person without the right", async () => {
    const read = vi
      .fn()
      .mockResolvedValueOnce(CARD)
      .mockResolvedValueOnce({ ...CARD, version: 3, memory_days: 9 });
    const api = fakeApi({
      read,
      save: vi.fn().mockRejectedValue(new FrontDeskChangedError()),
    });
    renderCard(api);
    fireEvent.change(
      await screen.findByLabelText("AI answers per person per day"),
      { target: { value: "25" } },
    );
    fireEvent.change(screen.getByLabelText(/Reason for the change/), {
      target: { value: "x" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText(
        "Someone saved first. The newest values are shown; save again.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByLabelText<HTMLInputElement>("Days the AI remembers a chat")
        .value,
    ).toBe("9");
    expect(
      screen.getByLabelText<HTMLInputElement>(/Reason for the change/).value,
    ).toBe("x");
    expect(
      screen.getByLabelText<HTMLInputElement>("AI answers per person per day")
        .value,
    ).toBe("25");
    cleanup();
    renderCard(
      fakeApi({
        read: vi.fn().mockRejectedValue(new FrontDeskForbiddenError()),
      }),
    );
    expect(
      await screen.findByText("You do not have the right to see this."),
    ).toBeTruthy();
  });

  it("TEST-FE-2439 office days: picks the days and hours, refuses no day, times out of order or no reason, saves with the version", async () => {
    // Changed on purpose (DL-370): the office days are a section with its own Save bar; the
    // reason box shows after a change.
    const api = fakeApi();
    render(<OfficeDaysCard active api={api} language="en" propertyId="p1" />);
    expect(
      await screen.findByRole("region", { name: "Office days" }),
    ).toBeTruthy();
    const sunday = screen.getByLabelText<HTMLInputElement>("Sun");
    expect(sunday.checked).toBe(false);
    expect(screen.getByLabelText<HTMLInputElement>("Mon").checked).toBe(true);
    expect(screen.getByLabelText<HTMLInputElement>("Morning opens").value).toBe(
      "07:00",
    );
    expect(screen.queryByLabelText(/Reason for the change/)).toBeNull();
    for (const day of ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]) {
      fireEvent.click(screen.getByLabelText(day));
    }
    fireEvent.change(screen.getByLabelText("Afternoon opens"), {
      target: { value: "10:00" },
    });
    expect(screen.getByText("2 changes not saved")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("Pick at least one day.")).toBeTruthy();
    expect(
      screen.getByText(/must end before the afternoon starts/),
    ).toBeTruthy();
    expect(screen.getByText("Write the reason.")).toBeTruthy();
    expect(api.saveOfficeDays).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText("Mon"));
    fireEvent.click(screen.getByLabelText("Sun"));
    fireEvent.change(screen.getByLabelText("Afternoon opens"), {
      target: { value: "13:30" },
    });
    fireEvent.change(screen.getByLabelText(/Reason for the change/), {
      target: { value: "Sunday office" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText("Saved. The AI staff use the new office days."),
    ).toBeTruthy();
    expect(api.saveOfficeDays).toHaveBeenCalledWith("p1", 0, {
      open_weekdays: [1, 7],
      morning_opens: "07:00",
      morning_closes: "11:00",
      afternoon_opens: "13:30",
      afternoon_closes: "17:00",
      reason: "Sunday office",
    });
    expect(screen.queryByLabelText(/Reason for the change/)).toBeNull();
    expect(officeTimesInOrder(DAYS)).toBe(true);
    expect(officeTimesInOrder({ ...DAYS, morning_closes: "13:30" })).toBe(
      false,
    );
  });

  it("TEST-FE-2440 photos: shows each Unit type with its photos, adds a photo with a reason, and a full type cannot add", async () => {
    const api = fakeApi();
    render(<UnitPhotosCard active api={api} language="en" propertyId="p 1" />);
    expect(await screen.findByText("Photos of each Unit type")).toBeTruthy();
    expect(screen.getByText("1 of 5 photos")).toBeTruthy();
    expect(screen.getByText("5 of 5 photos")).toBeTruthy();
    expect(
      screen.getByRole<HTMLImageElement>("img", { name: "Photo 1 of Studio" })
        .src,
    ).toContain("/properties/p%201/front-desk-ai/photos/ph-1");
    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Add a photo to 2 bedrooms",
      }).disabled,
    ).toBe(true);
    expect(
      screen.getByText("This type has 5 photos. Remove one first."),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Add a photo to Studio" }),
    );
    const file = new File(["jpeg"], "room.jpg", { type: "image/jpeg" });
    fireEvent.change(screen.getByTestId("front-desk-photo-file"), {
      target: { files: [file] },
    });
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("File: room.jpg")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload" }));
    expect(
      within(dialog).getByText("Write why you make this change."),
    ).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/Reason for the change/), {
      target: { value: "New photos" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload" }));
    expect(await screen.findByText("Photo added to Studio.")).toBeTruthy();
    expect(api.addPhoto).toHaveBeenCalledWith(
      "p 1",
      "STUDIO",
      file,
      "New photos",
    );
    expect(api.photos).toHaveBeenCalledTimes(2);
  });

  it("TEST-FE-2441 photos: a refused photo says why in plain words; Remove asks a reason and removes", async () => {
    const api = fakeApi({
      addPhoto: vi
        .fn()
        .mockRejectedValue(
          new FrontDeskInvalidError("FRONT_DESK_PHOTO_PICTURE_TOO_SMALL"),
        ),
    });
    render(<UnitPhotosCard active api={api} language="en" propertyId="p1" />);
    await screen.findByText("1 of 5 photos");
    // A file that is not a photo is refused before it is sent.
    fireEvent.click(
      screen.getByRole("button", { name: "Add a photo to Studio" }),
    );
    fireEvent.change(screen.getByTestId("front-desk-photo-file"), {
      target: {
        files: [new File(["%PDF"], "plan.pdf", { type: "application/pdf" })],
      },
    });
    expect(
      await screen.findByText("Use a JPG, PNG or WebP photo."),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Add a photo to Studio" }),
    );
    fireEvent.change(screen.getByTestId("front-desk-photo-file"), {
      target: { files: [new File(["x"], "tiny.png", { type: "image/png" })] },
    });
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Reason for the change/), {
      target: { value: "Try" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Upload" }));
    expect(
      await within(dialog).findByText(
        "The photo is too small: at least 100 pixels a side.",
      ),
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    const [firstRemove] = screen.getAllByRole("button", { name: "Remove" });
    if (firstRemove === undefined) throw new Error("Remove missing");
    fireEvent.click(firstRemove);
    const remove = await screen.findByRole("dialog");
    expect(
      within(remove).getByText(/The AI stops sending this photo/),
    ).toBeTruthy();
    fireEvent.change(within(remove).getByLabelText(/Reason for the change/), {
      target: { value: "Old furniture" },
    });
    fireEvent.click(within(remove).getByRole("button", { name: "Remove" }));
    expect(await screen.findByText("Photo removed.")).toBeTruthy();
    expect(api.removePhoto).toHaveBeenCalledWith("p1", "ph-1", "Old furniture");
    expect(
      photoProblem(new FrontDeskInvalidError("FRONT_DESK_PHOTO_SAME_PHOTO")),
    ).toBe("ph_e_same");
    expect(photoProblem(new FrontDeskInvalidError("SOMETHING_NEW"))).toBe(
      "ph_e_failed",
    );
  });

  it("TEST-FE-2442 shows Khmer words when the person picked Khmer", async () => {
    renderCard(fakeApi(), "km");
    expect(
      await screen.findByRole("region", { name: "ការចងចាំ និងការរក្សាទុក" }),
    ).toBeTruthy();
    expect(screen.getByText("ចម្លើយ ក្នុងមួយនាក់ ក្នុងមួយថ្ងៃ")).toBeTruthy();
    cleanup();
    render(
      <UnitPhotosCard active api={fakeApi()} language="km" propertyId="p1" />,
    );
    expect(await screen.findByText(/ស្ទូឌីយោ/)).toBeTruthy();
  });
});

describe("Front desk AI history", () => {
  it("TEST-FE-2443 (DL-369) puts a person's chat of the day in one card, each reply under its question with its marks, the hand-over box and the cost", async () => {
    const items = [
      message("a1", "ANSWER", "我们有单间公寓。", {
        reply_to: "q1",
        tools_used: ["fill_request", "send_photos"],
        cost: "$0.02",
      }),
      message("q1", "QUESTION", "有单间吗？"),
      message("h1", "HANDOFF", "我已把您的消息转给前台。", {
        reply_to: "q2",
        reason: "DISCOUNT",
        cost: "$0.01",
      }),
      message("q2", "QUESTION", "能便宜一点吗", { language: "zh" }),
    ];
    const api = fakeApi({
      history: vi.fn().mockResolvedValue({ items, next_before: null }),
    });
    render(
      <FrontDeskAiHistoryPage active api={api} language="en" propertyId="p1" />,
    );
    const answer = await screen.findByText("我们有单间公寓。");
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getAllByRole("article")).toHaveLength(1);
    const chat = within(
      screen.getByRole("article", { name: "Li Wei · Chinese" }),
    );
    expect(chat.getByText("有单间吗？").closest(".ais-person")).not.toBeNull();
    expect(chat.getAllByText("Customer")).toHaveLength(2);
    const bubble = answer.closest(".ais-ai");
    if (!(bubble instanceof HTMLElement)) throw new Error("bubble missing");
    expect(within(bubble).getByText("Visit request filled")).toBeTruthy();
    expect(within(bubble).getByText("Photos sent")).toBeTruthy();
    expect(within(bubble).getByText("$0.02")).toBeTruthy();
    expect(chat.getByText("Passed to the front desk")).toBeTruthy();
    expect(
      chat.getByText(
        "Passed to the front desk at 09:12. Why: Asked for a lower price.",
      ),
    ).toBeTruthy();
  });

  it("TEST-FE-2672 (DL-365, DL-369) shows the whole question on the left and the answer on the right with its marks and cost", async () => {
    const api = fakeApi({
      history: vi.fn().mockResolvedValue({
        items: [
          message(
            "a1",
            "ANSWER",
            "Yes, we have a studio on the 3rd floor for $350.00 a month. I sent you 4 photos.",
            { reply_to: "q1", tools_used: ["send_photos"], cost: "$0.02" },
          ),
          message(
            "q1",
            "QUESTION",
            "Do you have a studio with a balcony for one person from January?",
          ),
        ],
        next_before: null,
      }),
    });
    render(
      <FrontDeskAiHistoryPage active api={api} language="en" propertyId="p1" />,
    );
    const answer = await screen.findByText(/^Yes, we have a studio/);
    const question = screen.getByText(
      "Do you have a studio with a balcony for one person from January?",
    );
    expect(question.closest(".ais-person")).not.toBeNull();
    const bubble = answer.closest(".ais-ai");
    expect(bubble).not.toBeNull();
    expect(screen.getByText("Photos sent").closest(".ais-ai")).toBe(bubble);
    expect(screen.getByText("$0.02").closest(".ais-ai")).toBe(bubble);
    expect(screen.getByText("Answered by the AI")).toBeTruthy();
  });

  it("TEST-FE-2444 filters by language, says when a language has no chats, and pages older chats", async () => {
    const history = vi
      .fn()
      .mockResolvedValueOnce({
        items: [message("q1", "QUESTION", "Hello")],
        next_before: "2026-11-24T02:12:00+00:00",
      })
      .mockResolvedValueOnce({
        items: [message("q0", "QUESTION", "Older one")],
        next_before: null,
      })
      .mockResolvedValueOnce({ items: [], next_before: null });
    render(
      <FrontDeskAiHistoryPage
        active
        api={fakeApi({ history })}
        language="en"
        propertyId="p1"
      />,
    );
    expect(await screen.findByText("Hello")).toBeTruthy();
    expect(screen.getByText("No answer yet")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show older" }));
    expect(await screen.findByText("Older one")).toBeTruthy();
    expect(history).toHaveBeenLastCalledWith(
      "p1",
      null,
      "2026-11-24T02:12:00+00:00",
    );
    fireEvent.change(screen.getByLabelText("Language"), {
      target: { value: "ko" },
    });
    expect(await screen.findByText("No chats in this language.")).toBeTruthy();
    expect(history).toHaveBeenLastCalledWith("p1", "ko", null);
  });

  it("TEST-FE-2445 keeps a reply whose question is on an older page; a limit is marked", () => {
    const rows = deskRows([
      message("l1", "LIMIT", "Limit", { reply_to: "gone" }),
    ]);
    const [row] = rows;
    if (row === undefined) throw new Error("row missing");
    expect(rows).toHaveLength(1);
    expect(deskMarks("en", row)).toEqual([["warn", "Limit reached"]]);
  });
});

describe("Front desk AI client and rights", () => {
  it("TEST-FE-2446 the history is for the Owner and the Manager right; the Settings tab for the Owner right, which also opens the Front desk AI page (DL-367)", () => {
    expect(pageAllowed("deskhistory", new Set(["audit.view"]))).toBe(false);
    expect(pageAllowed("deskhistory", new Set(["front_desk_ai.manage"]))).toBe(
      true,
    );
    expect(pageAllowed("deskhistory", new Set(["front_desk_ai.history"]))).toBe(
      true,
    );
    expect(pageAllowed("settings", new Set(["front_desk_ai.manage"]))).toBe(
      true,
    );
    expect(wholeFromText(" 30 ", 1, 30)).toBe(30);
    expect(wholeFromText("31", 1, 30)).toBeNull();
    expect(wholeFromText("2.5", 1, 30)).toBeNull();
  });

  it("TEST-FE-2447 saves with the version and the CSRF token, sends a photo as base64 and reads the refusal code", async () => {
    vi.spyOn(document, "cookie", "get").mockReturnValue(
      "__Host-prm_csrf=token-1",
    );
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: { ...CARD, version: 1 } }), {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              items: [
                { ...message("q1", "QUESTION", "Hi"), reason: "NEW_ONE" },
              ],
              next_before: null,
            },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: { code: "FRONT_DESK_PHOTO_PICTURE_TOO_THIN" },
          }),
          { status: 422 },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);
    const saved = await frontDeskAiApi.save("p 1", 0, {
      enabled: true,
      monthly_limit_usd_cents: 3000,
      daily_answers_per_person: 20,
      memory_days: 7,
      keep_months: 12,
      reason: "Test",
    });
    expect(saved.version).toBe(1);
    const [path, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(path).toBe("/properties/p%201/front-desk-ai");
    expect(init.method).toBe("PUT");
    expect(init.headers).toMatchObject({
      "If-Match": '"0"',
      "X-CSRF-Token": "token-1",
    });
    const page = await frontDeskAiApi.history("p1", "zh", null);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      "/properties/p1/front-desk-ai/history?limit=50&language=zh",
    );
    // A reason the app does not know is not shown.
    expect(page.items[0]?.reason).toBeNull();
    const refused = frontDeskAiApi.addPhoto(
      "p1",
      "STUDIO",
      new File(["abc"], "a.webp", { type: "" }),
      "New",
    );
    await expect(refused).rejects.toMatchObject({
      code: "FRONT_DESK_PHOTO_PICTURE_TOO_THIN",
    });
    const [photoPath, photoInit] = fetchMock.mock.calls[2] as [
      string,
      RequestInit,
    ];
    expect(photoPath).toBe("/properties/p1/front-desk-ai/photos");
    expect(JSON.parse(photoInit.body as string)).toEqual({
      unit_type: "STUDIO",
      media_type: "image/webp",
      content_base64: "YWJj",
      reason: "New",
    });
    await expect(
      frontDeskAiApi.addPhoto("p1", "STUDIO", new File(["x"], "a.gif"), "New"),
    ).rejects.toBeInstanceOf(FrontDeskInvalidError);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("TEST-FE-2448 maps 403 and 412 to their errors and discards a draft with its reason", async () => {
    vi.spyOn(document, "cookie", "get").mockReturnValue(
      "__Host-prm_csrf=token-1",
    );
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("{}", { status: 403 }))
      .mockResolvedValueOnce(new Response("{}", { status: 412 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ data: { result: "DISCARDED", id: "m 1" } }),
          { status: 200 },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);
    await expect(frontDeskAiApi.read("p1")).rejects.toBeInstanceOf(
      FrontDeskForbiddenError,
    );
    await expect(
      frontDeskAiApi.saveOfficeDays("p1", 0, { ...DAYS, reason: "x" }),
    ).rejects.toBeInstanceOf(FrontDeskChangedError);
    await frontDeskAiApi.discardDraft("p1", "m 1", "Wrong tone");
    const [path, init] = fetchMock.mock.calls[2] as [string, RequestInit];
    expect(path).toBe("/properties/p1/front-desk-ai/drafts/m%201/discard");
    expect(JSON.parse(init.body as string)).toEqual({ reason: "Wrong tone" });
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });
  });
});
