# ruff: noqa: E501
"""HR design (DL-356, DL-357, owner 04/12/2026): six new employee items and no night shift under 18.

The owner approved six changes to the employee record on 04/12/2026 (14:40, "Yes, all 6 changes"):

1. ``app.employees.sex`` (``MALE`` or ``FEMALE``): the Labour Ministry's overtime and holiday
   reports count women (Prakas 112/25), and maternity leave depends on it.
2. ``app.employees.nationality``: a 2-letter country code (``KH`` is Cambodian). A foreigner
   needs a work permit and counts in the quota.
3. ``app.employee_emergency_contacts`` (append-only): one person to call, with the relation and
   the phone. A change is a new row; the newest counts.
4. ``app.employee_contracts`` (append-only): ``UDC`` (no end date) or ``FDC`` (an end date after
   the start), and an optional probation end at most 3 months after the start. A renewal is a
   new row; the newest by start date counts.
5. ``app.employment_events.leave_type`` on the ``LEFT`` row: why they left (resigned, contract
   ended, dismissed, serious misconduct, death, other). Every new end date needs one; the note
   becomes optional.
6. The ID end date on the ID photo that Add employee saves (``app.employee_documents.expires_on``
   already exists for later documents).

Add employee needs the sex, the nationality, the emergency contact and the contract type (the
owner's approved picture). Old staff keep empty values: the read answers ``missing`` (the screen
shows "Missing"), and nothing blocks their pay, attendance or the Staff bot. Everyone who can
open Employees (``hr.employees.read``) sees them; Owner and Manager (``hr.employees.manage``)
change them: Change details (sex, nationality, emergency contact), the new step ``CONTRACT`` and
Set end date (``LEAVE`` with ``leave_type``).

DL-357 (Labour Law Art. 175): nobody under 18 works the night shift. A check at the end of each
transaction refuses a ``NIGHT`` job or shift change (``app.employment_events``) or Weekly plan day
(``app.shift_plan_entries``) for someone under 18 on that day, by the newest date of birth on file.
Someone with no date of birth on file is not blocked. Rows saved before this migration are not
refused (all app data is sample data today); the migration lists any it finds in its log.

Technical choices by Claude under the owner's 2026-10-23 22:30 rule. Additive, forward-only.
"""

import logging
from collections.abc import Sequence

from alembic import op
from sqlalchemy import text

revision: str = "20271005_492"
down_revision: str | None = "20271010_490"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _patch(signature: str, replacements: tuple[tuple[str, str], ...]) -> None:
    definition = str(
        op.get_bind()
        .execute(
            text("SELECT pg_catalog.pg_get_functiondef(CAST(:signature AS regprocedure))"),
            {"signature": signature},
        )
        .scalar_one()
    )
    for before, after in replacements:
        if definition.count(before) != 1:
            raise RuntimeError(f"{signature} does not have the expected text")
        definition = definition.replace(before, after)
    op.execute(text(definition))


RELATIONS = (
    "'FATHER', 'MOTHER', 'HUSBAND', 'WIFE', 'BROTHER', 'SISTER', 'SON', 'DAUGHTER', "
    "'OTHER_RELATIVE', 'FRIEND', 'OTHER'"
)
LEAVE_TYPES = "'RESIGNED', 'CONTRACT_ENDED', 'DISMISSED', 'SERIOUS_MISCONDUCT', 'DEATH', 'OTHER'"

