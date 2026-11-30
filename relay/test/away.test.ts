// DL-294 (owner 30 Nov 2026): when the server stops collecting. While it is away the relay says
// the system is down for a short time (not "Our office is closed now"), and each person who heard
// that gets one "We are back" message at the next collection. The Owner gets an alert from the
// alert bot after 10 minutes, again every 12 hours, and one when the server is back.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import {
  ALERT_AFTER_SECONDS,
  ALERT_AGAIN_SECONDS,
  BACK_PER_CALL,
  howLong,
  watchOffice,
} from "../src/away.ts";
import { cleanUp, handle, onTimer } from "../src/index.ts";
import { signInForTests } from "../src/telegram.ts";
import { officeKeys, officeRequest, testEnv } from "./fakes.ts";

// Monday 30 November 2026, 03:00 UTC (10:00 in Phnom Penh).
const NOW = Date.UTC(2026, 10, 30, 3, 0, 0) / 1000;
const keys = await officeKeys();
const TENANT = 4242;
const CUSTOMER = 5151;
const STAFF = 6161;
const OWNER = 7171;
const ALERT_TOKEN = "111111:DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD";
const ALERT_CHAT = "880088";

function said(text: string) {
  return { km: { text: `km ${text}` }, en: { text } };
}

function telegramFake() {
  const sent: { bot: string; chat_id: number | string; text: string }[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const found = /\/bot(\d+):[^/]+\/sendMessage$/.exec(String(input));
    if (found) {
      const body = JSON.parse(String(init?.body));
      const bot =
        {
          "123456": "TENANT",
          "654321": "STAFF",
          "777777": "CUSTOMER",
          "999999": "MANAGER",
          "111111": "ALERT",
        }[found[1] ?? ""] ?? "?";
      sent.push({ bot, ...body });
      return Response.json({ ok: true, result: { message_id: sent.length } });
    }
    if (/\/answerCallbackQuery$/.test(String(input))) {
      return Response.json({ ok: true, result: true });
    }
    return new Response("missing", { status: 404 });
  }) as typeof fetch;
  return { sent, fetcher };
}

function fingerprint(pem: string): string {
  return createHash("sha256").update(pem.trim(), "utf8").digest("hex");
}

async function setUp(alertFor: string | null = keys.publicPem) {
  const env = {
    ...testEnv(keys.publicPem),
    CUSTOMER_BOT_TOKEN: "777777:CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC",
    CUSTOMER_WEBHOOK_SECRET: "customer-webhook-secret",
    MANAGER_BOT_TOKEN: "999999:MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM",
    MANAGER_WEBHOOK_SECRET: "manager-webhook-secret",
    ...(alertFor === null
      ? {}
      : {
          ALERT_BOT: JSON.stringify({
            token: ALERT_TOKEN,
            chat_id: ALERT_CHAT,
            office: fingerprint(alertFor),
          }),
        }),
  };
  const bodies: Record<string, unknown> = {
    tenant: {
      messages: {
        menu: said("menu"),
        report_sent: said("we got your report"),
        report_sent_urgent: said("we got your urgent report"),
        helper_checking: said("Checking..."),
        helper_closed: said("Our system is down for a short time."),
        back: said("We are back."),
      },
      buttons: { "button.english": ["English"] },
      types: {},
      places: {},
      alert: { always: [], shifts: [] },
      staff_urgent: "",
      helper: true,
    },
    customer: {
      messages: {
        menu: said("menu"),
        received: said("received, number soon"),
        received_down: said("received, the system is down"),
        back: {
          ...said("We are back."),
          zh: { text: "我们已恢复。" },
        },
      },
      buttons: {
        "button.inquiry": ["Send an inquiry"],
        "button.chinese": ["中文"],
      },
      words: {},
      unit_types: [],
      faq: [],
      weekdays: {},
      months: {},
      utc_offset_minutes: 420,
      rules: {
        first_day: 2,
        last_day: 30,
        days_shown: 6,
        months_shown: 3,
        month_ahead_days: 14,
        max_name: 120,
        max_email: 120,
        max_note: 500,
        max_choices: 30,
        max_choice_chars: 60,
      },
    },
    staff: {
      messages: {
        check: said("scan received"),
        check_down: said("scan received, the system is down"),
        form: said("form received"),
        form_down: said("form received, the system is down"),
        urgent: said("urgent received"),
        back: said("the system works again"),
      },
      buttons: {},
      types: { "t-fire": { name_kh: "ភ្លើង", always_urgent: true } },
      places: {},
      alert: { always: [], shifts: [] },
      staff_urgent: "🚨 {type} · {where}",
    },
  };
  for (const [bot, texts] of Object.entries(bodies)) {
    const answer = await handle(
      await officeRequest("PUT", `/office/offline/${bot}`, NOW - 1000, {
        texts,
        links: {},
      }),
      env,
      () => NOW - 1000,
    );
    assert.equal(answer.status, 200);
  }
  for (const [bot, users] of [
    ["tenant", [{ id: TENANT, role: "TENANT", data: { unit: "305" } }]],
    ["staff", [{ id: STAFF, role: "STAFF", data: { name_km: "សុខ" } }]],
    ["manager", [{ id: OWNER, role: "OWNER", data: {} }]],
  ] as const) {
    const answer = await handle(
      await officeRequest("PUT", `/office/access/${bot}`, NOW - 1000, {
        users,
      }),
      env,
      () => NOW - 1000,
    );
    assert.equal(answer.status, 200);
  }
  return env;
}

