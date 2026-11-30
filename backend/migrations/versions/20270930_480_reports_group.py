# ruff: noqa: E501
"""All reports in one place, step 2: the Reports group in Telegram (DL-293).

Owner (30 Nov 2026, "Gather all bot reports in one place"): "Yes, set the bots to send their
reports to one Topics group." Agreed the same day ("All recommended", then "Ok" on phases 3 to
5): one private Telegram group with Topics, the Owner and the Manager only; only the AI Manager
bot posts there, each report in its topic (Daily reports, Urgent, Money, Tasks, AI staff), in one
language for the group; no buttons in the group; only Urgent posts in the quiet hours; the Owner
links it by sending /link in the group from the Owner's own Telegram account; a join warns the
Owner; a broken link sends the reports back to private chats; Settings turns it off or on.

1. `app.reports_group_settings`: one row per Property (the group, on or off, its language, its
   state LINKED, BROKEN or FORGOTTEN), versioned; the Owner changes it through the app, the bot
   job only links it and marks it broken.
2. Append-only logs: `app.reports_group_topics` (the topic of each kind; the newest one is
   used, so a deleted topic is made again), `app.reports_group_posts` (each try to post a
   report: SENT once per group, FAILED at most 5 times), `app.reports_group_events` (linked, a
   link refused, turned off or on, language, forgotten, broken, topic made, joined, left) and
   `app.reports_group_member_checks` (the hourly check: the Owner in, the Manager in, how many
   others).
3. Bot job functions (no app account: the job holds the AI Manager bot): the state, link, topic
   made, the reports due, posted, broken, joined or left, and members checked.
4. Owner functions (`ai_manager.manage`, versioned and audited): the card, turn off or on and
   the language, and forget the group.

The group works only while the AI Manager is on: it is the AI Manager bot. Reports made before
the link (or while it was off) are not posted; a report is posted within 24 hours or not at all
(it stays in the Reports list). The Manager's own copies are never posted: the group gets the
Owner's copy (the Owner agreed the Manager reads the group). Customers' own words are never
posted, only the AI's short summary, as saved in step 1. Technical shape by Claude under the
owner's 2026-10-23 22:30 rule. Additive, forward-only; no money record changes.
"""

from collections.abc import Sequence

from alembic import op
from sqlalchemy import text

revision: str = "20270930_480"
down_revision: str | None = "20270928_479"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

JOB_FUNCTIONS = (
    "app.reports_group_state(uuid)",
    "app.reports_group_link(uuid,bigint,text,bigint,boolean,boolean)",
    "app.reports_group_topic_made(uuid,bigint,text,bigint)",
    "app.reports_group_due(uuid,boolean,integer)",
    "app.reports_group_posted(uuid,uuid,bigint,bigint,text,bigint,text)",
    "app.reports_group_broken(uuid,bigint,text)",
    "app.reports_group_member(uuid,bigint,text,bigint,text)",
    "app.reports_group_members_checked(uuid,bigint,boolean,boolean,integer)",
)
OWNER_FUNCTIONS = (
    "app.reports_group_card(uuid,uuid)",
    "app.set_reports_group(uuid,uuid,boolean,text,integer)",
    "app.forget_reports_group(uuid,uuid,integer)",
)
INTERNAL_FUNCTIONS = (
    "app.reports_group_member_in(uuid,bigint)",
    "app.reports_group_card_of(uuid)",
)
LOGS = (
    "reports_group_topics",
    "reports_group_posts",
    "reports_group_events",
    "reports_group_member_checks",
)

