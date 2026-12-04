// The AI Manager bot in the relay (DL-264, AI Manager step 4): the relay answers at once, never
// answers a question itself, keeps every message sealed for the office, and hands the office the
// Manager items on their own.

import assert from "node:assert/strict";
import { test } from "node:test";

import { handle } from "../src/index.ts";
import { officeKeys, officeRequest, openSealed, testEnv } from "./fakes.ts";

const NOW = 1_793_000_000;
const clock = () => NOW;
const keys = await officeKeys();
const OWNER = 4242;
const MANAGER = 5151;

function managerEnv() {
  const env = {
    ...testEnv(keys.publicPem),
    MANAGER_BOT_TOKEN: "999999:MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM",
    MANAGER_WEBHOOK_SECRET: "manager-webhook-secret",
  };
  // The office collects the AI Manager's items (DL-294: else the relay says the app is down).
  env.DB.sqlite
    .prepare("INSERT INTO office_seen (what, at) VALUES ('manager', ?)")
    .run(NOW);
  return env;
}

function managerUpdate(
  id: number,
  user: number,
  text: string,
  language = "en",
) {
  return {
    update_id: id,
    message: {
      message_id: id,
      from: { id: user, language_code: language },
      chat: { id: user, type: "private" },
      text,
    },
  };
}

function webhook(update: unknown, secret = "manager-webhook-secret") {
  return new Request("https://relay.test/telegram/manager", {
    method: "POST",
    headers: {
      "x-telegram-bot-api-secret-token": secret,
      "content-type": "application/json",
    },
    body: JSON.stringify(update),
  });
}

function recorder() {
  const sent: { url: string; body: Record<string, unknown> }[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    sent.push({
      url: String(input),
      body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
    });
    return Response.json({ ok: true, result: {} });
  }) as typeof fetch;
  return { sent, fetcher };
}

async function setOwner(env: ReturnType<typeof managerEnv>, users: unknown[]) {
  return handle(
    await officeRequest("PUT", "/office/access/manager", NOW, { users }),
    env,
    clock,
  );
}

async function pull(env: ReturnType<typeof managerEnv>, query: string) {
  const answer = await handle(
    await officeRequest("GET", `/office/items?${query}`, NOW),
    env,
    clock,
  );
  return (await answer.json()) as {
    items: { id: string; bot: string; sealed: string }[];
  };
}

test("the Owner hears 'Checking the app...' and anyone else 'This bot is private.'", async () => {
  const env = managerEnv();
  assert.equal(
    (await setOwner(env, [{ id: OWNER, role: "OWNER" }])).status,
    200,
  );
  const { sent, fetcher } = recorder();
  await handle(
    webhook(managerUpdate(1, OWNER, "Who has not paid?")),
    env,
    clock,
    fetcher,
  );
  await handle(
    webhook(managerUpdate(2, 5555, "hello", "km")),
    env,
    clock,
    fetcher,
  );
  assert.equal(sent.length, 2);
  assert.match(sent[0]!.url, /\/bot999999:M+\/sendMessage$/);
  assert.deepEqual(sent[0]!.body, {
    chat_id: OWNER,
    text: "Checking the app...",
  });
  assert.deepEqual(sent[1]!.body, { chat_id: 5555, text: "បូតនេះជាបូតឯកជន។" });

  const { items } = await pull(env, "limit=50&bot=manager");
  assert.equal(items.length, 2);
  const opened = await Promise.all(
    items.map(async (item) =>
      JSON.parse(
        new TextDecoder().decode(
          await openSealed(
            keys.privateKey,
            Buffer.from(item.sealed, "base64"),
            item.id,
          ),
        ),
      ),
    ),
  );
  const first = opened.find((item) => item.telegram_user_id === OWNER);
  assert.equal(first.telegram_user_id, OWNER);
  assert.equal(first.payload.message.text, "Who has not paid?");
  assert.deepEqual(first.relay, {
    answered: true,
    said: "checking",
    owner: true,
    manager: false,
  });
});

