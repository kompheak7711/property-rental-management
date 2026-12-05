// AI staff design PR 1 (DL-366): the face and the status of every AI, and the AI pages in the
// screen check.

import { readFileSync } from "node:fs";

import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AiOfficePage } from "../aioffice/AiOfficePage";
import type { AiOfficeApi, AiOfficeDay } from "../aioffice/aiOfficeClient";
import {
  AiFace,
  type AiStaffId,
  AiStatus,
  aiStatus,
  aiStatusText,
} from "./AiFace";

afterEach(() => {
  cleanup();
});

const STAFF: readonly AiStaffId[] = [
  "AI_MANAGER",
  "TENANT_HELPER",
  "FRONT_DESK_AI",
  "ACCOUNTANT_AI",
];

function card(
  staff: AiStaffId,
  enabled: boolean,
  percent: number | null,
): AiOfficeDay["staff"][number] {
  return {
    staff,
    enabled,
    counts: {},
    books: null,
    history: percent !== null,
    month_cost: percent === null ? null : "$1.00",
    monthly_limit: percent === null ? null : "$20.00",
    month_used_percent: percent,
  };
}

describe("AI face and status", () => {
  it("TEST-FE-2674 an AI is Off when the Owner turned it off, else Limit reached from 100% of this month's limit, Near limit from 80%, and Working below or with no cost shown", () => {
    expect(aiStatus(false, 100)).toBe("OFF");
    expect(aiStatus(false, null)).toBe("OFF");
    expect(aiStatus(true, 100)).toBe("LIMIT");
    expect(aiStatus(true, 130)).toBe("LIMIT");
    expect(aiStatus(true, 99)).toBe("NEAR_LIMIT");
    expect(aiStatus(true, 80)).toBe("NEAR_LIMIT");
    expect(aiStatus(true, 79)).toBe("WORKING");
    expect(aiStatus(true, 0)).toBe("WORKING");
    expect(aiStatus(true, null)).toBe("WORKING");
    expect(
      (["WORKING", "NEAR_LIMIT", "LIMIT", "OFF"] as const).map((code) => [
        aiStatusText("en", code),
        aiStatusText("km", code),
      ]),
    ).toEqual([
      ["Working", "កំពុងធ្វើការ"],
      ["Near limit", "ជិតដល់កម្រិត"],
      ["Limit reached", "ដល់កម្រិតហើយ"],
      ["Off", "បិទ"],
    ]);
    render(<AiStatus code="NEAR_LIMIT" language="en" />);
    const chip = screen.getByText("Near limit");
    expect(chip.className).toBe("ui-chip warn ais-status");
    expect(chip.querySelector(".ais-dot")?.getAttribute("aria-hidden")).toBe(
      "true",
    );
  });

  it("TEST-FE-2675 each AI has its own face colour, lighter in dark mode, and the face is hidden from screen readers", () => {
    const { container } = render(
      <>
        {STAFF.map((staff) => (
          <AiFace key={staff} size={40} staff={staff} />
        ))}
      </>,
    );
    const faces = [...container.querySelectorAll("svg.ais-face")];
    expect(faces.map((face) => face.getAttribute("data-staff"))).toEqual(STAFF);
    for (const face of faces) {
      expect(face.getAttribute("aria-hidden")).toBe("true");
      expect(face.getAttribute("width")).toBe("40");
    }
    const css = readFileSync("src/aistaff/aiStaff.css", "utf8");
    const [light, dark] = css.split("@media (prefers-color-scheme: dark)");
    const colours = (part: string | undefined) =>
      [...(part ?? "").matchAll(/--ai-[a-z]+: (#[0-9a-f]{6});/g)].map(
        (match) => match[1],
      );
    expect(colours(light)).toEqual([
      "#4d6153",
      "#36607e",
      "#9a7450",
      "#6a5478",
    ]);
    expect(new Set(colours(dark)).size).toBe(4);
    expect(colours(dark)).not.toEqual(colours(light));
  });

  it("TEST-FE-2676 the AI office cards show each AI's face and its status word instead of one robot icon and an Off chip", async () => {
    const day: AiOfficeDay = {
      day: "2026-11-29",
      today: "2026-11-29",
      can_give: false,
      can_faq: false,
      staff: [
        card("AI_MANAGER", true, 38),
        card("TENANT_HELPER", true, 80),
        card("FRONT_DESK_AI", false, 16),
        card("ACCOUNTANT_AI", true, 100),
      ],
      suggestions: [],
      tasks: [],
      questions: [],
      handovers: [],
      faq: [],
    };
    const api = {
      day: vi.fn().mockResolvedValue(day),
      reports: vi.fn().mockResolvedValue({
        day: "2026-11-29",
        today: "2026-11-29",
        search: null,
        topic: null,
        counts: {},
        items: [],
      }),
    } as unknown as AiOfficeApi;
    render(<AiOfficePage active api={api} language="en" propertyId="p1" />);
    const expected: Record<string, [AiStaffId, string]> = {
      "AI Manager": ["AI_MANAGER", "Working"],
      "Tenant helper": ["TENANT_HELPER", "Near limit"],
      "Front desk AI": ["FRONT_DESK_AI", "Off"],
      "Accountant AI": ["ACCOUNTANT_AI", "Limit reached"],
    };
    for (const [name, [staff, status]] of Object.entries(expected)) {
      const article = await screen.findByRole("article", { name });
      expect(
        article.querySelector("svg.ais-face")?.getAttribute("data-staff"),
      ).toBe(staff);
      expect(article.querySelector(".shell-icon")).toBeNull();
      expect(within(article).getByText(status).className).toContain(
        "ais-status",
      );
    }
  });

  it("TEST-FE-2677 the screen check opens the four AI histories (each AI page's Chats tab since DL-367), the AI settings (three Settings tabs since DL-370), the Today tabs (DL-368) and the AI office in Khmer, from made-up answers of 29 Nov 2026", () => {
    // e2e/screens.ts belongs to the screen check's own project, so it is read as text here.
    const list = readFileSync("e2e/screens.ts", "utf8");
    const ai = [
      ...list.matchAll(
        /name: "([a-z-]+)",\s+hash: "([^"]+)",\s+fixture: "aistaff",/g,
      ),
    ].map((match) => [match[1], match[2]]);
    // DL-367: the histories are the Chats tabs of the AI pages, the settings their Settings tab.
    expect(ai).toEqual([
      ["ai-manager-history", "#/aihistory?tab=chats"],
      ["tenant-helper-history", "#/helperhistory?tab=chats"],
      ["front-desk-history", "#/deskhistory?tab=chats"],
      ["accountant-history", "#/accountanthistory?tab=chats"],
      ["settings-ai-staff", "#/helperhistory?tab=settings"],
      // DL-370: the AI Manager's and the Front desk AI's Settings tabs, in short sections.
      ["settings-ai-manager", "#/aihistory?tab=settings"],
      ["settings-front-desk", "#/deskhistory?tab=settings"],
      ["ai-manager-today", "#/aihistory"],
      ["ai-manager-today-khmer", "#/aihistory"],
      ["tenant-helper-today", "#/helperhistory"],
      ["accountant-today", "#/accountanthistory"],
      ["ai-office-khmer", "#/aioffice"],
    ]);
    expect(list).toMatch(
      /name: "ai-office-khmer",[^}]+storage: \{ "chetana\.language": "km" \}/,
    );
    const har = JSON.parse(
      readFileSync("e2e/fixtures/aistaff.har.json", "utf8"),
    ) as { log: { entries: { request: { url: string } }[] } };
    const paths = new Set(
      har.log.entries.map((entry) => new URL(entry.request.url).pathname),
    );
    const property = "/properties/005abbee-4a7d-4683-b4ee-06f2b26d393e";
    for (const end of [
      "/ai-office",
      "/ai-office/reports",
      "/ai-manager",
      "/ai-manager/history",
      "/reports-group",
      "/tenant-helper",
      "/tenant-helper/history",
      "/front-desk-ai",
      "/front-desk-ai/history",
      "/front-desk-ai/office-days",
      "/front-desk-ai/photos",
      "/accountant-ai",
      "/accountant-ai/history",
    ])
      expect(paths).toContain(`${property}${end}`);
    // Every person and business in the answers is made up.
    expect(JSON.stringify(har)).toContain("Made-up Reports group");
  });
});
