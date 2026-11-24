# ruff: noqa: E501
"""Front desk AI step 2: the read-only questions the AI may ask (DL-278).

Owner (Front desk AI thread, phases 1 to 5 agreed 24 Nov 2026): the Front desk AI answers NEW
customers in the Customer bot from facts only. It may read the approved Customer bot FAQ, facts
from Settings, which Unit TYPES are free for a month or for dates, and the short-stay price for a
type and dates. It never sees a Unit number, a tenant, a customer, a phone number or any money
record. (The photo set for a Unit type comes in step 5.)

Each function takes the Property and the app account the bot jobs run as (it must hold
`telegram.operate`). Money is in integer USD cents; the app turns it into "$1,234.50" text.

1. `app.front_desk_ai_person(property, user, actor)`: NEW or TENANT (a linked tenant is told to
   use the Tenant bot), with the chosen Customer bot language, today, the time now and whether
   the office is open (the shared office days of migration 461).
2. `app.front_desk_ai_facts(property, actor)`: the building's name and address, office days and
   hours, short-stay check-in and check-out times and longest stay, the Unit types for rent (size,
   bedrooms, bathrooms and what is in every Unit of the type) and the approved Customer bot FAQ.
3. `app.front_desk_ai_free_types(property, from, to, actor)`: for each Unit type, only "free" or
   "not free". With no `to` it answers a Lease move-in month: a Unit is free when nothing holds it
   after some day of that month (no Lease, Lease draft, active Reservation or short-stay booking
   later). With `to` it answers short-stay dates, with the same blockers staff see.
4. `app.front_desk_ai_short_stay_price(property, type, check_in, check_out, actor)`: the total
   from the same price rules staff use (Settings > Short stays), for the free Unit of that type
   with the lowest monthly Rent. Only the total, the nights and the whole-month price come back.

Technical shape by Claude under the owner's 2026-10-23 22:30 rule. Additive, forward-only.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "20270906_462"
down_revision: str | None = "20270905_461"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

APP_FUNCTIONS = (
    "app.front_desk_ai_person(uuid,bigint,uuid)",
    "app.front_desk_ai_facts(uuid,uuid)",
    "app.front_desk_ai_free_types(uuid,date,date,uuid)",
    "app.front_desk_ai_short_stay_price(uuid,text,date,date,uuid)",
)

SQL = r"""
-- The Units the Front desk AI may talk about: homes for rent in this Property.
CREATE FUNCTION app.front_desk_ai_units(p_property uuid) RETURNS SETOF app.units
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT unit.* FROM app.units AS unit
    WHERE unit.property_id = p_property AND unit.unit_kind = 'HOME' AND unit.for_rent
$$;
REVOKE ALL ON FUNCTION app.front_desk_ai_units(uuid) FROM PUBLIC;