TABLES = f"""
    ALTER TABLE app.employees
        ADD COLUMN sex text CHECK (sex IN ('MALE', 'FEMALE')),
        ADD COLUMN nationality text CHECK (nationality ~ '^[A-Z]{{2}}$');
    COMMENT ON COLUMN app.employees.sex IS
        'DL-356: MALE or FEMALE; required on Add employee, empty for staff added before.';
    COMMENT ON COLUMN app.employees.nationality IS
        'DL-356: ISO 3166 2-letter country code (KH = Cambodian); required on Add employee.';

    CREATE TABLE app.employee_emergency_contacts (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        employee_id uuid NOT NULL REFERENCES app.employees (id) ON DELETE RESTRICT,
        contact_name text NOT NULL
            CHECK (contact_name = btrim(contact_name) AND length(contact_name) BETWEEN 1 AND 120),
        relation text NOT NULL CHECK (relation IN ({RELATIONS})),
        phone text NOT NULL CHECK (phone = btrim(phone) AND length(phone) BETWEEN 6 AND 30),
        created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
        created_by uuid NOT NULL REFERENCES app.actor_identities (actor_id) ON DELETE RESTRICT
    );
    CREATE INDEX employee_emergency_contacts_employee_idx
        ON app.employee_emergency_contacts (employee_id, created_at DESC);
    COMMENT ON TABLE app.employee_emergency_contacts IS
        'DL-356: the person to call for an employee; append-only, the newest row counts.';

    CREATE TABLE app.employee_contracts (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        employee_id uuid NOT NULL REFERENCES app.employees (id) ON DELETE RESTRICT,
        contract_type text NOT NULL CHECK (contract_type IN ('UDC', 'FDC')),
        starts_on date NOT NULL,
        ends_on date,
        probation_ends_on date,
        reason text NOT NULL CHECK (reason = btrim(reason) AND length(reason) BETWEEN 1 AND 500),
        created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
        created_by uuid NOT NULL REFERENCES app.actor_identities (actor_id) ON DELETE RESTRICT,
        CONSTRAINT employee_contracts_end CHECK (
            (contract_type = 'UDC' AND ends_on IS NULL)
            OR (contract_type = 'FDC' AND ends_on > starts_on)),
        CONSTRAINT employee_contracts_probation CHECK (probation_ends_on IS NULL OR (
            probation_ends_on > starts_on
            AND probation_ends_on <= starts_on + interval '3 months'
            AND (ends_on IS NULL OR probation_ends_on <= ends_on)))
    );
    CREATE INDEX employee_contracts_employee_idx
        ON app.employee_contracts (employee_id, starts_on DESC, created_at DESC);
    COMMENT ON TABLE app.employee_contracts IS
        'DL-356: UDC or FDC with the probation end; append-only, a renewal is a new row and the newest start counts.';

    ALTER TABLE app.employment_events
        ADD COLUMN leave_type text CHECK (leave_type IN ({LEAVE_TYPES})),
        ADD CONSTRAINT employment_events_leave_type_shape
            CHECK (leave_type IS NULL OR event_type = 'LEFT');
    COMMENT ON COLUMN app.employment_events.leave_type IS
        'DL-356: why they left, on the LEFT row; required for every end date set after 04/12/2026.';
"""

APPEND_ONLY = ("employee_emergency_contacts", "employee_contracts")