type TestEnv = Awaited<ReturnType<typeof setUp>>;

let updateId = 0;

async function chat(
  env: TestEnv,
  bot: "tenant" | "customer" | "manager",
  user: number,
  text: string,
  at: number,
  fetcher: typeof fetch,
  language = "en",
) {
  updateId += 1;
  const answer = await handle(
    new Request(`https://relay.test/telegram/${bot}`, {
      method: "POST",
      headers: {
        "x-telegram-bot-api-secret-token": `${bot}-webhook-secret`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        update_id: updateId,
        message: {
          message_id: updateId,
          from: { id: user, language_code: language },
          chat: { id: user, type: "private" },
          text,
        },
      }),
    }),
    env,
    () => at,
    fetcher,
  );
  assert.equal(answer.status, 200);
}

async function collect(
  env: TestEnv,
  query: string,
  at: number,
  fetcher: typeof fetch,
) {
  const answer = await handle(
    await officeRequest("GET", `/office/items?${query}`, at),
    env,
    () => at,
    fetcher,
  );
  assert.equal(answer.status, 200);
}

function count(env: TestEnv, table: string): number {
  return (
    env.DB.sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get() as {
      n: number;
    }
  ).n;
}

test("DL-294: a question while the server is away hears the system is down, then one 'We are back'", async () => {
  const env = await setUp();
  const { sent, fetcher } = telegramFake();
  env.DB.sqlite
    .prepare(
      "INSERT INTO chats (bot, user_id, language, updated_at) VALUES ('TENANT', ?, 'en', ?)",
    )
    .run(TENANT, NOW - 1000);
  // The office collected last 3 minutes ago: away.
  await collect(env, "limit=50&bot=ask", NOW - 180, fetcher);
  await chat(env, "tenant", TENANT, "How much do I owe?", NOW, fetcher);
  await chat(env, "tenant", TENANT, "And the water?", NOW + 5, fetcher);
  await chat(env, "manager", OWNER, "How is today?", NOW + 6, fetcher, "km");
  assert.deepEqual(
    sent.map((m) => [m.bot, m.text]),
    [
      ["TENANT", "Our system is down for a short time."],
      ["TENANT", "Our system is down for a short time."],
      [
        "MANAGER",
        "កម្មវិធីកំពុងផ្អាកមួយរយៈខ្លី។ ខ្ញុំនឹងឆ្លើយ នៅពេលកម្មវិធីដំណើរការវិញ។",
      ],
    ],
  );
  assert.equal(count(env, "waiting"), 2); // one row a person and bot
  // The server is back: its first collection says "back" once, in each person's language.
  sent.length = 0;
  await collect(env, "limit=50&bot=ask", NOW + 60, fetcher);
  assert.deepEqual(sent.map((m) => [m.bot, m.chat_id, m.text]).sort(), [
    [
      "MANAGER",
      OWNER,
      "យើងបានត្រឡប់មកវិញហើយ។ យើងកំពុងឆ្លើយសាររបស់លោកអ្នកឥឡូវនេះ។",
    ],
    ["TENANT", TENANT, "We are back."],
  ]);
  assert.equal(count(env, "waiting"), 0);
  await collect(env, "limit=50", NOW + 70, fetcher);
  assert.equal(sent.length, 2);
  // While the server collects, the normal words, and no "back" later.
  await chat(env, "tenant", TENANT, "Is the gym open?", NOW + 80, fetcher);
  await chat(env, "manager", OWNER, "Any news?", NOW + 81, fetcher);
  assert.deepEqual(
    sent.slice(2).map((m) => m.text),
    ["Checking...", "Checking the app..."],
  );
  assert.equal(count(env, "waiting"), 0);
});