-- The names of one Unit type (from Settings > Units when listed, else its code).
CREATE FUNCTION app.front_desk_ai_type(p_property uuid, p_code text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT jsonb_build_object('code', p_code,
        'name_en', COALESCE((SELECT item.name_en FROM app.unit_setup_items AS item
            WHERE item.property_id = p_property AND item.list_kind = 'UNIT_TYPE'
              AND item.code = p_code AND item.removed_at IS NULL), p_code),
        'name_km', (SELECT item.name_km FROM app.unit_setup_items AS item
            WHERE item.property_id = p_property AND item.list_kind = 'UNIT_TYPE'
              AND item.code = p_code AND item.removed_at IS NULL))
$$;
REVOKE ALL ON FUNCTION app.front_desk_ai_type(uuid, text) FROM PUBLIC;

-- The first day a Unit is free of every Lease, Lease draft and short-stay booking for good
-- (NULL: never, while a draft, month-to-month Lease, Reservation or repair holds it).
CREATE FUNCTION app.front_desk_ai_free_from(p_unit app.units, p_today date) RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
    SELECT CASE
        WHEN p_unit.status IN ('UNDER_MAINTENANCE', 'OUT_OF_SERVICE') THEN NULL
        WHEN EXISTS (SELECT 1 FROM app.reservations AS reservation
                     WHERE reservation.unit_id = p_unit.id AND reservation.status = 'ACTIVE') THEN NULL
        ELSE NULLIF(GREATEST(p_today,
            (SELECT max(CASE
                    WHEN lease.status = 'DRAFTED' THEN COALESCE(lease.end_date + 1, 'infinity'::date)
                    WHEN lease.status = 'TERMINATED' THEN lease.actual_termination_date + 1
                    WHEN lease.month_to_month THEN 'infinity'::date
                    ELSE lease.end_date + 1 END)
             FROM app.leases AS lease
             WHERE lease.unit_id = p_unit.id AND lease.status IN ('DRAFTED', 'SIGNED', 'TERMINATED')),
            (SELECT max(booking.check_out_on) FROM app.short_stay_bookings AS booking
             WHERE booking.unit_id = p_unit.id AND booking.status IN ('BOOKED', 'CHECKED_IN'))),
            'infinity'::date)
    END
$$;
REVOKE ALL ON FUNCTION app.front_desk_ai_free_from(app.units, date) FROM PUBLIC;

-- Short-stay dates the AI may ask about: from today, at most a year ahead, at most the longest stay.
CREATE FUNCTION app.front_desk_ai_stay_check(p_property uuid, p_check_in date, p_check_out date)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_today date := app.gl_today(p_property);
    v_most bigint := app.business_rule_value('SS_MAX_NIGHTS', v_today);
BEGIN
    IF p_check_in IS NULL OR p_check_out IS NULL OR p_check_out <= p_check_in THEN
        RETURN jsonb_build_object('result', 'BAD_DATES', 'reason', 'Check-out must be after check-in.');
    ELSIF p_check_in < v_today THEN
        RETURN jsonb_build_object('result', 'BAD_DATES', 'reason', 'Check-in is in the past.', 'today', v_today);
    ELSIF p_check_in > v_today + 365 THEN
        RETURN jsonb_build_object('result', 'BAD_DATES', 'reason', 'Check-in is more than a year away.');
    ELSIF v_most IS NOT NULL AND p_check_out - p_check_in > v_most THEN
        RETURN jsonb_build_object('result', 'TOO_LONG', 'max_nights', v_most);
    END IF;
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION app.front_desk_ai_stay_check(uuid, date, date) FROM PUBLIC;

CREATE FUNCTION app.front_desk_ai_person(p_property uuid, p_user bigint, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_timezone text;
    v_language text;
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    SELECT property.timezone_name INTO v_timezone FROM app.properties AS property
    WHERE property.id = p_property;
    SELECT choice.language INTO v_language FROM app.telegram_language_choices AS choice
    WHERE choice.bot_code = 'CUSTOMER' AND choice.telegram_user_id = p_user
    ORDER BY choice.chosen_at DESC LIMIT 1;
    RETURN jsonb_build_object(
        'result', CASE WHEN (app.tenant_active_link(p_property, p_user)).id IS NULL
                       THEN 'NEW' ELSE 'TENANT' END,
        'language', COALESCE(v_language, 'km'),
        'today', app.gl_today(p_property),
        'weekday', to_char(timezone(v_timezone, statement_timestamp()), 'FMDay'),
        'time', to_char(timezone(v_timezone, statement_timestamp()), 'HH24:MI'),
        'office', app.office_open_at(p_property, statement_timestamp()));
END $$;
COMMENT ON FUNCTION app.front_desk_ai_person(uuid, bigint, uuid) IS
    'Front desk AI (DL-278): who wrote: NEW or TENANT, language, today, time now, office open';

CREATE FUNCTION app.front_desk_ai_facts(p_property uuid, p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_today date;
    v_days jsonb;
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    v_today := app.gl_today(p_property);
    v_days := app.office_days(p_property);
    RETURN jsonb_build_object(
        'building', (SELECT jsonb_build_object('name', property.name,
                'business_name', property.business_name, 'address', property.address_text,
                'description', property.description)
            FROM app.properties AS property WHERE property.id = p_property),
        'office', jsonb_build_object(
            'open_weekdays', v_days -> 'open_weekdays',
            'weekday_numbers', '1 = Monday ... 7 = Sunday',
            'morning', (v_days ->> 'morning_opens') || '-' || (v_days ->> 'morning_closes'),
            'afternoon', (v_days ->> 'afternoon_opens') || '-' || (v_days ->> 'afternoon_closes')),
        'short_stay', jsonb_build_object(
            'check_in_time', to_char(make_interval(mins =>
                COALESCE(app.business_rule_value('SS_CHECK_IN_TIME', v_today), 840)::integer), 'HH24:MI'),
            'check_out_time', to_char(make_interval(mins =>
                COALESCE(app.business_rule_value('SS_CHECK_OUT_TIME', v_today), 720)::integer), 'HH24:MI'),
            'max_nights', app.business_rule_value('SS_MAX_NIGHTS', v_today)),
        'unit_types', (
            SELECT COALESCE(jsonb_agg(app.front_desk_ai_type(p_property, kind.unit_type)
                    || jsonb_build_object(
                        'size_square_metres_from', kind.size_from,
                        'size_square_metres_to', kind.size_to,
                        'bedrooms', kind.bedrooms, 'bathrooms', kind.bathrooms,
                        'in_every_unit', (
                            SELECT COALESCE(jsonb_agg(item.name_en ORDER BY item.sort_order, item.name_en),
                                '[]'::jsonb)
                            FROM app.unit_setup_items AS item
                            WHERE item.property_id = p_property AND item.removed_at IS NULL
                              AND item.list_kind IN ('ROOM_FEATURE', 'UNIT_FEATURE')
                              AND NOT EXISTS (
                                  SELECT 1 FROM app.front_desk_ai_units(p_property) AS unit
                                  WHERE unit.unit_type = kind.unit_type
                                    AND NOT EXISTS (SELECT 1 FROM app.unit_room_features AS feature
                                        WHERE feature.unit_id = unit.id AND feature.item_id = item.id)
                                    AND NOT EXISTS (SELECT 1 FROM app.unit_features AS feature
                                        WHERE feature.unit_id = unit.id AND feature.item_id = item.id))))
                    ORDER BY kind.unit_type), '[]'::jsonb)
            FROM (SELECT unit.unit_type,
                    min(unit.size_square_metres) AS size_from, max(unit.size_square_metres) AS size_to,
                    max(unit.bedrooms) AS bedrooms, max(unit.bathrooms) AS bathrooms
                  FROM app.front_desk_ai_units(p_property) AS unit
                  GROUP BY unit.unit_type) AS kind),
        'faq', app.telegram_faq_for_bot(p_property, 'CUSTOMER', p_actor));
END $$;
COMMENT ON FUNCTION app.front_desk_ai_facts(uuid, uuid) IS
    'Front desk AI (DL-278): building, office hours, short-stay times, Unit types (no Unit numbers) and the Customer bot FAQ';

CREATE FUNCTION app.front_desk_ai_free_types(p_property uuid, p_from date, p_to date, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_today date;
    v_month date;
    v_month_end date;
    v_refused jsonb;
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    v_today := app.gl_today(p_property);
    IF p_to IS NULL THEN
        v_month := date_trunc('month', COALESCE(p_from, v_today))::date;
        IF v_month < date_trunc('month', v_today)::date OR v_month > v_today + 730 THEN
            RETURN jsonb_build_object('result', 'BAD_DATES',
                'reason', 'Ask about this month or up to 2 years ahead.', 'today', v_today);
        END IF;
        v_month_end := (v_month + interval '1 month')::date - 1;
        RETURN jsonb_build_object('result', 'OK', 'kind', 'MONTH',
            'month', to_char(v_month, 'YYYY-MM'),
            'types', (SELECT COALESCE(jsonb_agg(app.front_desk_ai_type(p_property, kind.unit_type)
                        || jsonb_build_object('free', kind.free) ORDER BY kind.unit_type), '[]'::jsonb)
                FROM (SELECT unit.unit_type,
                        COALESCE(bool_or(app.front_desk_ai_free_from(unit, v_today) <= v_month_end), false) AS free
                      FROM app.front_desk_ai_units(p_property) AS unit
                      GROUP BY unit.unit_type) AS kind));
    END IF;
    v_refused := app.front_desk_ai_stay_check(p_property, p_from, p_to);
    IF v_refused IS NOT NULL THEN
        RETURN v_refused;
    END IF;
    RETURN jsonb_build_object('result', 'OK', 'kind', 'DATES',
        'check_in_on', p_from, 'check_out_on', p_to, 'nights', p_to - p_from,
        'types', (SELECT COALESCE(jsonb_agg(app.front_desk_ai_type(p_property, kind.unit_type)
                    || jsonb_build_object('free', kind.free) ORDER BY kind.unit_type), '[]'::jsonb)
            FROM (SELECT unit.unit_type,
                    bool_or(unit.default_monthly_rent_usd_cents IS NOT NULL
                        AND app.short_stay_blockers(unit.id, p_from, p_to, v_today) = '[]'::jsonb) AS free
                  FROM app.front_desk_ai_units(p_property) AS unit
                  GROUP BY unit.unit_type) AS kind));
END $$;
COMMENT ON FUNCTION app.front_desk_ai_free_types(uuid, date, date, uuid) IS
    'Front desk AI (DL-278): each Unit type free or not free for a Lease month (no to) or short-stay dates; never a Unit number';

CREATE FUNCTION app.front_desk_ai_short_stay_price(p_property uuid, p_unit_type text,
    p_check_in date, p_check_out date, p_actor uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
    v_today date;
    v_refused jsonb;
    v_rent bigint;
    v_price jsonb;
    v_month bigint;
BEGIN
    PERFORM app.require_telegram_right(p_actor, 'telegram.operate', p_property);
    v_today := app.gl_today(p_property);
    IF NOT EXISTS (SELECT 1 FROM app.front_desk_ai_units(p_property) AS unit
                   WHERE unit.unit_type = p_unit_type) THEN
        RETURN jsonb_build_object('result', 'NO_SUCH_TYPE');
    END IF;
    v_refused := app.front_desk_ai_stay_check(p_property, p_check_in, p_check_out);
    IF v_refused IS NOT NULL THEN
        RETURN v_refused;
    END IF;
    SELECT unit.default_monthly_rent_usd_cents INTO v_rent
    FROM app.front_desk_ai_units(p_property) AS unit
    WHERE unit.unit_type = p_unit_type AND unit.default_monthly_rent_usd_cents IS NOT NULL
      AND app.short_stay_blockers(unit.id, p_check_in, p_check_out, v_today) = '[]'::jsonb
    ORDER BY unit.default_monthly_rent_usd_cents, unit.unit_number
    LIMIT 1;
    IF v_rent IS NULL THEN
        RETURN app.front_desk_ai_type(p_property, p_unit_type) || jsonb_build_object('result', 'NOT_FREE');
    END IF;
    v_price := app.short_stay_price(v_rent, p_check_out - p_check_in, p_check_in);
    v_month := app.short_stay_month_only(p_unit_type, p_check_in);
    RETURN app.front_desk_ai_type(p_property, p_unit_type) || jsonb_build_object(
        'result', 'OK', 'check_in_on', p_check_in, 'check_out_on', p_check_out,
        'nights', p_check_out - p_check_in,
        'total_usd_cents', (v_price ->> 'total_usd_cents')::bigint,
        'whole_month_usd_cents', v_month,
        'whole_month_is_cheaper', v_month IS NOT NULL AND (v_price ->> 'total_usd_cents')::bigint > v_month);
END $$;
COMMENT ON FUNCTION app.front_desk_ai_short_stay_price(uuid, text, date, date, uuid) IS
    'Front desk AI (DL-278): the short-stay total for a Unit type and dates from the staff price rules; never a Unit number';
"""


def upgrade() -> None:
    op.execute(SQL)
    for signature in APP_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
        op.execute(f"GRANT EXECUTE ON FUNCTION {signature} TO prm_runtime")


def downgrade() -> None:
    raise RuntimeError("Front desk AI migration 20270906_462 is forward-only")
