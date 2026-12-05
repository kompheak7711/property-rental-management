// Makes e2e/fixtures/aistaff.har.json: made-up server answers for every AI staff page, so the
// screen check (e2e/screens.spec.ts) can open them without a database (AI staff design, PR 1,
// DL-366). Every name, Unit and number here is made up.
//
// It starts from e2e/fixtures/aioffice.har.json (the sign-in answers and the AI office day of
// Sunday 29 November 2026) and adds what that recording does not have: the four AI histories,
// the four AI settings with the Reports group and the Front desk AI's office days and photos,
// and the two settings rights the Owner has in the app (tenant_helper.manage and
// front_desk_ai.manage). The answers have the shapes the app's clients check.
//
// Run from the frontend folder, then commit the new file:
//     node e2e/make_ai_fixture.mjs

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const HERE = import.meta.dirname;
const SOURCE = join(HERE, "fixtures", "aioffice.har.json");
const TARGET = join(HERE, "fixtures", "aistaff.har.json");
const PROPERTY = "005abbee-4a7d-4683-b4ee-06f2b26d393e";
const ORIGIN = "https://127.0.0.1:5173";
const BASE = `${ORIGIN}/properties/${PROPERTY}`;

/** A time in Phnom Penh (UTC+7) on Sunday 29 November 2026, or another day of that month, as
 *  the server writes it. */
function at(hour, minute, day = 29) {
  const utc = hour - 7;
  return `2026-11-${String(day)}T${String(utc).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00+00:00`;
}

const REVIEW = {
  day_review_time: "18:00",
  urgent_repair_minutes: 60,
  repair_urgent_days: 1,
  repair_normal_days: 3,
  repeat_problem_count: 3,
  repeat_problem_days: 30,
  meter_late_days: 1,
  late_count_per_week: 2,
  expense_wait_days: 2,
};

const PHOTO = (id) => ({
  id,
  width: 1600,
  height: 1200,
  size_bytes: 200000,
  added_at: "2026-11-24T02:00:00Z",
});