SCHEMA = r"""
CREATE TABLE app.reports_group_settings (
    property_id uuid PRIMARY KEY REFERENCES app.properties(id) ON DELETE RESTRICT,
    chat_id bigint NOT NULL CHECK (chat_id < 0),
    title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 255),
    state text NOT NULL CHECK (state IN ('LINKED', 'BROKEN', 'FORGOTTEN')),
    enabled boolean NOT NULL DEFAULT true,
    language text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'km')),
    linked_at timestamptz NOT NULL,
    linked_by_telegram_user_id bigint NOT NULL CHECK (linked_by_telegram_user_id > 0),
    posting_since timestamptz NOT NULL,
    broken_reason text CHECK (broken_reason ~ '^[a-z][a-z0-9_]{1,40}$'),
    broken_at timestamptz,
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    updated_by uuid REFERENCES app.actor_identities(actor_id) ON DELETE RESTRICT,
    updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    CONSTRAINT reports_group_settings_broken CHECK (
        (state = 'BROKEN') = (broken_reason IS NOT NULL AND broken_at IS NOT NULL))
);
COMMENT ON TABLE app.reports_group_settings IS
    'All reports in one place (DL-293): the Property''s Reports group in Telegram: the group, on or off, its language and state; versioned; the Owner changes it in the app, the bot job links it and marks it broken';
COMMENT ON COLUMN app.reports_group_settings.posting_since IS
    'Reports made before this time (the link, or the last Turn on) are not posted';

CREATE TABLE app.reports_group_topics (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    property_id uuid NOT NULL REFERENCES app.properties(id) ON DELETE RESTRICT,
    chat_id bigint NOT NULL CHECK (chat_id < 0),
    topic text NOT NULL CHECK (topic IN ('DAILY', 'URGENT', 'MONEY', 'TASKS', 'AI_STAFF')),
    thread_id bigint NOT NULL CHECK (thread_id > 0),
    made_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
CREATE INDEX reports_group_topics_newest
    ON app.reports_group_topics (property_id, chat_id, topic, made_at DESC, id DESC);
COMMENT ON TABLE app.reports_group_topics IS
    'All reports in one place (DL-293): the topic the bot made for each kind of report; the newest one per group and kind is used; append-only';

CREATE TABLE app.reports_group_posts (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    item_id uuid NOT NULL REFERENCES app.report_feed_items(id) ON DELETE RESTRICT,
    chat_id bigint NOT NULL CHECK (chat_id < 0),
    thread_id bigint CHECK (thread_id > 0),
    attempted_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    outcome text NOT NULL CHECK (outcome IN ('SENT', 'FAILED')),
    telegram_message_id bigint CHECK (telegram_message_id > 0),
    error_code text CHECK (error_code ~ '^[a-z][a-z0-9_]{1,40}$'),
    CONSTRAINT reports_group_posts_shape CHECK (
        (outcome = 'SENT') = (telegram_message_id IS NOT NULL)
        AND (outcome = 'SENT') = (error_code IS NULL))
);
CREATE UNIQUE INDEX reports_group_posts_sent_once
    ON app.reports_group_posts (chat_id, item_id) WHERE outcome = 'SENT';
CREATE INDEX reports_group_posts_item ON app.reports_group_posts (item_id, chat_id);
COMMENT ON TABLE app.reports_group_posts IS
    'All reports in one place (DL-293): each try to post a report in the Reports group: SENT once per group, FAILED at most 5 times; append-only';

CREATE TABLE app.reports_group_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    property_id uuid NOT NULL REFERENCES app.properties(id) ON DELETE RESTRICT,
    chat_id bigint NOT NULL CHECK (chat_id < 0),
    event text NOT NULL CHECK (event IN ('LINKED', 'LINK_REFUSED', 'TURNED_OFF', 'TURNED_ON',
        'LANGUAGE', 'FORGOTTEN', 'BROKEN', 'TOPIC_MADE', 'JOINED', 'LEFT')),
    telegram_user_id bigint CHECK (telegram_user_id > 0),
    name text CHECK (char_length(btrim(name)) BETWEEN 1 AND 200),
    detail text CHECK (detail ~ '^[A-Za-z0-9_:.-]{1,60}$'),
    actor_id uuid REFERENCES app.actor_identities(actor_id) ON DELETE RESTRICT,
    occurred_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    CONSTRAINT reports_group_events_person CHECK (
        event NOT IN ('JOINED', 'LEFT', 'LINKED', 'LINK_REFUSED') OR telegram_user_id IS NOT NULL)
);
CREATE INDEX reports_group_events_newest
    ON app.reports_group_events (property_id, chat_id, occurred_at DESC, id DESC);
COMMENT ON TABLE app.reports_group_events IS
    'All reports in one place (DL-293): what happened to the Reports group: linked, a link refused, turned off or on, language, forgotten, broken, a topic made, someone joined or left; append-only';

CREATE TABLE app.reports_group_member_checks (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    property_id uuid NOT NULL REFERENCES app.properties(id) ON DELETE RESTRICT,
    chat_id bigint NOT NULL CHECK (chat_id < 0),
    checked_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    owner_telegram_user_id bigint CHECK (owner_telegram_user_id > 0),
    owner_in boolean NOT NULL,
    manager_telegram_user_id bigint CHECK (manager_telegram_user_id > 0),
    manager_in boolean NOT NULL,
    others integer NOT NULL CHECK (others BETWEEN 0 AND 200000),
    CONSTRAINT reports_group_member_checks_owner CHECK (
        NOT owner_in OR owner_telegram_user_id IS NOT NULL),
    CONSTRAINT reports_group_member_checks_manager CHECK (
        NOT manager_in OR manager_telegram_user_id IS NOT NULL)
);
CREATE INDEX reports_group_member_checks_newest
    ON app.reports_group_member_checks (property_id, chat_id, checked_at DESC, id DESC);
COMMENT ON TABLE app.reports_group_member_checks IS
    'All reports in one place (DL-293): the hourly check (and the check after a join or a leave): the Owner in the group, the Manager in the group, how many other people; append-only';
"""

