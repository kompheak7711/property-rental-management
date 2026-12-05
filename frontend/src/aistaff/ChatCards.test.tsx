// AI staff design PR 5 (DL-369): the chats of each AI as cards with bubbles, like Telegram, and
// the Accountant AI's Work log as cards. One card for the chat of one person on one day, under
// a heading for the day; a hand-over as a dashed box; a long message shows 6 lines and Show all.

import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { type AccountantAiHistoryItem } from "../accountantai/accountantAiClient";
import { JobCard, resultTone } from "../accountantai/AccountantAiHistoryPage";
import { managerChats } from "../aimanager/AiManagerHistoryPage";
import type { AiMessage } from "../aimanager/aiManagerClient";
import { deskChats } from "../frontdeskai/FrontDeskAiHistoryPage";
import type { DeskMessage } from "../frontdeskai/frontDeskAiClient";
import { todayInPhnomPenh } from "../shell/format";
import { helperChats } from "../tenanthelper/TenantHelperHistoryPage";
import type { HelperMessage } from "../tenanthelper/tenantHelperClient";
import {
  ChatList,
  dayTitle,
  DayGroups,
  groupBy,
  isLong,
  LongText,
} from "./ChatCards";

afterEach(() => {
  cleanup();
});

/** 09:12 in Phnom Penh on 24 Nov 2026, plus some minutes. */
function at(minutes: number, day = "24"): string {
  return new Date(
    Date.UTC(2026, 10, Number(day), 2, 12 + minutes),
  ).toISOString();
}

function helper(
  id: string,
  kind: HelperMessage["kind"],
  body: string,
  extra: Partial<HelperMessage> = {},
): HelperMessage {
  return {
    id,
    occurred_at: at(0),
    kind,
    reply_to: null,
    unit_id: "u-205",
    unit_number: "A205",
    tenant_name: "Chan Sreyneang",
    body,
    reason: null,
    summary: null,
    report: null,
    cost: "$0.00",
    ...extra,
  };
}

function desk(
  id: string,
  kind: DeskMessage["kind"],
  body: string,
  extra: Partial<DeskMessage> = {},
): DeskMessage {
  return {
    id,
    occurred_at: at(0),
    kind,
    reply_to: null,
    sender_name: "Ana Lopez",
    language: "en",
    body,
    reason: null,
    tools_used: [],
    cost: "$0.00",
    ...extra,
  };
}

function manager(
  id: string,
  kind: AiMessage["kind"],
  body: string,
  extra: Partial<AiMessage> = {},
): AiMessage {
  return {
    id,
    occurred_at: at(0),
    kind,
    reply_to: null,
    body,
    cost: "$0.00",
    chat_role: "OWNER",
    ...extra,
  };
}

function job(
  status: string,
  extra: Partial<AccountantAiHistoryItem> = {},
): AccountantAiHistoryItem {
  return {
    id: "j1",
    job: "READ_BILL",
    occurred_at: at(0),
    who_name: "Dara",
    status,
    why: null,
    cost: "$0.01",
    details: { fields: 4, supplier: null, record_number: null },
    ...extra,
  };
}

const LONG = Array.from(
  { length: 8 },
  (_, line) => `Line ${String(line + 1)} of the AI's long answer.`,
).join("\n");