test("DL-288: the Manager on the list hears 'Checking the app...' too", async () => {
  const env = managerEnv();
  assert.equal(
    (
      await setOwner(env, [
        { id: OWNER, role: "OWNER" },
        { id: MANAGER, role: "MANAGER" },
      ])
    ).status,
    200,
  );
  const { sent, fetcher } = recorder();
  await handle(
    webhook(managerUpdate(11, MANAGER, "ម៉ោងប៉ុន្មាន?", "km")),
    env,
    clock,
    fetcher,
  );
  assert.deepEqual(sent[0]!.body, {
    chat_id: MANAGER,
    text: "កំពុងពិនិត្យកម្មវិធី...",
  });
  const { items } = await pull(env, "limit=50&bot=manager");
  const opened = JSON.parse(
    new TextDecoder().decode(
      await openSealed(
        keys.privateKey,
        Buffer.from(items[0]!.sealed, "base64"),
        items[0]!.id,
      ),
    ),
  );
  assert.deepEqual(opened.relay, {
    answered: true,
    said: "checking",
    owner: false,
    manager: true,
  });
});

test("DL-290: the Manager's answer under '✍️ Write your answer' gets no 'Checking the app...', and Reply stops its sign", async () => {
  const env = managerEnv();
  await setOwner(env, [
    { id: OWNER, role: "OWNER" },
    { id: MANAGER, role: "MANAGER" },
  ]);
  const { sent, fetcher } = recorder();
  const answer = (id: number, user: number, prompt: string, isBot = true) => {
    const update = managerUpdate(id, user, "ចាំ 10 នាទី", "km");
    return {
      ...update,
      message: {
        ...update.message,
        reply_to_message: {
          message_id: 50,
          from: { id: 999999, is_bot: isBot },
          chat: { id: user, type: "private" },
          text: prompt,
        },
      },
    };
  };
  await handle(
    webhook(answer(21, MANAGER, "✍️ សរសេរចម្លើយទៅ Dara")),
    env,
    clock,
    fetcher,
  );
  assert.equal(sent.length, 0);
  // A reply to any other message is a question, as before.
  await handle(
    webhook(answer(22, MANAGER, "Good morning. CHETANA report")),
    env,
    clock,
    fetcher,
  );
  await handle(
    webhook(answer(23, MANAGER, "✍️ not the bot", false)),
    env,
    clock,
    fetcher,
  );
  await handle(
    webhook(answer(24, OWNER, "✍️ សរសេរចម្លើយទៅ Dara")),
    env,
    clock,
    fetcher,
  );
  assert.deepEqual(
    sent.map((one) => (one.body as { text: string }).text),
    [
      "កំពុងពិនិត្យកម្មវិធី...",
      "កំពុងពិនិត្យកម្មវិធី...",
      "កំពុងពិនិត្យកម្មវិធី...",
    ],
  );
  await handle(
    webhook({
      update_id: 25,
      callback_query: {
        id: "tap-25",
        from: { id: MANAGER, language_code: "km" },
        message: { message_id: 41, chat: { id: MANAGER, type: "private" } },
        data: "am:fd:say:6b1c3f9e-0d6f-4a59-9a39-2b8e8f1d7a10",
      },
    }),
    env,
    clock,
    fetcher,
  );
  assert.deepEqual(sent.at(-1)!.body, { callback_query_id: "tap-25" });
  const { items } = await pull(env, "limit=50&bot=manager");
  const kept = await Promise.all(
    items.map(async (item) =>
      JSON.parse(
        new TextDecoder().decode(
          await openSealed(
            keys.privateKey,
            Buffer.from(item.sealed, "base64"),
            item.id,
          ),
        ),
      ),
    ),
  );
  assert.equal(kept.length, 5);
  const first = kept.find((item) => item.update_id === 21);
  assert.equal(first.payload.message.text, "ចាំ 10 នាទី");
  assert.deepEqual(first.relay, {
    answered: false,
    said: null,
    owner: false,
    manager: true,
  });
});