FUNCTIONS = f"""
    CREATE FUNCTION app.hr_emergency_contact_json(p_employee uuid) RETURNS jsonb
    LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
        SELECT jsonb_build_object('name', contact.contact_name, 'relation', contact.relation,
            'phone', contact.phone, 'at', contact.created_at)
        FROM app.employee_emergency_contacts AS contact
        WHERE contact.employee_id = p_employee
        ORDER BY contact.created_at DESC
        LIMIT 1
    $$;
    REVOKE ALL ON FUNCTION app.hr_emergency_contact_json(uuid) FROM PUBLIC;

    CREATE FUNCTION app.hr_contract_json(p_employee uuid) RETURNS jsonb
    LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
        SELECT jsonb_build_object('contract_id', contract.id,
            'contract_type', contract.contract_type, 'starts_on', contract.starts_on,
            'ends_on', contract.ends_on, 'probation_ends_on', contract.probation_ends_on,
            'at', contract.created_at)
        FROM app.employee_contracts AS contract
        WHERE contract.employee_id = p_employee
        ORDER BY contract.starts_on DESC, contract.created_at DESC
        LIMIT 1
    $$;
    REVOKE ALL ON FUNCTION app.hr_contract_json(uuid) FROM PUBLIC;

    -- Adds the emergency contact when it differs from the newest one; true when a row was added.
    CREATE FUNCTION app.hr_add_emergency_contact(p_employee uuid, p_body jsonb, p_actor uuid)
    RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
        DECLARE
            v_name text;
            v_relation text;
            v_phone text;
            v_old app.employee_emergency_contacts%ROWTYPE;
        BEGIN
            IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
                RAISE EXCEPTION 'Enter the emergency contact' USING ERRCODE = '22023';
            END IF;
            v_name := app.problem_text(p_body, 'name', 120,
                'The emergency contact name is at most 120 letters');
            v_relation := app.problem_text(p_body, 'relation', 20, 'Choose how they are related');
            v_phone := app.problem_text(p_body, 'phone', 30,
                'The emergency contact phone is 6 to 30 letters');
            IF v_name IS NULL THEN
                RAISE EXCEPTION 'Enter the emergency contact name' USING ERRCODE = '22023';
            END IF;
            IF v_relation IS NULL OR v_relation NOT IN ({RELATIONS}) THEN
                RAISE EXCEPTION 'Choose how they are related' USING ERRCODE = '22023';
            END IF;
            IF v_phone IS NULL THEN
                RAISE EXCEPTION 'Enter the emergency contact phone' USING ERRCODE = '22023';
            END IF;
            IF length(v_phone) < 6 THEN
                RAISE EXCEPTION 'The emergency contact phone is 6 to 30 letters'
                    USING ERRCODE = '22023';
            END IF;
            SELECT contact.* INTO v_old FROM app.employee_emergency_contacts AS contact
            WHERE contact.employee_id = p_employee
            ORDER BY contact.created_at DESC
            LIMIT 1;
            IF FOUND AND v_old.contact_name = v_name AND v_old.relation = v_relation
                    AND v_old.phone = v_phone THEN
                RETURN false;
            END IF;
            INSERT INTO app.employee_emergency_contacts (employee_id, contact_name, relation,
                phone, created_by)
            VALUES (p_employee, v_name, v_relation, v_phone, p_actor);
            RETURN true;
        END $$;
    REVOKE ALL ON FUNCTION app.hr_add_emergency_contact(uuid, jsonb, uuid) FROM PUBLIC;

    CREATE FUNCTION app.hr_add_contract(p_employee uuid, p_body jsonb, p_start date,
        p_reason text, p_actor uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
        DECLARE
            v_id uuid := gen_random_uuid();
            v_type text;
            v_end date;
            v_probation date;
        BEGIN
            IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
                RAISE EXCEPTION 'Choose the contract type' USING ERRCODE = '22023';
            END IF;
            v_type := app.problem_text(p_body, 'contract_type', 10, 'Choose the contract type');
            IF v_type IS NULL OR v_type NOT IN ('UDC', 'FDC') THEN
                RAISE EXCEPTION 'Choose the contract type' USING ERRCODE = '22023';
            END IF;
            IF p_start IS NULL THEN
                RAISE EXCEPTION 'Enter the date the contract starts' USING ERRCODE = '22023';
            END IF;
            v_end := app.hr_date(p_body, 'ends_on', 'The contract end date is not a date');
            v_probation := app.hr_date(p_body, 'probation_ends_on',
                'The probation end date is not a date');
            IF v_type = 'UDC' AND v_end IS NOT NULL THEN
                RAISE EXCEPTION 'Only a fixed-term contract (FDC) has an end date'
                    USING ERRCODE = '22023';
            END IF;
            IF v_type = 'FDC' AND v_end IS NULL THEN
                RAISE EXCEPTION 'Enter the contract end date' USING ERRCODE = '22023';
            END IF;
            IF v_end IS NOT NULL AND v_end <= p_start THEN
                RAISE EXCEPTION 'The contract ends after it starts' USING ERRCODE = '22023';
            END IF;
            IF v_probation IS NOT NULL AND (v_probation <= p_start
                    OR v_probation > p_start + interval '3 months') THEN
                RAISE EXCEPTION 'Probation ends within 3 months of the start'
                    USING ERRCODE = '22023';
            END IF;
            IF v_probation IS NOT NULL AND v_end IS NOT NULL AND v_probation > v_end THEN
                RAISE EXCEPTION 'Probation ends before the contract ends' USING ERRCODE = '22023';
            END IF;
            INSERT INTO app.employee_contracts (id, employee_id, contract_type, starts_on,
                ends_on, probation_ends_on, reason, created_by)
            VALUES (v_id, p_employee, v_type, p_start, v_end, v_probation, p_reason, p_actor);
            RETURN v_id;
        END $$;
    REVOKE ALL ON FUNCTION app.hr_add_contract(uuid, jsonb, date, text, uuid) FROM PUBLIC;

    -- DL-357 (Labour Law Art. 175): nobody under 18 works the night shift. It runs at the end of
    -- the transaction, so Add employee's date of birth (saved after the job) is on file.
    CREATE FUNCTION app.hr_refuse_young_night() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
        DECLARE
            v_day date;
            v_birth date;
        BEGIN
            IF NEW.shift_code IS DISTINCT FROM 'NIGHT' THEN
                RETURN NULL;
            END IF;
            IF TG_TABLE_NAME = 'shift_plan_entries' THEN
                v_day := NEW.work_date;
            ELSE
                v_day := NEW.effective_date;
            END IF;
            SELECT record.date_of_birth INTO v_birth
            FROM app.employee_identity_records AS record
            WHERE record.employee_id = NEW.employee_id
            ORDER BY record.created_at DESC
            LIMIT 1;
            IF v_birth IS NOT NULL AND v_day < v_birth + interval '18 years' THEN
                RAISE EXCEPTION 'Someone under 18 does not work the night shift'
                    USING ERRCODE = '22023';
            END IF;
            RETURN NULL;
        END $$;
    REVOKE ALL ON FUNCTION app.hr_refuse_young_night() FROM PUBLIC;
    CREATE CONSTRAINT TRIGGER employment_events_night_age AFTER INSERT ON app.employment_events
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.hr_refuse_young_night();
    CREATE CONSTRAINT TRIGGER shift_plan_entries_night_age AFTER INSERT ON app.shift_plan_entries
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.hr_refuse_young_night();
"""