FUNCTIONS = r"""
-- Internal: whether a Telegram account is the Owner or the Manager and in the Reports group
-- now: the group is linked and on, the AI Manager is on, and the newest member check of the
-- group since it was linked found the account in it.
CREATE FUNCTION app.reports_group_member_in(p_property uuid, p_telegram_user_id bigint)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT coalesce((
        SELECT (checked.owner_in AND checked.owner_telegram_user_id = p_telegram_user_id
                AND (ai.settings ->> 'owner_telegram_user_id')::bigint = p_telegram_user_id)
            OR (checked.manager_in AND checked.manager_telegram_user_id = p_telegram_user_id
                AND (ai.settings ->> 'manager_telegram_user_id')::bigint = p_telegram_user_id)
        FROM app.reports_group_settings AS saved
        CROSS JOIN LATERAL (SELECT app.ai_manager_settings(saved.property_id) AS settings) AS ai
        CROSS JOIN LATERAL (
            SELECT checks.* FROM app.reports_group_member_checks AS checks
            WHERE checks.property_id = saved.property_id AND checks.chat_id = saved.chat_id
              AND checks.checked_at >= saved.linked_at
            ORDER BY checks.checked_at DESC, checks.id DESC LIMIT 1
        ) AS checked
        WHERE saved.property_id = p_property AND saved.state = 'LINKED' AND saved.enabled
          AND coalesce((ai.settings ->> 'enabled')::boolean, false)
    ), false)
$$;

-- The bot job: the group's state on every run (every 10 seconds).
CREATE FUNCTION app.reports_group_state(p_property uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT jsonb_build_object(
        'state', coalesce(saved.state, 'NONE'),
        'active', coalesce(saved.state = 'LINKED' AND saved.enabled
            AND coalesce((ai.settings ->> 'enabled')::boolean, false), false),
        'enabled', saved.enabled,
        'chat_id', saved.chat_id,
        'title', saved.title,
        'language', coalesce(saved.language, 'en'),
        'topics', coalesce((
            SELECT jsonb_object_agg(newest.topic, newest.thread_id)
            FROM (SELECT DISTINCT ON (made.topic) made.topic, made.thread_id
                  FROM app.reports_group_topics AS made
                  WHERE made.property_id = saved.property_id AND made.chat_id = saved.chat_id
                  ORDER BY made.topic, made.made_at DESC, made.id DESC) AS newest),
            '{}'::jsonb),
        'check_due', saved.state = 'LINKED' AND NOT EXISTS (
            SELECT 1 FROM app.reports_group_member_checks AS checks
            WHERE checks.property_id = saved.property_id AND checks.chat_id = saved.chat_id
              AND checks.checked_at >= saved.linked_at
              AND checks.checked_at > statement_timestamp() - interval '1 hour'))
    FROM app.properties AS property
    CROSS JOIN LATERAL (SELECT app.ai_manager_settings(property.id) AS settings) AS ai
    LEFT JOIN app.reports_group_settings AS saved ON saved.property_id = property.id
    WHERE property.id = p_property
$$;
COMMENT ON FUNCTION app.reports_group_state(uuid) IS
    'All reports in one place (DL-293): the Reports group''s state for the bot job: linked or not, on (and the AI Manager on), the group, its language, its topics and whether the hourly member check is due';

-- The bot job: the Owner sent /link in a group.
CREATE FUNCTION app.reports_group_link(p_property uuid, p_chat bigint, p_title text,
    p_telegram_user_id bigint, p_is_forum boolean, p_can_manage_topics boolean)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_ai jsonb;
    v_result text;
    v_title text := left(nullif(btrim(coalesce(p_title, '')), ''), 255);
BEGIN
    IF p_property IS NULL OR p_chat IS NULL OR p_chat >= 0 OR p_telegram_user_id IS NULL
        OR p_telegram_user_id <= 0 THEN
        RAISE EXCEPTION 'The link is not valid' USING ERRCODE = '22023', HINT = 'NOT_VALID';
    END IF;
    PERFORM 1 FROM app.properties AS property WHERE property.id = p_property FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'The Property was not found' USING ERRCODE = '22023', HINT = 'NOT_FOUND';
    END IF;
    v_ai := app.ai_manager_settings(p_property);
    v_result := CASE
        WHEN NOT coalesce((v_ai ->> 'enabled')::boolean, false) THEN 'OFF'
        WHEN (v_ai ->> 'owner_telegram_user_id')::bigint IS DISTINCT FROM p_telegram_user_id
            THEN 'NOT_OWNER'
        WHEN NOT coalesce(p_is_forum, false) THEN 'NO_TOPICS'
        WHEN NOT coalesce(p_can_manage_topics, false) THEN 'NOT_ADMIN'
        ELSE 'LINKED' END;
    IF v_result <> 'LINKED' THEN
        INSERT INTO app.reports_group_events (property_id, chat_id, event, telegram_user_id,
            detail)
        VALUES (p_property, p_chat, 'LINK_REFUSED', p_telegram_user_id, v_result);
        RETURN v_result;
    END IF;
    INSERT INTO app.reports_group_settings AS saved (property_id, chat_id, title, state,
        enabled, linked_at, linked_by_telegram_user_id, posting_since)
    VALUES (p_property, p_chat, coalesce(v_title, 'Reports group'), 'LINKED', true,
        statement_timestamp(), p_telegram_user_id, statement_timestamp())
    ON CONFLICT (property_id) DO UPDATE SET chat_id = excluded.chat_id,
        title = excluded.title, state = 'LINKED', enabled = true,
        linked_at = excluded.linked_at,
        linked_by_telegram_user_id = excluded.linked_by_telegram_user_id,
        posting_since = excluded.posting_since, broken_reason = NULL, broken_at = NULL,
        version = saved.version + 1, updated_by = NULL, updated_at = statement_timestamp();
    INSERT INTO app.reports_group_events (property_id, chat_id, event, telegram_user_id)
    VALUES (p_property, p_chat, 'LINKED', p_telegram_user_id);
    RETURN 'LINKED';
END $$;
COMMENT ON FUNCTION app.reports_group_link(uuid, bigint, text, bigint, boolean, boolean) IS
    'All reports in one place (DL-293): /link in a group links it when it comes from the Owner''s Telegram account, the group has Topics and the bot may manage topics (LINKED); else NOT_OWNER, NO_TOPICS, NOT_ADMIN or OFF (the AI Manager is off), saved as a refused link';

-- The bot job: a topic made (at the link, or again after it was deleted).
CREATE FUNCTION app.reports_group_topic_made(p_property uuid, p_chat bigint, p_topic text,
    p_thread bigint)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    IF p_topic IS NULL OR p_topic NOT IN ('DAILY', 'URGENT', 'MONEY', 'TASKS', 'AI_STAFF')
        OR p_thread IS NULL OR p_thread <= 0 THEN
        RAISE EXCEPTION 'The topic is not valid' USING ERRCODE = '22023', HINT = 'NOT_VALID';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM app.reports_group_settings AS saved
                   WHERE saved.property_id = p_property AND saved.chat_id = p_chat
                     AND saved.state = 'LINKED') THEN
        RETURN false;
    END IF;
    INSERT INTO app.reports_group_topics (property_id, chat_id, topic, thread_id)
    VALUES (p_property, p_chat, p_topic, p_thread);
    INSERT INTO app.reports_group_events (property_id, chat_id, event, detail)
    VALUES (p_property, p_chat, 'TOPIC_MADE', p_topic);
    RETURN true;
END $$;
COMMENT ON FUNCTION app.reports_group_topic_made(uuid, bigint, text, bigint) IS
    'All reports in one place (DL-293): the bot saves the topic it made for a kind of report in the linked group';

-- The bot job: the reports to post now, oldest first, in the group's language (or the other one
-- when only that exists), each with its topic.
CREATE FUNCTION app.reports_group_due(p_property uuid, p_urgent_only boolean, p_limit integer)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT coalesce(jsonb_agg(jsonb_build_object(
            'id', due.id, 'topic', due.topic, 'kind', due.kind, 'made_at', due.made_at,
            'chat_id', due.chat_id, 'thread_id', due.thread_id, 'body', due.body)
        ORDER BY due.made_at, due.id), '[]'::jsonb)
    FROM (
        SELECT item.id, item.topic, item.kind, item.made_at, saved.chat_id,
            (SELECT made.thread_id FROM app.reports_group_topics AS made
             WHERE made.property_id = saved.property_id AND made.chat_id = saved.chat_id
               AND made.topic = item.topic
             ORDER BY made.made_at DESC, made.id DESC LIMIT 1) AS thread_id,
            CASE WHEN saved.language = 'km' THEN coalesce(item.body_km, item.body_en)
                 ELSE coalesce(item.body_en, item.body_km) END AS body
        FROM app.reports_group_settings AS saved
        JOIN app.report_feed_items AS item ON item.property_id = saved.property_id
        WHERE saved.property_id = p_property AND saved.state = 'LINKED' AND saved.enabled
          AND coalesce((app.ai_manager_settings(saved.property_id) ->> 'enabled')::boolean,
              false)
          AND item.made_at >= saved.posting_since
          AND item.made_at >= statement_timestamp() - interval '24 hours'
          -- The group gets the Owner's copy; the Manager's own copy stays private.
          AND item.reader IS DISTINCT FROM 'MANAGER'
          AND (NOT coalesce(p_urgent_only, false) OR item.topic = 'URGENT')
          AND NOT EXISTS (SELECT 1 FROM app.reports_group_posts AS post
                          WHERE post.chat_id = saved.chat_id AND post.item_id = item.id
                            AND post.outcome = 'SENT')
          AND (SELECT count(*) FROM app.reports_group_posts AS post
               WHERE post.chat_id = saved.chat_id AND post.item_id = item.id
                 AND post.outcome = 'FAILED') < 5
        ORDER BY item.made_at, item.id
        LIMIT greatest(1, least(coalesce(p_limit, 20), 50))
    ) AS due
$$;
COMMENT ON FUNCTION app.reports_group_due(uuid, boolean, integer) IS
    'All reports in one place (DL-293): the reports to post in the Reports group, oldest first: made since the link (or Turn on) and within 24 hours, not posted yet, fewer than 5 failed tries, never the Manager''s own copy; Urgent only in the quiet hours';

-- The bot job: one try to post a report.
CREATE FUNCTION app.reports_group_posted(p_property uuid, p_item uuid, p_chat bigint,
    p_thread bigint, p_outcome text, p_telegram_message_id bigint, p_error_code text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM app.report_feed_items AS item
                   WHERE item.id = p_item AND item.property_id = p_property) THEN
        RAISE EXCEPTION 'The report was not found' USING ERRCODE = '22023', HINT = 'NOT_FOUND';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(p_item::text || ':' || p_chat::text, 480));
    IF EXISTS (SELECT 1 FROM app.reports_group_posts AS post
               WHERE post.item_id = p_item AND post.chat_id = p_chat
                 AND post.outcome = 'SENT') THEN
        RETURN 'ALREADY_SENT';
    END IF;
    BEGIN
        INSERT INTO app.reports_group_posts (item_id, chat_id, thread_id, outcome,
            telegram_message_id, error_code)
        VALUES (p_item, p_chat, p_thread, p_outcome, p_telegram_message_id, p_error_code);
    EXCEPTION WHEN check_violation OR not_null_violation THEN
        RAISE EXCEPTION 'The post is not valid' USING ERRCODE = '22023', HINT = 'NOT_VALID';
    END;
    RETURN p_outcome;
END $$;
COMMENT ON FUNCTION app.reports_group_posted(uuid, uuid, bigint, bigint, text, bigint, text) IS
    'All reports in one place (DL-293): saves one try to post a report in the Reports group; a report already posted is never posted again';

-- The bot job: Telegram refused the group (the bot removed, the group deleted, Topics off).
CREATE FUNCTION app.reports_group_broken(p_property uuid, p_chat bigint, p_reason text)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    IF p_reason IS NULL OR p_reason !~ '^[a-z][a-z0-9_]{1,40}$' THEN
        RAISE EXCEPTION 'The reason is not valid' USING ERRCODE = '22023', HINT = 'NOT_VALID';
    END IF;
    UPDATE app.reports_group_settings AS saved
    SET state = 'BROKEN', broken_reason = p_reason, broken_at = statement_timestamp(),
        version = saved.version + 1, updated_by = NULL, updated_at = statement_timestamp()
    WHERE saved.property_id = p_property AND saved.chat_id = p_chat AND saved.state = 'LINKED';
    IF NOT FOUND THEN
        RETURN false;
    END IF;
    INSERT INTO app.reports_group_events (property_id, chat_id, event, detail)
    VALUES (p_property, p_chat, 'BROKEN', p_reason);
    RETURN true;
END $$;
COMMENT ON FUNCTION app.reports_group_broken(uuid, bigint, text) IS
    'All reports in one place (DL-293): the bot job marks the linked group broken (true when it was linked); the reports then go to private chats again';

-- The bot job: someone joined or left the linked group.
CREATE FUNCTION app.reports_group_member(p_property uuid, p_chat bigint, p_event text,
    p_telegram_user_id bigint, p_name text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_ai jsonb := app.ai_manager_settings(p_property);
    v_role text;
BEGIN
    IF p_event IS NULL OR p_event NOT IN ('JOINED', 'LEFT') OR p_telegram_user_id IS NULL
        OR p_telegram_user_id <= 0 THEN
        RAISE EXCEPTION 'The member event is not valid' USING ERRCODE = '22023',
            HINT = 'NOT_VALID';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM app.reports_group_settings AS saved
                   WHERE saved.property_id = p_property AND saved.chat_id = p_chat
                     AND saved.state = 'LINKED') THEN
        RETURN jsonb_build_object('saved', false);
    END IF;
    v_role := CASE
        WHEN (v_ai ->> 'owner_telegram_user_id')::bigint = p_telegram_user_id THEN 'OWNER'
        WHEN (v_ai ->> 'manager_telegram_user_id')::bigint = p_telegram_user_id THEN 'MANAGER'
        ELSE 'OTHER' END;
    INSERT INTO app.reports_group_events (property_id, chat_id, event, telegram_user_id, name)
    VALUES (p_property, p_chat, p_event, p_telegram_user_id,
        left(nullif(btrim(coalesce(p_name, '')), ''), 200));
    RETURN jsonb_build_object('saved', true, 'role', v_role);
END $$;
COMMENT ON FUNCTION app.reports_group_member(uuid, bigint, text, bigint, text) IS
    'All reports in one place (DL-293): saves a join or a leave in the linked group and says whether the person is the Owner, the Manager or someone else';

-- The bot job: the hourly member check (and the check after a join or a leave).
CREATE FUNCTION app.reports_group_members_checked(p_property uuid, p_chat bigint,
    p_owner_in boolean, p_manager_in boolean, p_others integer)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_ai jsonb := app.ai_manager_settings(p_property);
    v_owner bigint := (v_ai ->> 'owner_telegram_user_id')::bigint;
    v_manager bigint := (v_ai ->> 'manager_telegram_user_id')::bigint;
BEGIN
    IF p_owner_in IS NULL OR p_manager_in IS NULL OR p_others IS NULL OR p_others < 0 THEN
        RAISE EXCEPTION 'The member check is not valid' USING ERRCODE = '22023',
            HINT = 'NOT_VALID';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM app.reports_group_settings AS saved
                   WHERE saved.property_id = p_property AND saved.chat_id = p_chat
                     AND saved.state = 'LINKED') THEN
        RETURN false;
    END IF;
    INSERT INTO app.reports_group_member_checks (property_id, chat_id, owner_telegram_user_id,
        owner_in, manager_telegram_user_id, manager_in, others)
    VALUES (p_property, p_chat, v_owner, p_owner_in AND v_owner IS NOT NULL, v_manager,
        p_manager_in AND v_manager IS NOT NULL, least(p_others, 200000));
    RETURN true;
END $$;
COMMENT ON FUNCTION app.reports_group_members_checked(uuid, bigint, boolean, boolean, integer) IS
    'All reports in one place (DL-293): saves a member check of the linked group: the Owner in it, the Manager in it, how many other people';

-- Internal: the Settings card (no right check; the callers check it).
CREATE FUNCTION app.reports_group_card_of(p_property uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_ai jsonb := app.ai_manager_settings(p_property);
    v_saved app.reports_group_settings%ROWTYPE;
    v_zone text;
    v_check jsonb;
    v_joined jsonb;
    v_last jsonb;
    v_topics jsonb;
BEGIN
    SELECT property.timezone_name INTO v_zone FROM app.properties AS property
    WHERE property.id = p_property;
    SELECT * INTO v_saved FROM app.reports_group_settings AS saved
    WHERE saved.property_id = p_property;
    IF NOT FOUND OR v_saved.state = 'FORGOTTEN' THEN
        RETURN jsonb_build_object('state', 'NOT_LINKED',
            'ai_manager_on', coalesce((v_ai ->> 'enabled')::boolean, false),
            'manager_set', v_ai ->> 'manager_telegram_user_id' IS NOT NULL,
            'manager_name', v_ai ->> 'manager_name',
            'version', coalesce(v_saved.version, 0));
    END IF;
    SELECT jsonb_build_object('checked_at', checks.checked_at,
            'owner_in', checks.owner_in, 'manager_in', checks.manager_in,
            'others', checks.others)
    INTO v_check
    FROM app.reports_group_member_checks AS checks
    WHERE checks.property_id = p_property AND checks.chat_id = v_saved.chat_id
      AND checks.checked_at >= v_saved.linked_at
    ORDER BY checks.checked_at DESC, checks.id DESC LIMIT 1;
    -- Someone else who joined since the link and has not left (newest 5).
    SELECT coalesce(jsonb_agg(jsonb_build_object('name', coalesce(newest.name,
                'Telegram ' || newest.telegram_user_id), 'at', newest.occurred_at)
            ORDER BY newest.occurred_at DESC), '[]'::jsonb)
    INTO v_joined
    FROM (
        SELECT person.* FROM (
            SELECT DISTINCT ON (happened.telegram_user_id) happened.*
            FROM app.reports_group_events AS happened
            WHERE happened.property_id = p_property AND happened.chat_id = v_saved.chat_id
              AND happened.event IN ('JOINED', 'LEFT')
              AND happened.occurred_at >= v_saved.linked_at
            ORDER BY happened.telegram_user_id, happened.occurred_at DESC, happened.id DESC
        ) AS person
        WHERE person.event = 'JOINED'
          AND person.telegram_user_id IS DISTINCT FROM
              (v_ai ->> 'owner_telegram_user_id')::bigint
          AND person.telegram_user_id IS DISTINCT FROM
              (v_ai ->> 'manager_telegram_user_id')::bigint
        ORDER BY person.occurred_at DESC LIMIT 5
    ) AS newest;
    SELECT jsonb_build_object('at', post.attempted_at, 'topic', item.topic)
    INTO v_last
    FROM app.reports_group_posts AS post
    JOIN app.report_feed_items AS item ON item.id = post.item_id
    WHERE post.chat_id = v_saved.chat_id AND post.outcome = 'SENT'
      AND item.property_id = p_property
    ORDER BY post.attempted_at DESC, post.id DESC LIMIT 1;
    SELECT coalesce(jsonb_agg(DISTINCT made.topic), '[]'::jsonb) INTO v_topics
    FROM app.reports_group_topics AS made
    WHERE made.property_id = p_property AND made.chat_id = v_saved.chat_id;
    RETURN jsonb_build_object(
        'state', v_saved.state,
        'enabled', v_saved.enabled,
        'title', v_saved.title,
        'language', v_saved.language,
        'linked_at', v_saved.linked_at,
        'linked_by_owner', v_saved.linked_by_telegram_user_id
            = (v_ai ->> 'owner_telegram_user_id')::bigint,
        'broken_reason', v_saved.broken_reason,
        'broken_at', v_saved.broken_at,
        'ai_manager_on', coalesce((v_ai ->> 'enabled')::boolean, false),
        'manager_set', v_ai ->> 'manager_telegram_user_id' IS NOT NULL,
        'manager_name', v_ai ->> 'manager_name',
        'check', v_check,
        'joined', v_joined,
        'last_post', v_last,
        'topics', v_topics,
        'time_zone', v_zone,
        'version', v_saved.version);
END $$;

-- The Owner: the Reports group card on Settings, AI staff (read-only).
CREATE FUNCTION app.reports_group_card(p_actor uuid, p_property uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
    PERFORM app.require_product_right(p_actor, 'ai_manager.manage', p_property);
    RETURN app.reports_group_card_of(p_property);
END $$;
COMMENT ON FUNCTION app.reports_group_card(uuid, uuid) IS
    'All reports in one place (DL-293): the Reports group card for the Owner: linked or not, the group, who is in it, someone else who joined, the last post, the language, on or off; read-only';

-- The Owner: turn the group off or on and pick its language.
CREATE FUNCTION app.set_reports_group(p_actor uuid, p_property uuid, p_enabled boolean,
    p_language text, p_version integer)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_today date := app.require_product_right(p_actor, 'ai_manager.manage', p_property);
    v_saved app.reports_group_settings%ROWTYPE;
BEGIN
    IF p_enabled IS NULL OR p_language IS NULL OR p_language NOT IN ('en', 'km')
        OR p_version IS NULL THEN
        RAISE EXCEPTION 'The Reports group settings are not valid' USING ERRCODE = '22023',
            HINT = 'NOT_VALID';
    END IF;
    SELECT * INTO v_saved FROM app.reports_group_settings AS saved
    WHERE saved.property_id = p_property FOR UPDATE;
    IF coalesce(v_saved.version, 0) <> p_version THEN
        RAISE EXCEPTION 'The Reports group was changed by someone else' USING ERRCODE = '40001',
            HINT = 'VERSION_CHANGED';
    END IF;
    IF NOT FOUND OR v_saved.state <> 'LINKED' THEN
        RAISE EXCEPTION 'No Reports group is linked' USING ERRCODE = '22023',
            HINT = 'NOT_LINKED';
    END IF;
    IF v_saved.enabled = p_enabled AND v_saved.language = p_language THEN
        RETURN app.reports_group_card_of(p_property);
    END IF;
    UPDATE app.reports_group_settings AS saved
    SET enabled = p_enabled, language = p_language,
        posting_since = CASE WHEN p_enabled AND NOT v_saved.enabled
            THEN statement_timestamp() ELSE saved.posting_since END,
        version = saved.version + 1, updated_by = p_actor, updated_at = statement_timestamp()
    WHERE saved.property_id = p_property;
    IF v_saved.enabled <> p_enabled THEN
        INSERT INTO app.reports_group_events (property_id, chat_id, event, actor_id)
        VALUES (p_property, v_saved.chat_id,
            CASE WHEN p_enabled THEN 'TURNED_ON' ELSE 'TURNED_OFF' END, p_actor);
    END IF;
    IF v_saved.language <> p_language THEN
        INSERT INTO app.reports_group_events (property_id, chat_id, event, detail, actor_id)
        VALUES (p_property, v_saved.chat_id, 'LANGUAGE', p_language, p_actor);
    END IF;
    PERFORM app.product_audit(p_property, p_actor, v_today, 'reports_group.updated',
        'reports_group_settings', p_property,
        CASE WHEN v_saved.enabled <> p_enabled
            THEN CASE WHEN p_enabled THEN 'Reports group turned on'
                      ELSE 'Reports group turned off' END
            ELSE 'Reports group language changed' END,
        'ai_manager.manage',
        jsonb_build_object('enabled', v_saved.enabled, 'language', v_saved.language,
            'version', v_saved.version),
        jsonb_build_object('enabled', p_enabled, 'language', p_language,
            'version', v_saved.version + 1),
        NULL);
    RETURN app.reports_group_card_of(p_property);
END $$;
COMMENT ON FUNCTION app.set_reports_group(uuid, uuid, boolean, text, integer) IS
    'All reports in one place (DL-293): the Owner turns the Reports group off or on (on: posts start again from now) and picks its language; versioned, audited';

-- The Owner: forget the group (the bot posts nothing there; a new /link links a group again).
CREATE FUNCTION app.forget_reports_group(p_actor uuid, p_property uuid, p_version integer)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_today date := app.require_product_right(p_actor, 'ai_manager.manage', p_property);
    v_saved app.reports_group_settings%ROWTYPE;
BEGIN
    IF p_version IS NULL THEN
        RAISE EXCEPTION 'The version is missing' USING ERRCODE = '22023', HINT = 'NOT_VALID';
    END IF;
    SELECT * INTO v_saved FROM app.reports_group_settings AS saved
    WHERE saved.property_id = p_property FOR UPDATE;
    IF coalesce(v_saved.version, 0) <> p_version THEN
        RAISE EXCEPTION 'The Reports group was changed by someone else' USING ERRCODE = '40001',
            HINT = 'VERSION_CHANGED';
    END IF;
    IF NOT FOUND OR v_saved.state = 'FORGOTTEN' THEN
        RAISE EXCEPTION 'No Reports group is linked' USING ERRCODE = '22023',
            HINT = 'NOT_LINKED';
    END IF;
    UPDATE app.reports_group_settings AS saved
    SET state = 'FORGOTTEN', broken_reason = NULL, broken_at = NULL,
        version = saved.version + 1, updated_by = p_actor, updated_at = statement_timestamp()
    WHERE saved.property_id = p_property;
    INSERT INTO app.reports_group_events (property_id, chat_id, event, actor_id)
    VALUES (p_property, v_saved.chat_id, 'FORGOTTEN', p_actor);
    PERFORM app.product_audit(p_property, p_actor, v_today, 'reports_group.forgotten',
        'reports_group_settings', p_property, 'Reports group forgotten', 'ai_manager.manage',
        jsonb_build_object('state', v_saved.state, 'title', v_saved.title,
            'version', v_saved.version),
        jsonb_build_object('state', 'FORGOTTEN', 'version', v_saved.version + 1), NULL);
    RETURN app.reports_group_card_of(p_property);
END $$;
COMMENT ON FUNCTION app.forget_reports_group(uuid, uuid, integer) IS
    'All reports in one place (DL-293): the Owner forgets the Reports group: nothing is posted there any more and the reports go to private chats; a new /link links a group again; versioned, audited';
"""


def upgrade() -> None:
    op.execute(SCHEMA)
    op.execute(text(FUNCTIONS))
    for table in LOGS:
        op.execute(
            f"CREATE TRIGGER {table}_append_only BEFORE UPDATE OR DELETE ON app.{table} "
            "FOR EACH ROW EXECUTE FUNCTION app.reject_ai_office_change()"
        )
        op.execute(
            f"CREATE TRIGGER {table}_reject_truncate BEFORE TRUNCATE ON app.{table} "
            "FOR EACH STATEMENT EXECUTE FUNCTION app.reject_ai_office_change()"
        )
    for table in ("reports_group_settings", *LOGS):
        op.execute(f"REVOKE ALL ON TABLE app.{table} FROM PUBLIC, prm_runtime, prm_bootstrap")
        op.execute(f"GRANT SELECT ON TABLE app.{table} TO prm_runtime")
    for signature in INTERNAL_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
    for signature in (*JOB_FUNCTIONS, *OWNER_FUNCTIONS):
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {signature} TO prm_runtime")


def downgrade() -> None:
    raise RuntimeError("All reports in one place migration 20270930_480 is forward-only")