test("DL-294: a customer request and staff forms say the system is down only while it is", async () => {
  const env = await setUp();
  const { sent, fetcher } = telegramFake();
  const inquiry = async (at: number, language = "en") => {
    env.DB.sqlite
      .prepare(
        "INSERT INTO chats (bot, user_id, language, step, updated_at) " +
          "VALUES ('CUSTOMER', ?, ?, 'ask.check', ?) ON CONFLICT (bot, user_id) DO UPDATE " +
          "SET language = excluded.language, step = excluded.step, updated_at = excluded.updated_at",
      )
      .run(CUSTOMER, language, at);
    env.DB.sqlite
      .prepare(
        "INSERT INTO chat_requests (bot, user_id, data, updated_at) VALUES ('CUSTOMER', ?, ?, ?) " +
          "ON CONFLICT (bot, user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at",
      )
      .run(
        CUSTOMER,
        JSON.stringify({
          contact_by: "TELEGRAM",
          name: "Sok Dara",
          unit_type: "STUDIO",
          move_in: "2026-12",
        }),
        at,
      );
    await chat(env, "customer", CUSTOMER, "Send an inquiry", at, fetcher);
  };
  const signIn = await signInForTests(env.STAFF_BOT_TOKEN as string, {
    auth_date: String(NOW - 30),
    user: JSON.stringify({ id: STAFF, language_code: "km" }),
  });
  const form = async (fields: Record<string, unknown>, at: number) => {
    const answer = await handle(
      new Request("https://relay.test/form/staff", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ init_data: signIn, form: fields, photos: [] }),
      }),
      env,
      () => at,
      fetcher,
    );
    assert.equal(answer.status, 200);
  };
  // Never collected yet: away.
  await inquiry(NOW, "zh");
  await form({ type: "CHECK", mode: "IN", qr: "q", location: {} }, NOW + 1);
  await form({ type: "METER", readings: [] }, NOW + 2);
  await form(
    { type: "REPORT", kind: "UNIT", unit_id: "u-1", problem_type_id: "t-fire" },
    NOW + 3,
  );
  assert.deepEqual(
    sent.map((m) => [m.bot, m.text]),
    [
      ["CUSTOMER", "km received, the system is down"],
      ["STAFF", "km scan received, the system is down"],
      ["STAFF", "km form received, the system is down"],
      ["STAFF", "km urgent received"],
    ],
  );
  sent.length = 0;
  await collect(env, "limit=50", NOW + 30, fetcher);
  assert.deepEqual(
    sent.map((m) => [m.bot, m.text]),
    [
      ["CUSTOMER", "我们已恢复。"],
      ["STAFF", "km the system works again"],
    ],
  );
  // The server collects: the normal words.
  sent.length = 0;
  await inquiry(NOW + 40);
  await form({ type: "CHECK", mode: "OUT", qr: "q", location: {} }, NOW + 41);
  await form({ type: "METER", readings: [] }, NOW + 42);
  assert.deepEqual(
    sent.map((m) => m.text),
    ["received, number soon", "km scan received", "km form received"],
  );
  assert.equal(count(env, "waiting"), 0);
});

test("DL-294: at most 20 'We are back' messages at one collection, the rest at the next", async () => {
  const env = await setUp();
  const { sent, fetcher } = telegramFake();
  for (let person = 1; person <= BACK_PER_CALL + 5; person += 1) {
    env.DB.sqlite
      .prepare(
        "INSERT INTO waiting (bot, chat_id, language, at) VALUES ('TENANT', ?, 'km', ?)",
      )
      .run(person, NOW - 100 + person);
  }
  await collect(env, "limit=50&bot=ask", NOW, fetcher);
  assert.equal(sent.length, BACK_PER_CALL);
  assert.equal(sent[0]?.text, "km We are back.");
  await collect(env, "limit=50&bot=ask", NOW + 10, fetcher);
  assert.equal(sent.length, BACK_PER_CALL + 5);
  assert.deepEqual(new Set(sent.map((m) => m.chat_id)).size, BACK_PER_CALL + 5);
  // A row the office never came back for goes after 7 days.
  env.DB.sqlite
    .prepare(
      "INSERT INTO waiting (bot, chat_id, language, at) VALUES ('STAFF', 1, 'km', ?), ('STAFF', 2, 'km', ?)",
    )
    .run(NOW - 8 * 86400, NOW - 86400);
  await cleanUp(env, NOW);
  assert.equal(count(env, "waiting"), 1);
});