ADD_EMPLOYEE = "app.hr_add_employee(uuid, jsonb, uuid, uuid)"
ADD_EMPLOYEE_PATCHES = (
    (
        "        v_file uuid := gen_random_uuid();\n    BEGIN",
        "        v_file uuid := gen_random_uuid();\n        v_id_end date;\n    BEGIN",
    ),
    (
        "            RAISE EXCEPTION 'Add a photo of the ID card or passport' USING ERRCODE = '22023';\n"
        "        END IF;\n",
        "            RAISE EXCEPTION 'Add a photo of the ID card or passport' USING ERRCODE = '22023';\n"
        "        END IF;\n"
        "        -- DL-356 (owner 04/12/2026): sex, nationality, an emergency contact and the contract.\n"
        "        IF coalesce(p_body ->> 'sex', '') NOT IN ('MALE', 'FEMALE') THEN\n"
        "            RAISE EXCEPTION 'Choose male or female' USING ERRCODE = '22023';\n"
        "        END IF;\n"
        "        IF coalesce(p_body ->> 'nationality', '') !~ '^[A-Z]{2}$' THEN\n"
        "            RAISE EXCEPTION 'Choose the nationality' USING ERRCODE = '22023';\n"
        "        END IF;\n"
        "        IF jsonb_typeof(p_body -> 'emergency_contact') IS DISTINCT FROM 'object' THEN\n"
        "            RAISE EXCEPTION 'Enter the emergency contact' USING ERRCODE = '22023';\n"
        "        END IF;\n"
        "        IF jsonb_typeof(p_body -> 'contract') IS DISTINCT FROM 'object' THEN\n"
        "            RAISE EXCEPTION 'Choose the contract type' USING ERRCODE = '22023';\n"
        "        END IF;\n"
        "        v_id_end := app.hr_date(p_body -> 'id_document', 'expires_on',\n"
        "            'The ID end date is not a date');\n",
    ),
    (
        "        INSERT INTO app.employees (id, property_id, employee_code, name_en, name_km, phone,\n"
        "            user_actor_id, created_by)\n"
        "        VALUES (v_id, p_property, v_code, v_name_en, v_name_km, v_phone, v_user, p_actor);",
        "        INSERT INTO app.employees (id, property_id, employee_code, name_en, name_km, phone,\n"
        "            user_actor_id, created_by, sex, nationality)\n"
        "        VALUES (v_id, p_property, v_code, v_name_en, v_name_km, v_phone, v_user, p_actor,\n"
        "            p_body ->> 'sex', p_body ->> 'nationality');",
    ),
    (
        "            PERFORM app.hr_add_identity(v_id, p_body -> 'identity', p_actor);\n"
        "        END IF;\n",
        "            PERFORM app.hr_add_identity(v_id, p_body -> 'identity', p_actor);\n"
        "        END IF;\n"
        "        PERFORM app.hr_add_emergency_contact(v_id, p_body -> 'emergency_contact', p_actor);\n"
        "        PERFORM app.hr_add_contract(v_id, p_body -> 'contract', v_start, v_reason, p_actor);\n",
    ),
    (
        "        INSERT INTO app.employee_documents (employee_id, file_id, document_kind, title, created_by)\n"
        "        VALUES (v_id, v_file, 'ID_CARD', CASE p_body #>> '{identity,id_type}'\n"
        "            WHEN 'PASSPORT' THEN 'Passport' ELSE 'ID card' END, p_actor);",
        "        INSERT INTO app.employee_documents (employee_id, file_id, document_kind, title, created_by,\n"
        "            expires_on)\n"
        "        VALUES (v_id, v_file, 'ID_CARD', CASE p_body #>> '{identity,id_type}'\n"
        "            WHEN 'PASSPORT' THEN 'Passport' ELSE 'ID card' END, p_actor, v_id_end);",
    ),
    (
        "'salary_added', p_body ? 'pay'));",
        "'salary_added', p_body ? 'pay',\n"
        "                'contract_type', p_body #>> '{contract,contract_type}'));",
    ),
)