test("DL-288: a tap on the Manager's language buttons stops its sign and is kept for the office", async () => {
  const env = managerEnv();
  await setOwner(env, [
    { id: OWNER, role: "OWNER" },
    { id: MANAGER, role: "MANAGER" },
  ]);
  const { sent, fetcher } = recorder();
  const tap = (id: number, data: string) => ({
    update_id: id,
    callback_query: {
      id: `tap-${id}`,
      from: { id: MANAGER, language_code: "km" },
      message: { message_id: 40, chat: { id: MANAGER, type: "private" } },
      data,
    },
  });
  await handle(webhook(tap(12, "am:lang:km")), env, clock, fetcher);
  await handle(webhook(tap(13, "th:other")), env, clock, fetcher);
  assert.equal(sent.length, 1);
  assert.match(sent[0]!.url, /\/bot999999:M+\/answerCallbackQuery$/);
  assert.deepEqual(sent[0]!.body, { callback_query_id: "tap-12" });
  const { items } = await pull(env, "limit=50&bot=manager");
  assert.equal(items.length, 2);
  const kept = await Promise.all(
    items.map(async (item) =>
      JSON.parse(
        new TextDecoder().decode(
          await openSealed(
            keys.privateKey,
            Buffer.from(item.sealed, "base64"),
            item.id,
          ),
        ),
      ),
    ),
  );
  assert.ok(
    kept.some((item) => item.payload.callback_query?.data === "am:lang:km"),
  );
});

test("/start tells anyone their own account number, so the Owner can turn the bot on", async () => {
  const env = managerEnv();
  const { sent, fetcher } = recorder();
  await handle(webhook(managerUpdate(3, 31337, "/start")), env, clock, fetcher);
  assert.equal(sent.length, 1);
  assert.match(
    String(sent[0]!.body.text),
    /^Your Telegram account number is 31337\./,
  );
});

test("Manager items come only with ?bot=manager, and the others never with it", async () => {
  const env = managerEnv();
  const { fetcher } = recorder();
  await handle(
    webhook(managerUpdate(4, OWNER, "Free units?")),
    env,
    clock,
    fetcher,
  );
  await handle(
    new Request("https://relay.test/telegram/tenant", {
      method: "POST",
      headers: {
        "x-telegram-bot-api-secret-token": "tenant-webhook-secret",
        "content-type": "application/json",
      },
      body: JSON.stringify(managerUpdate(5, 777, "hi")),
    }),
    env,
    clock,
    fetcher,
  );
  const others = await pull(env, "limit=50");
  assert.deepEqual(
    others.items.map((item) => item.bot),
    ["TENANT"],
  );
  const manager = await pull(env, "limit=50&bot=manager");
  assert.deepEqual(
    manager.items.map((item) => item.bot),
    ["MANAGER"],
  );
});

test("a wrong webhook word, a Manager form and a second Owner or Manager on its list are refused", async () => {
  const env = managerEnv();
  const { sent, fetcher } = recorder();
  const refused = await handle(
    webhook(managerUpdate(6, OWNER, "x"), "wrong"),
    env,
    clock,
    fetcher,
  );
  assert.equal(refused.status, 404);
  assert.equal(sent.length, 0);
  const form = await handle(
    new Request("https://relay.test/form/manager", {
      method: "POST",
      body: "{}",
    }),
    env,
    clock,
  );
  assert.equal(form.status, 404);
  const two = await setOwner(env, [
    { id: OWNER, role: "OWNER" },
    { id: 7, role: "OWNER" },
  ]);
  assert.equal(two.status, 400);
  const twoManagers = await setOwner(env, [
    { id: OWNER, role: "OWNER" },
    { id: 7, role: "MANAGER" },
    { id: 8, role: "MANAGER" },
  ]);
  assert.equal(twoManagers.status, 400);
  const staffRole = await setOwner(env, [{ id: OWNER, role: "STAFF" }]);
  assert.equal(staffRole.status, 400);
  const offline = await handle(
    await officeRequest("PUT", "/office/offline/manager", NOW, {
      texts: {},
      links: {},
    }),
    env,
    clock,
  );
  assert.equal(offline.status, 400);
  assert.equal((await setOwner(env, [])).status, 200);
});
