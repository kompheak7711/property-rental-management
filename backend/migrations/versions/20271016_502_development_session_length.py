"""A longer browser session for the development test app only (DL-401; task T55).

DB-AUTH-004, SEC-017. Until now the database refused every session that is not 30 minutes without
use and 24 hours in all. From this migration a session has a length:

1. ``app.browser_sessions.session_length``: ``standard`` (the default, and every session that
   exists) keeps 30 minutes and 24 hours; ``development`` has 12 hours and 168 hours (7 days).
   The two length checks read it. The old checks have automatic names, so they are found by their
   text.
2. ``app.set_development_session_times``: an insert trigger that sets the two end times of a
   ``development`` session. A ``standard`` session keeps the column defaults as before.
3. ``app.protect_browser_session_lifecycle`` is replaced with the same signature, owner, privileges
   and attributes. An activity moves the idle end on by the session's own length, never past the
   absolute end, and the length cannot be changed once the session is made.

The app's login may write ``session_length`` when it makes a session, never after. Which length it
asks for is decided at start-up: only ``APP_ENVIRONMENT=development`` asks for the long one. No
stored session changes. Forward-only.
"""

from collections.abc import Sequence

from alembic import op
from sqlalchemy import text

revision: str = "20271016_502"
down_revision: str | Sequence[str] | None = "20271015_501"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

ABSOLUTE_CHECK = "%absolute_expires_at = (created_at%"
IDLE_CHECK = "%idle_expires_at = LEAST(%"

INSERT_TRIGGER = """
CREATE FUNCTION app.set_development_session_times()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
    NEW.absolute_expires_at = NEW.created_at + interval '168 hours';
    NEW.idle_expires_at = LEAST(
        NEW.last_activity_at + interval '12 hours',
        NEW.absolute_expires_at
    );
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION app.set_development_session_times() FROM PUBLIC;
CREATE TRIGGER browser_sessions_set_development_times
BEFORE INSERT ON app.browser_sessions
FOR EACH ROW
WHEN (NEW.session_length = 'development')
EXECUTE FUNCTION app.set_development_session_times();
"""

LIFECYCLE = """
CREATE OR REPLACE FUNCTION app.protect_browser_session_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
DECLARE
    operation_time timestamptz := statement_timestamp();
BEGIN
    IF NEW.session_id IS DISTINCT FROM OLD.session_id
       OR NEW.actor_id IS DISTINCT FROM OLD.actor_id
       OR NEW.token_verifier IS DISTINCT FROM OLD.token_verifier
       OR NEW.verifier_algorithm IS DISTINCT FROM OLD.verifier_algorithm
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.absolute_expires_at IS DISTINCT FROM OLD.absolute_expires_at
       OR NEW.creation_provenance IS DISTINCT FROM OLD.creation_provenance
       OR NEW.session_length IS DISTINCT FROM OLD.session_length THEN
        RAISE EXCEPTION
            'browser-session identity, verifier, length, and creation provenance are immutable'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF OLD.revoked_at IS NOT NULL THEN
        RAISE EXCEPTION 'revoked browser session is immutable'
            USING ERRCODE = 'integrity_constraint_violation';
    END IF;

    IF NEW.last_activity_at IS DISTINCT FROM OLD.last_activity_at THEN
        IF NEW.idle_expires_at IS DISTINCT FROM OLD.idle_expires_at
           OR NEW.revoked_at IS DISTINCT FROM OLD.revoked_at
           OR NEW.revoked_by_actor_id IS DISTINCT FROM OLD.revoked_by_actor_id
           OR NEW.revocation_reason IS DISTINCT FROM OLD.revocation_reason
           OR NEW.revocation_provenance IS DISTINCT FROM OLD.revocation_provenance
           OR operation_time <= OLD.last_activity_at
           OR operation_time >= OLD.idle_expires_at
           OR operation_time >= OLD.absolute_expires_at THEN
            RAISE EXCEPTION 'invalid browser-session activity transition'
                USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        NEW.last_activity_at = operation_time;
        -- DL-401: the session's own length, 12 hours for `development`, else 30 minutes.
        NEW.idle_expires_at = LEAST(
            operation_time + CASE OLD.session_length
                WHEN 'development' THEN interval '12 hours'
                ELSE interval '30 minutes'
            END,
            OLD.absolute_expires_at
        );
        RETURN NEW;
    END IF;

    IF NEW.revoked_by_actor_id IS DISTINCT FROM OLD.revoked_by_actor_id
       OR NEW.revocation_reason IS DISTINCT FROM OLD.revocation_reason
       OR NEW.revocation_provenance IS DISTINCT FROM OLD.revocation_provenance THEN
        IF NEW.revoked_at IS DISTINCT FROM OLD.revoked_at
           OR NEW.idle_expires_at IS DISTINCT FROM OLD.idle_expires_at
           OR NEW.revoked_by_actor_id IS NULL
           OR NEW.revocation_reason IS NULL
           OR NEW.revocation_provenance IS NULL
           OR length(btrim(NEW.revocation_provenance)) = 0 THEN
            RAISE EXCEPTION
                'browser-session revocation requires actor, reason, and provenance'
                USING ERRCODE = 'integrity_constraint_violation';
        END IF;
        -- Migration 20270127_184: never a time before the last activity, which a parallel request
        -- may have committed after this statement started.
        NEW.revoked_at = GREATEST(operation_time, OLD.last_activity_at);
        RETURN NEW;
    END IF;

    RAISE EXCEPTION 'browser-session update must record activity or revocation'
        USING ERRCODE = 'integrity_constraint_violation';
END;
$$
"""


def _check_name(pattern: str) -> str:
    names = (
        op.get_bind()
        .execute(
            text(
                "SELECT conname FROM pg_catalog.pg_constraint"
                " WHERE conrelid = 'app.browser_sessions'::regclass AND contype = 'c'"
                " AND pg_catalog.pg_get_constraintdef(oid) LIKE :pattern"
            ),
            {"pattern": pattern},
        )
        .scalars()
        .all()
    )
    if len(names) != 1:
        raise RuntimeError("Browser-session length check contract changed")
    return str(names[0])


def upgrade() -> None:
    """Add the session length, its checks and triggers, and the insert privilege."""
    op.execute(
        f"""
        ALTER TABLE app.browser_sessions
            ADD COLUMN session_length text NOT NULL DEFAULT 'standard',
            DROP CONSTRAINT {_check_name(ABSOLUTE_CHECK)},
            DROP CONSTRAINT {_check_name(IDLE_CHECK)},
            ADD CONSTRAINT browser_sessions_length_known
                CHECK (session_length IN ('standard', 'development')),
            ADD CONSTRAINT browser_sessions_absolute_length CHECK (
                absolute_expires_at = created_at + CASE session_length
                    WHEN 'development' THEN interval '168 hours'
                    ELSE interval '24 hours'
                END
            ),
            ADD CONSTRAINT browser_sessions_idle_length CHECK (
                idle_expires_at = LEAST(
                    last_activity_at + CASE session_length
                        WHEN 'development' THEN interval '12 hours'
                        ELSE interval '30 minutes'
                    END,
                    absolute_expires_at
                )
            )
        """
    )
    op.execute(INSERT_TRIGGER)
    op.execute(LIFECYCLE)
    op.execute("GRANT INSERT (session_length) ON app.browser_sessions TO prm_runtime")


def downgrade() -> None:
    """Refuse destructive rollback; recovery requires a reviewed forward fix."""
    raise RuntimeError("development session length migration is forward-only")