STEP = "app.hr_employee_step(uuid, uuid, integer, text, jsonb, uuid, uuid)"
STEP_PATCHES = (
    (
        "        v_after jsonb;\n    BEGIN",
        "        v_after jsonb;\n        v_leave text;\n    BEGIN",
    ),
    (
        "        IF v_reason IS NULL AND p_step <> 'DETAILS' THEN",
        "        IF v_reason IS NULL AND p_step NOT IN ('DETAILS', 'LEAVE', 'CONTRACT') THEN",
    ),
    (
        "                v_employee.user_actor_id);\n"
        "            UPDATE app.employees AS employee SET\n",
        "                v_employee.user_actor_id, 'sex', v_employee.sex, 'nationality',\n"
        "                v_employee.nationality, 'emergency_contact',\n"
        "                app.hr_emergency_contact_json(p_employee));\n"
        "            -- DL-356: sex, nationality and the emergency contact are changed here too.\n"
        "            IF v_body ? 'sex' AND coalesce(v_body ->> 'sex', '') NOT IN ('MALE', 'FEMALE') THEN\n"
        "                RAISE EXCEPTION 'Choose male or female' USING ERRCODE = '22023';\n"
        "            END IF;\n"
        "            IF v_body ? 'nationality'\n"
        "                    AND coalesce(v_body ->> 'nationality', '') !~ '^[A-Z]{2}$' THEN\n"
        "                RAISE EXCEPTION 'Choose the nationality' USING ERRCODE = '22023';\n"
        "            END IF;\n"
        "            IF v_body ? 'emergency_contact' THEN\n"
        "                PERFORM app.hr_add_emergency_contact(p_employee, v_body -> 'emergency_contact',\n"
        "                    p_actor);\n"
        "            END IF;\n"
        "            UPDATE app.employees AS employee SET\n",
    ),
    (
        "                user_actor_id = v_user,\n                version = employee.version + 1",
        "                user_actor_id = v_user,\n"
        "                sex = coalesce(v_body ->> 'sex', employee.sex),\n"
        "                nationality = coalesce(v_body ->> 'nationality', employee.nationality),\n"
        "                version = employee.version + 1",
    ),
    (
        "                'phone', employee.phone, 'user_actor_id', employee.user_actor_id) INTO v_after;\n",
        "                'phone', employee.phone, 'user_actor_id', employee.user_actor_id,\n"
        "                'sex', employee.sex, 'nationality', employee.nationality) INTO v_after;\n"
        "            v_after := v_after || jsonb_build_object('emergency_contact',\n"
        "                app.hr_emergency_contact_json(p_employee));\n",
    ),
    (
        "            INSERT INTO app.employment_events (employee_id, event_type, effective_date, reason,\n"
        "                created_by)\n"
        "            VALUES (p_employee, 'LEFT', v_from, v_reason, p_actor);\n"
        "            v_after := jsonb_build_object('last_working_day', v_from);\n",
        "            -- DL-356: why they left is required; the note is optional.\n"
        "            v_leave := app.problem_text(v_body, 'leave_type', 30, 'Choose why they left');\n"
        f"            IF v_leave IS NULL OR v_leave NOT IN ({LEAVE_TYPES}) THEN\n"
        "                RAISE EXCEPTION 'Choose why they left' USING ERRCODE = '22023';\n"
        "            END IF;\n"
        "            v_reason := coalesce(v_reason, CASE v_leave WHEN 'RESIGNED' THEN 'Resigned'\n"
        "                WHEN 'CONTRACT_ENDED' THEN 'Contract ended' WHEN 'DISMISSED' THEN 'Dismissed'\n"
        "                WHEN 'SERIOUS_MISCONDUCT' THEN 'Serious misconduct' WHEN 'DEATH' THEN 'Death'\n"
        "                ELSE 'Other' END);\n"
        "            INSERT INTO app.employment_events (employee_id, event_type, effective_date, reason,\n"
        "                created_by, leave_type)\n"
        "            VALUES (p_employee, 'LEFT', v_from, v_reason, p_actor, v_leave);\n"
        "            v_after := jsonb_build_object('last_working_day', v_from, 'leave_type', v_leave);\n",
    ),
    (
        "        ELSIF p_step = 'PAY' THEN\n",
        "        ELSIF p_step = 'CONTRACT' THEN\n"
        "            -- DL-356: a new or renewed contract is a new row; the newest start counts.\n"
        "            IF v_from IS NULL THEN\n"
        "                RAISE EXCEPTION 'Enter the date the contract starts' USING ERRCODE = '22023';\n"
        "            END IF;\n"
        "            IF v_from < app.hr_hired_on(p_employee) OR v_from > coalesce(v_left, v_from) THEN\n"
        "                RAISE EXCEPTION 'The date is outside the employment' USING ERRCODE = '22023';\n"
        "            END IF;\n"
        "            v_reason := coalesce(v_reason, 'New contract');\n"
        "            v_before := app.hr_contract_json(p_employee);\n"
        "            PERFORM app.hr_add_contract(p_employee, v_body, v_from, v_reason, p_actor);\n"
        "            v_after := app.hr_contract_json(p_employee);\n"
        "        ELSIF p_step = 'PAY' THEN\n",
    ),
)