test("DL-294: the Owner's alert after 10 minutes, again after 12 hours, and 'back' at the next collection", async () => {
  const env = await setUp();
  const { sent, fetcher } = telegramFake();
  await collect(env, "limit=50", NOW, fetcher);
  env.DB.sqlite
    .prepare(
      "INSERT INTO items (id, bot, kind, received_at, sealed) VALUES ('i1', 'TENANT', 'update', ?, 'x'), ('i2', 'STAFF', 'form', ?, 'x')",
    )
    .run(
      new Date((NOW + 100) * 1000).toISOString(),
      new Date((NOW + 200) * 1000).toISOString(),
    );
  await watchOffice(env, NOW + ALERT_AFTER_SECONDS - 1, fetcher);
  assert.equal(sent.length, 0);
  await watchOffice(env, NOW + ALERT_AFTER_SECONDS, fetcher);
  assert.deepEqual(sent, [
    {
      bot: "ALERT",
      chat_id: ALERT_CHAT,
      text:
        "CHETANA Residence Management: health alert\nNEW: The cloud server has not collected " +
        "Telegram messages for 10 minutes. The relay keeps them safe for 7 days. Waiting now: 2.",
    },
  ]);
  // Not again within 12 hours.
  await watchOffice(env, NOW + 3600, fetcher);
  assert.equal(sent.length, 1);
  await watchOffice(
    env,
    NOW + ALERT_AFTER_SECONDS + ALERT_AGAIN_SECONDS,
    fetcher,
  );
  assert.equal(
    sent[1]?.text,
    "CHETANA Residence Management: health alert\nSTILL: The cloud server has not collected " +
      "Telegram messages for 12 hours 10 minutes. Waiting now: 2.",
  );
  // The server collects again: one "back" message, with how long it was away.
  await collect(env, "limit=50&bot=ask", NOW + 13 * 3600, fetcher);
  assert.equal(
    sent[2]?.text,
    "CHETANA Residence Management: health alert\nFIXED: The cloud server is back after " +
      "13 hours. It is collecting 2 waiting messages now.",
  );
  assert.equal(count(env, "office_alert"), 0);
  await collect(env, "limit=50", NOW + 13 * 3600 + 10, fetcher);
  await watchOffice(env, NOW + 13 * 3600 + 300, fetcher);
  assert.equal(sent.length, 3);
});

test("DL-294: no alert without the alert bot, for another office key (the Mac), or before the first collection", async () => {
  for (const alertFor of [
    null,
    "-----BEGIN PUBLIC KEY-----\nMac\n-----END PUBLIC KEY-----",
  ]) {
    const env = await setUp(alertFor);
    const { sent, fetcher } = telegramFake();
    await collect(env, "limit=50", NOW, fetcher);
    await watchOffice(env, NOW + 86400, fetcher);
    assert.equal(sent.length, 0);
  }
  const env = await setUp();
  const { sent, fetcher } = telegramFake();
  await watchOffice(env, NOW + 86400, fetcher);
  assert.equal(sent.length, 0);
  // The Mac collected last, before the server gave the alert bot: no alert until the server
  // has collected once.
  const moved = await setUp();
  moved.ALERT_BOT = JSON.stringify({
    ...JSON.parse(moved.ALERT_BOT as string),
    since: NOW + 60,
  });
  await collect(moved, "limit=50", NOW, fetcher);
  await watchOffice(moved, NOW + 3600, fetcher);
  assert.equal(sent.length, 0);
  await collect(moved, "limit=50", NOW + 3700, fetcher);
  await watchOffice(moved, NOW + 3700 + ALERT_AFTER_SECONDS, fetcher);
  assert.equal(sent.length, 1);
  sent.length = 0;
  // A failed send is tried again at the next run.
  await collect(env, "limit=50", NOW, fetcher);
  const failing = (async () =>
    new Response("down", { status: 502 })) as typeof fetch;
  await watchOffice(env, NOW + 900, failing);
  assert.equal(count(env, "office_alert"), 0);
  await watchOffice(env, NOW + 1200, fetcher);
  assert.equal(sent.length, 1);
});

test("DL-294: the timer runs every 5 minutes; the clean-up only once an hour", async () => {
  const env = await setUp();
  const { sent, fetcher } = telegramFake();
  await collect(env, "limit=50", NOW - 3600, fetcher);
  env.DB.sqlite
    .prepare(
      "INSERT INTO items (id, bot, kind, received_at, sealed) VALUES ('old', 'TENANT', 'update', ?, 'x')",
    )
    .run(new Date((NOW - 8 * 86400) * 1000).toISOString());
  await onTimer(env, (NOW + 5 * 60) * 1000, fetcher);
  assert.equal(count(env, "items"), 1);
  assert.equal(sent.length, 1); // the Owner's alert: away for more than 10 minutes
  await onTimer(env, (NOW + 60 * 60) * 1000, fetcher);
  assert.equal(count(env, "items"), 0);
  assert.equal(count(env, "dropped"), 1);
});

test("DL-294: how long the server was away, in plain words", () => {
  assert.equal(howLong(30), "1 minute");
  assert.equal(howLong(600), "10 minutes");
  assert.equal(howLong(3600), "1 hour");
  assert.equal(howLong(3600 + 20 * 60), "1 hour 20 minutes");
  assert.equal(howLong(47 * 3600 + 60), "47 hours 1 minute");
  assert.equal(howLong(48 * 3600), "2 days");
  assert.equal(howLong(3 * 86400 + 5 * 3600), "3 days 5 hours");
});