describe("AI staff design PR 5: chats as cards", () => {
  it("TEST-FE-2726 shows a long message in 6 lines with Show all, and the whole message after it", () => {
    expect(isLong("x".repeat(280))).toBe(false);
    expect(isLong("x".repeat(281))).toBe(true);
    expect(isLong("a\nb\nc\nd\ne\nf")).toBe(false);
    expect(isLong("a\nb\nc\nd\ne\nf\ng")).toBe(true);

    render(<LongText language="en" text="How much do I owe?" />);
    expect(screen.getByText("How much do I owe?").className).toBe("ais-text");
    expect(screen.queryByRole("button")).toBeNull();
    cleanup();

    render(<LongText language="en" text={LONG} />);
    const text = screen.getByText(/^Line 1 of/);
    expect(text.classList.contains("ais-clamp")).toBe(true);
    const more = screen.getByRole("button", { name: "Show all" });
    expect(more.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(more);
    expect(text.classList.contains("ais-clamp")).toBe(false);
    const less = screen.getByRole("button", { name: "Show less" });
    expect(less.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(less);
    expect(text.classList.contains("ais-clamp")).toBe(true);
  });

  it("TEST-FE-2727 makes one card for each tenant's chat of a day, its messages in the order they were sent, under a heading for each day", () => {
    expect(
      groupBy(["b1", "a1", "b2", "a2"], (item) => item.slice(0, 1)),
    ).toEqual([
      { key: "b", items: ["b1", "b2"] },
      { key: "a", items: ["a1", "a2"] },
    ]);
    // Newest first, as the history sends them: two tenants talk at the same time on the 24th,
    // and Chan Sreyneang also wrote on the 23rd.
    const items = [
      helper("a3", "ANSWER", "Yes, from 07:00.", {
        reply_to: "q3",
        occurred_at: at(9),
        cost: "$0.01",
      }),
      helper("q3", "QUESTION", "Is the gym open tomorrow?", {
        occurred_at: at(8),
      }),
      helper("q2", "QUESTION", "Can I pay by Wing?", {
        occurred_at: at(5),
        unit_number: "U208",
        tenant_name: "Sok Dara",
      }),
      helper("a1", "ANSWER", "You owe $350.00.", {
        reply_to: "q1",
        occurred_at: at(1),
        cost: "$0.02",
      }),
      helper("q1", "QUESTION", "How much do I owe?", { occurred_at: at(0) }),
      helper("q0", "QUESTION", "Is the water off today?", {
        occurred_at: at(0, "23"),
      }),
    ];
    const chats = helperChats("en", items);
    expect(chats.map((chat) => [chat.day, chat.title, chat.when])).toEqual([
      ["2026-11-24", "Chan Sreyneang · A205", "09:12"],
      ["2026-11-24", "Sok Dara · U208", "09:17"],
      ["2026-11-23", "Chan Sreyneang · A205", "09:12"],
    ]);
    expect(chats[0]?.bubbles.map((item) => [item.side, item.text])).toEqual([
      ["person", "How much do I owe?"],
      ["ai", "You owe $350.00."],
      ["person", "Is the gym open tomorrow?"],
      ["ai", "Yes, from 07:00."],
    ]);
    render(<ChatList chats={chats} id="t" language="en" />);
    expect(
      screen
        .getAllByRole("heading", { level: 2 })
        .map((head) => head.textContent),
    ).toEqual(["Tuesday 24/11/2026", "Monday 23/11/2026"]);
    const first = screen.getAllByRole("article")[0];
    if (first === undefined) throw new Error("card missing");
    expect(within(first).getByRole("heading", { level: 3 }).textContent).toBe(
      "Chan Sreyneang · A205",
    );
    expect(within(first).getAllByText("Tenant")).toHaveLength(2);
    expect(within(first).getByText("Answered by the AI")).toBeTruthy();
    expect(dayTitle("en", "2026-11-24", "2026-11-24")).toBe(
      "Today, Tuesday 24/11/2026",
    );
  });

  it("TEST-FE-2728 says at the top how a chat ended, says No answer yet under a waiting question, and puts the Problem report marks on the message", () => {
    const report = {
      type_name_en: "Air-con",
      type_name_kh: "ម៉ាស៊ីនត្រជាក់",
      urgent: true,
      sent: false,
      report_number: null,
      expired: false,
    };
    const head = (items: HelperMessage[]) => helperChats("en", items)[0]?.head;
    expect(
      head([
        helper("h1", "HANDOFF", "I passed it to the office.", {
          reply_to: "q1",
        }),
        helper("q1", "QUESTION", "Can I keep a cat?"),
      ]),
    ).toEqual(["info", "Passed to the office"]);
    expect(
      head([
        helper("l1", "LIMIT", "Please use the buttons.", { reply_to: "q1" }),
        helper("q1", "QUESTION", "Hello?"),
      ]),
    ).toEqual(["warn", "Limit reached"]);
    expect(head([helper("q1", "QUESTION", "Hello?")])).toBeNull();

    const waiting = helperChats("en", [
      helper("q1", "QUESTION", "The air-con drips.", { report }),
    ])[0]?.bubbles[0];
    expect(waiting?.note).toBe("No answer yet");
    expect(waiting?.marks).toEqual([
      ["ok", "Problem report filled"],
      ["info", "Waiting for Send"],
      ["err", "Urgent"],
    ]);
    const answered = helperChats("en", [
      helper("a1", "ANSWER", "I made a Problem report.", { reply_to: "q1" }),
      helper("q1", "QUESTION", "The air-con drips.", { report }),
    ])[0]?.bubbles;
    expect(answered?.map((item) => item.marks.length)).toEqual([0, 3]);
    expect(answered?.[1]?.note).toBeNull();
  });

  it("TEST-FE-2729 puts the Owner's and the Manager's chat of a day in their own cards, the app's own messages on the right with what they are", () => {
    const chats = managerChats("en", [
      manager("w1", "WARNING", "U112: no water.", {
        chat_role: "MANAGER",
        occurred_at: at(30),
      }),
      manager("a1", "ANSWER", "5 Units have not paid.", {
        reply_to: "q1",
        occurred_at: at(2),
        cost: "$0.02",
      }),
      manager("q1", "QUESTION", "Who has not paid?", { occurred_at: at(1) }),
      manager("r1", "MORNING_REPORT", "Good morning.", { cost: "$0.03" }),
    ]);
    expect(chats.map((chat) => chat.title)).toEqual([
      "Manager's chat",
      "Owner's chat",
    ]);
    expect(
      chats[1]?.bubbles.map((item) => [
        item.side,
        item.label,
        item.who,
        item.time,
        item.cost,
      ]),
    ).toEqual([
      ["ai", "Morning report", "Sent by the app", "09:12", "$0.03"],
      ["person", null, "Owner", "09:13", null],
      ["ai", null, null, "09:14", "$0.02"],
    ]);
    render(<ChatList chats={chats} id="m" language="en" />);
    const owner = within(screen.getByRole("article", { name: "Owner's chat" }));
    expect(owner.getByText("Morning report")).toBeTruthy();
    expect(owner.getByText("Sent by the app")).toBeTruthy();
    expect(owner.getAllByText("AI")).toHaveLength(2);
    expect(
      within(screen.getByRole("article", { name: "Manager's chat" })).getByText(
        "Warning",
      ),
    ).toBeTruthy();
  });

  it("TEST-FE-2730 names a Front desk AI chat by the person and the language, and shows a hand-over to the front desk as a dashed box", () => {
    const chats = deskChats("en", [
      desk("h1", "HANDOFF", "I passed your question to our front desk.", {
        reply_to: "q1",
        reason: "DISCOUNT",
        occurred_at: at(1),
        cost: "$0.01",
      }),
      desk("q1", "QUESTION", "Can you give me a lower price?"),
      desk("q0", "QUESTION", "你好", { sender_name: "", language: "zh" }),
    ]);
    expect(chats.map((chat) => [chat.title, chat.head])).toEqual([
      ["Ana Lopez · English", ["info", "Passed to the front desk"]],
      ["– · Chinese", null],
    ]);
    render(<ChatList chats={chats} id="d" language="en" />);
    const card = within(
      screen.getByRole("article", { name: "Ana Lopez · English" }),
    );
    expect(card.getByText("Customer")).toBeTruthy();
    const box = card.getByText(
      "Passed to the front desk at 09:13. Why: Asked for a lower price.",
    );
    expect(box.closest(".ais-hand")).not.toBeNull();
    expect(card.getByText("$0.01")).toBeTruthy();
  });

  it("TEST-FE-2731 colours the result of each Work log card and puts today's cards under Today", () => {
    expect(
      resultTone(job("DONE", { details: { record_number: "ER-1" } })),
    ).toBe("ok");
    expect(resultTone(job("DONE"))).toBe("neutral");
    expect(resultTone(job("WAITING"))).toBe("info");
    expect(resultTone(job("UNREADABLE"))).toBe("warn");
    expect(resultTone(job("FAILED"))).toBe("err");
    expect(resultTone(job("ASKING", { job: "BOOKS_CHECK" }))).toBe("info");
    expect(resultTone(job("NO_AI", { job: "MONTH_NOTE" }))).toBe("warn");
    expect(resultTone(job("SHOWN", { job: "MONTH_NOTE" }))).toBe("ok");

    const now = new Date().toISOString();
    const items = [job("DONE", { occurred_at: now })];
    render(
      <DayGroups
        dayOfItem={() => todayInPhnomPenh()}
        id="w"
        items={items}
        keyOf={(item) => item.id}
        language="en"
        render={(item) => <JobCard item={item} language="en" />}
      />,
    );
    expect(screen.getByRole("heading", { level: 2 }).textContent).toMatch(
      /^Today, /,
    );
    const card = within(screen.getByRole("article"));
    expect(card.getByText("Read the bill")).toBeTruthy();
    expect(card.getByText(/ · for Dara$/)).toBeTruthy();
    expect(
      card.getByText("Not on a record yet").classList.contains("neutral"),
    ).toBe(true);
    expect(card.queryByRole("link")).toBeNull();
  });

  it("TEST-FE-2732 shows the chat cards in Khmer", () => {
    render(
      <ChatList
        chats={helperChats("km", [
          helper("h1", "HANDOFF", LONG, {
            reply_to: "q1",
            reason: "MONEY_DISPUTE",
            occurred_at: at(1),
          }),
          helper("q1", "QUESTION", "តើខ្ញុំអាចបង់ប្រាក់សប្ដាហ៍ក្រោយបានទេ?"),
        ])}
        id="k"
        language="km"
      />,
    );
    expect(screen.getByText("អ្នកជួល")).toBeTruthy();
    expect(screen.getByText("បានបញ្ជូនទៅការិយាល័យ")).toBeTruthy();
    expect(
      screen.getByText(
        "បានបញ្ជូនទៅការិយាល័យនៅម៉ោង 09:13។ មូលហេតុ៖ វិវាទប្រាក់។",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "បង្ហាញទាំងអស់" })).toBeTruthy();
  });
});