/** [path after the Property, answer] for every GET the AI pages make. */
const ANSWERS = [
  [
    "/ai-manager",
    {
      enabled: true,
      owner_telegram_user_id: 512345678,
      report_time: "07:30",
      big_payment_usd_cents: 50000,
      quiet_from: "22:00",
      quiet_until: "06:00",
      monthly_limit_usd_cents: 3000,
      version: 4,
      month_cost: "$11.40",
      month_used_percent: 38,
      manager_actor_id: "b1000000-0000-4000-8000-000000000001",
      manager_name: "Vanna",
      manager_telegram_user_id: 623456789,
      manager_language: "km",
      manager_choices: [
        {
          actor_id: "b1000000-0000-4000-8000-000000000001",
          name: "Vanna (Manager)",
        },
      ],
      review: REVIEW,
    },
  ],
  [
    "/ai-manager/history",
    {
      next_before: null,
      items: [
        {
          id: "c1000000-0000-4000-8000-000000000006",
          occurred_at: at(18, 0),
          kind: "DAY_REVIEW",
          reply_to: null,
          body: "Day review, 29 Nov.\nDone: 6 tasks. Open: 3.\nLate: U204 air-con repair (5 days).\nMoney in today: $2,480.00 from 7 Invoices.",
          cost: "$0.04",
          chat_role: "OWNER",
        },
        {
          id: "c1000000-0000-4000-8000-000000000005",
          occurred_at: at(14, 12),
          kind: "ANSWER",
          reply_to: "c1000000-0000-4000-8000-000000000004",
          body: "5 Units have not paid this month: U103, U110, U204, U306, U401. Total $3,150.00.",
          cost: "$0.02",
          chat_role: "OWNER",
        },
        {
          id: "c1000000-0000-4000-8000-000000000004",
          occurred_at: at(14, 11),
          kind: "QUESTION",
          reply_to: null,
          body: "Who has not paid?",
          cost: "$0.00",
          chat_role: "OWNER",
        },
        {
          id: "c1000000-0000-4000-8000-000000000003",
          occurred_at: at(11, 5),
          kind: "WARNING",
          reply_to: null,
          body: "U112: no water, urgent, nobody on it for 1 hour.",
          cost: "$0.00",
          chat_role: "MANAGER",
        },
        {
          id: "c1000000-0000-4000-8000-000000000002",
          occurred_at: at(7, 31),
          kind: "SUGGESTION",
          reply_to: null,
          body: "Give U204 air-con repair to Dara, due today?",
          cost: "$0.01",
          chat_role: "OWNER",
        },
        {
          id: "c1000000-0000-4000-8000-000000000001",
          occurred_at: at(7, 30),
          kind: "MORNING_REPORT",
          reply_to: null,
          body: "Good morning. Today: 2 check-ins, 1 check-out, 3 repairs open, 5 unpaid Invoices ($3,150.00).",
          cost: "$0.03",
          chat_role: "OWNER",
        },
      ],
    },
  ],
  [
    "/reports-group",
    {
      state: "LINKED",
      enabled: true,
      title: "Made-up Reports group",
      language: "en",
      linked_at: "2026-11-28T04:58:00+00:00",
      linked_by_owner: true,
      broken_reason: null,
      broken_at: null,
      ai_manager_on: true,
      manager_set: true,
      manager_name: "Vanna",
      check: {
        checked_at: "2026-11-29T05:30:00+00:00",
        owner_in: true,
        manager_in: true,
        others: 0,
      },
      joined: [],
      last_post: { at: "2026-11-29T11:00:00+00:00", topic: "DAILY" },
      topics: ["DAILY", "URGENT", "MONEY", "TASKS", "AI_STAFF"],
      version: 3,
    },
  ],
  [
    "/tenant-helper",
    {
      enabled: true,
      monthly_limit_usd_cents: 3000,
      daily_answers_per_tenant: 20,
      version: 2,
      month_cost: "$14.20",
      month_used_percent: 47,
    },
  ],
  [
    "/tenant-helper/history",
    {
      next_before: null,
      units: [
        {
          unit_id: "a1000000-0000-4000-8000-000000000205",
          unit_number: "A205",
        },
        {
          unit_id: "a1000000-0000-4000-8000-000000000208",
          unit_number: "U208",
        },
      ],
      items: [
        {
          id: "d1000000-0000-4000-8000-000000000006",
          occurred_at: at(14, 21),
          kind: "HANDOFF",
          reply_to: "d1000000-0000-4000-8000-000000000005",
          unit_id: "a1000000-0000-4000-8000-000000000208",
          unit_number: "U208",
          tenant_name: "Sok Dara",
          body: "I passed your question to the office. They will answer you soon.",
          reason: "NOT_KNOWN",
          summary: "Asks to keep an e-bike in the room and charge it there",
          report: null,
          cost: "$0.01",
        },
        {
          id: "d1000000-0000-4000-8000-000000000005",
          occurred_at: at(14, 20),
          kind: "QUESTION",
          reply_to: null,
          unit_id: "a1000000-0000-4000-8000-000000000208",
          unit_number: "U208",
          tenant_name: "Sok Dara",
          body: "Can I keep my e-bike in the room and charge it?",
          reason: null,
          summary: null,
          report: null,
          cost: "$0.00",
        },
        {
          id: "d1000000-0000-4000-8000-000000000004",
          occurred_at: at(9, 13),
          kind: "ANSWER",
          reply_to: "d1000000-0000-4000-8000-000000000003",
          unit_id: "a1000000-0000-4000-8000-000000000205",
          unit_number: "A205",
          tenant_name: "Chan Sreyneang",
          body: "You have 2 unpaid Invoices: INV-0412 $350.00 (rent, due 5 December) and INV-0398 $42.50 (water, due 1 December).",
          reason: null,
          summary: null,
          report: null,
          cost: "$0.02",
        },
        {
          id: "d1000000-0000-4000-8000-000000000003",
          occurred_at: at(9, 12),
          kind: "QUESTION",
          reply_to: null,
          unit_id: "a1000000-0000-4000-8000-000000000205",
          unit_number: "A205",
          tenant_name: "Chan Sreyneang",
          body: "How much do I owe?",
          reason: null,
          summary: null,
          report: null,
          cost: "$0.00",
        },
        {
          id: "d1000000-0000-4000-8000-000000000002",
          occurred_at: at(8, 2),
          kind: "ANSWER",
          reply_to: "d1000000-0000-4000-8000-000000000001",
          unit_id: "a1000000-0000-4000-8000-000000000205",
          unit_number: "A205",
          tenant_name: "Chan Sreyneang",
          body: "I made a Problem report for the air-con. Tap Send to send it to the office.",
          reason: null,
          summary: null,
          report: null,
          cost: "$0.02",
        },
        {
          id: "d1000000-0000-4000-8000-000000000001",
          occurred_at: at(8, 1),
          kind: "QUESTION",
          reply_to: null,
          unit_id: "a1000000-0000-4000-8000-000000000205",
          unit_number: "A205",
          tenant_name: "Chan Sreyneang",
          body: "The air-con is dripping water on the floor",
          reason: null,
          summary: null,
          // DL-369: the server puts the filled Problem report on the question.
          report: {
            type_name_en: "Air-con",
            type_name_kh: "ម៉ាស៊ីនត្រជាក់",
            urgent: false,
            sent: true,
            report_number: "UP-0133",
            expired: false,
          },
          cost: "$0.00",
        },
        // DL-369: a chat of the day before, with an answer long enough for Show all.
        {
          id: "d1000000-0000-4000-8000-000000000008",
          occurred_at: at(18, 41, 28),
          kind: "ANSWER",
          reply_to: "d1000000-0000-4000-8000-000000000007",
          unit_id: "a1000000-0000-4000-8000-000000000208",
          unit_number: "U208",
          tenant_name: "Sok Dara",
          body: "Moving out at the end of your Lease works like this:\n1. Tell the office 30 days before the day you leave.\n2. The office books a joint inspection of the room with you.\n3. On the last day you give back all keys and key cards.\n4. The office reads the water and power meters.\n5. Your Deposit comes back less any unpaid Invoices and repairs.\n6. The office sends the Deposit to your ABA account within 14 days.\n7. You get a letter with every amount.",
          reason: null,
          summary: null,
          report: null,
          cost: "$0.03",
        },
        {
          id: "d1000000-0000-4000-8000-000000000007",
          occurred_at: at(18, 40, 28),
          kind: "QUESTION",
          reply_to: null,
          unit_id: "a1000000-0000-4000-8000-000000000208",
          unit_number: "U208",
          tenant_name: "Sok Dara",
          body: "What do I need to do to move out next month?",
          reason: null,
          summary: null,
          report: null,
          cost: "$0.00",
        },
      ],
    },
  ],
  [
    "/front-desk-ai",
    {
      enabled: true,
      monthly_limit_usd_cents: 2000,
      daily_answers_per_person: 15,
      memory_days: 7,
      keep_months: 12,
      version: 3,
      month_cost: "$3.10",
      month_used_percent: 16,
    },
  ],
  [
    "/front-desk-ai/office-days",
    {
      open_weekdays: [1, 2, 3, 4, 5, 6],
      morning_opens: "07:00",
      morning_closes: "11:00",
      afternoon_opens: "13:00",
      afternoon_closes: "17:00",
      version: 1,
    },
  ],
  [
    "/front-desk-ai/photos",
    {
      types: [
        {
          code: "STUDIO",
          name_en: "Studio",
          name_km: "ស្ទូឌីយោ",
          photos: [
            PHOTO("e1000000-0000-4000-8000-000000000001"),
            PHOTO("e1000000-0000-4000-8000-000000000002"),
          ],
        },
        {
          code: "ONE_BED",
          name_en: "1 bedroom",
          name_km: "1 បន្ទប់គេង",
          photos: [PHOTO("e1000000-0000-4000-8000-000000000003")],
        },
        {
          code: "TWO_BED",
          name_en: "2 bedrooms",
          name_km: "2 បន្ទប់គេង",
          photos: [],
        },
      ],
    },
  ],
  [
    "/front-desk-ai/history",
    {
      next_before: null,
      items: [
        {
          id: "f1000000-0000-4000-8000-000000000004",
          occurred_at: at(15, 41),
          kind: "HANDOFF",
          reply_to: "f1000000-0000-4000-8000-000000000003",
          sender_name: "Lim Sophal",
          language: "km",
          body: "ខ្ញុំបានបញ្ជូនសាររបស់អ្នកទៅផ្នែកទទួលភ្ញៀវហើយ។",
          reason: "DISCOUNT",
          tools_used: [],
          cost: "$0.01",
        },
        {
          id: "f1000000-0000-4000-8000-000000000003",
          occurred_at: at(15, 40),
          kind: "QUESTION",
          reply_to: null,
          sender_name: "Lim Sophal",
          language: "km",
          body: "អាចបញ្ចុះតម្លៃបានទេ?",
          reason: null,
          tools_used: [],
          cost: "$0.00",
        },
        {
          id: "f1000000-0000-4000-8000-000000000002",
          occurred_at: at(10, 3),
          kind: "ANSWER",
          reply_to: "f1000000-0000-4000-8000-000000000001",
          sender_name: "Ana Lopez",
          language: "en",
          body: "Yes, we have Studios free from 15 December. Monthly rent is from $380. Would you like to visit?",
          reason: null,
          tools_used: ["free_types", "faq"],
          cost: "$0.02",
        },
        {
          id: "f1000000-0000-4000-8000-000000000001",
          occurred_at: at(10, 2),
          kind: "QUESTION",
          reply_to: null,
          sender_name: "Ana Lopez",
          language: "en",
          body: "Hi, do you have a studio for next month?",
          reason: null,
          tools_used: [],
          cost: "$0.00",
        },
      ],
    },
  ],
  [
    "/accountant-ai",
    {
      enabled: true,
      monthly_limit_usd_cents: 2000,
      version: 2,
      month_cost: "$2.60",
      month_used_percent: 13,
    },
  ],
  [
    "/accountant-ai/history",
    {
      next_before: null,
      items: [
        {
          id: "91000000-0000-4000-8000-000000000003",
          job: "READ_BILL",
          occurred_at: at(10, 41),
          who_name: "Dara",
          status: "DONE",
          why: null,
          cost: "$0.03",
          details: {
            form: "URGENT_REPORT",
            supplier: "Sok Heng Hardware",
            currency: "USD",
            total_minor: 2500,
            fields: 8,
            record_number: "ER-0063",
          },
        },
        {
          id: "91000000-0000-4000-8000-000000000002",
          job: "BOOKS_CHECK",
          occurred_at: "2026-11-28T19:00:00+00:00",
          who_name: null,
          status: "DONE",
          why: null,
          cost: "$0.02",
          details: {
            run_on: "2026-11-29",
            fix: 0,
            check: 2,
            info: 1,
            asked: 0,
            reasons: 0,
          },
        },
        {
          id: "91000000-0000-4000-8000-000000000001",
          job: "MONTH_NOTE",
          occurred_at: "2026-11-28T09:12:00+00:00",
          who_name: null,
          status: "SHOWN",
          why: null,
          cost: "$0.05",
          details: {
            month: "2026-10-01",
            try_no: 1,
            numbers_checked: 14,
            words: 186,
          },
        },
      ],
    },
  ],
];