EMPLOYEE_JSON = "app.hr_employee_json(uuid, date, boolean)"
EMPLOYEE_JSON_PATCHES = (
    (
        "            'phone', employee.phone,\n",
        "            'phone', employee.phone,\n"
        "            'sex', employee.sex,\n"
        "            'nationality', employee.nationality,\n"
        "            'contract', app.hr_contract_json(employee.id),\n"
        "            'missing', to_jsonb(array_remove(ARRAY[\n"
        "                CASE WHEN employee.sex IS NULL THEN 'SEX' END,\n"
        "                CASE WHEN employee.nationality IS NULL THEN 'NATIONALITY' END,\n"
        "                CASE WHEN app.hr_emergency_contact_json(employee.id) IS NULL\n"
        "                    THEN 'EMERGENCY_CONTACT' END,\n"
        "                CASE WHEN app.hr_contract_json(employee.id) IS NULL THEN 'CONTRACT' END],\n"
        "                NULL)),\n",
    ),
)

EMPLOYEE_READ = "app.hr_employee_read(uuid, uuid, uuid, uuid)"
EMPLOYEE_READ_PATCHES = (
    (
        "            'can_see_salaries', v_salaries,\n",
        "            'can_see_salaries', v_salaries,\n"
        "            'emergency_contact', app.hr_emergency_contact_json(p_employee),\n"
        "            'contracts', coalesce((SELECT jsonb_agg(jsonb_build_object(\n"
        "                    'contract_id', contract.id, 'contract_type', contract.contract_type,\n"
        "                    'starts_on', contract.starts_on, 'ends_on', contract.ends_on,\n"
        "                    'probation_ends_on', contract.probation_ends_on,\n"
        "                    'reason', contract.reason, 'at', contract.created_at,\n"
        "                    'by', account.display_name)\n"
        "                    ORDER BY contract.starts_on DESC, contract.created_at DESC)\n"
        "                FROM app.employee_contracts AS contract\n"
        "                LEFT JOIN app.user_accounts AS account ON account.actor_id = contract.created_by\n"
        "                WHERE contract.employee_id = p_employee), '[]'::jsonb),\n",
    ),
    (
        "                    'usual_day_off', event.usual_day_off, 'reason', event.reason,\n",
        "                    'usual_day_off', event.usual_day_off, 'reason', event.reason,\n"
        "                    'leave_type', event.leave_type,\n",
    ),
)