/** A plain grey picture for each Unit-type photo of the Front desk AI settings. */
const PHOTO_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#c9c2b4"/></svg>';

function entry(url, text, mimeType = "application/json") {
  return {
    request: { method: "GET", url },
    response: {
      status: 200,
      headers: [{ name: "content-type", value: mimeType }],
      content: { mimeType, text },
    },
  };
}

const har = JSON.parse(readFileSync(SOURCE, "utf8"));
const entries = har.log.entries.map((each) => {
  if (!each.request.url.endsWith("/identity/me/access")) return each;
  // The Owner of the recording had the AI office and history rights; the app also gives the
  // Owner the two settings rights below (Settings, "AI staff").
  const access = JSON.parse(each.response.content.text);
  const capabilities = access.data.capabilities;
  for (const capability of ["tenant_helper.manage", "front_desk_ai.manage"])
    if (!capabilities.some((one) => one.capability === capability))
      capabilities.push({ capability, property_ids: [PROPERTY] });
  capabilities.sort((a, b) => a.capability.localeCompare(b.capability));
  return {
    ...each,
    response: {
      ...each.response,
      content: { ...each.response.content, text: JSON.stringify(access) },
    },
  };
});
for (const [path, data] of ANSWERS)
  entries.push(
    entry(
      `${BASE}${path}`,
      JSON.stringify({ data, meta: { request_id: "recorded" } }),
    ),
  );
for (const type of ANSWERS.find(([path]) => path === "/front-desk-ai/photos")[1]
  .types)
  for (const photo of type.photos)
    entries.push(
      entry(
        `${BASE}/front-desk-ai/photos/${photo.id}`,
        PHOTO_SVG,
        "image/svg+xml",
      ),
    );

writeFileSync(
  TARGET,
  `${JSON.stringify({ log: { ...har.log, entries } }, null, 1)}\n`,
);
console.log(`Wrote ${TARGET}: ${String(entries.length)} answers.`);