# DL-357: night shifts saved before the check, for someone under 18 on that day (tech plan risk 4).
OLD_YOUNG_NIGHTS = """
    WITH birth AS (
        SELECT DISTINCT ON (record.employee_id) record.employee_id, record.date_of_birth
        FROM app.employee_identity_records AS record
        ORDER BY record.employee_id, record.created_at DESC
    ), night AS (
        SELECT entry.employee_id, entry.work_date AS day
        FROM app.shift_plan_entries AS entry WHERE entry.shift_code = 'NIGHT'
        UNION ALL
        SELECT event.employee_id, event.effective_date
        FROM app.employment_events AS event WHERE event.shift_code = 'NIGHT'
    )
    SELECT employee.employee_code, night.day
    FROM night
    JOIN birth ON birth.employee_id = night.employee_id
    JOIN app.employees AS employee ON employee.id = night.employee_id
    WHERE night.day < birth.date_of_birth + interval '18 years'
    ORDER BY employee.employee_code, night.day
"""


def upgrade() -> None:
    found = op.get_bind().execute(text(OLD_YOUNG_NIGHTS)).fetchall()
    if found:
        logging.getLogger("alembic.runtime.migration").warning(
            "DL-357: night shifts saved earlier for someone under 18 (not changed): %s",
            ", ".join(f"{code} {day:%d/%m/%Y}" for code, day in found),
        )
    op.execute(TABLES)
    tables = ", ".join(f"app.{name}" for name in APPEND_ONLY)
    for table in APPEND_ONLY:
        op.execute(
            f"""
            CREATE TRIGGER {table}_append_only BEFORE UPDATE OR DELETE ON app.{table}
                FOR EACH ROW EXECUTE FUNCTION app.reject_hr_change();
            CREATE TRIGGER {table}_no_truncate BEFORE TRUNCATE ON app.{table}
                FOR EACH STATEMENT EXECUTE FUNCTION app.reject_hr_change();
            """
        )
    op.execute(f"REVOKE ALL ON TABLE {tables} FROM PUBLIC, prm_runtime, prm_bootstrap")
    op.execute(FUNCTIONS)
    _patch(ADD_EMPLOYEE, ADD_EMPLOYEE_PATCHES)
    _patch(STEP, STEP_PATCHES)
    _patch(EMPLOYEE_JSON, EMPLOYEE_JSON_PATCHES)
    _patch(EMPLOYEE_READ, EMPLOYEE_READ_PATCHES)


def downgrade() -> None:
    raise RuntimeError("HR employee items migration is forward-only")
