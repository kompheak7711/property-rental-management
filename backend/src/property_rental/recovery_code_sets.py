"""New recovery codes of an account on PostgreSQL (login sub-slices L3c-2c-1, L3d-2b and L6,
DL-058, API-098), moved out of `PostgresAuthenticationFlow` (R10, DL-324): the live set read, the
first 10 codes and a regeneration. Every check runs before the slow Argon2id hashing, only the
verifiers are stored, and the codes are shown once. The flow's own transactions are used, and the
session queries and the generation lock stay in `auth_flow.py`, next to the sign-in with a
recovery code that shares that lock's key.
"""

import json
from collections.abc import Callable
from contextlib import AbstractContextManager
from datetime import datetime
from typing import Final, cast
from uuid import UUID, uuid4

import psycopg

from property_rental.auth_api import (
    AuthenticationRejected,
    RecoveryCodeSetResult,
    RecoveryCodeSetSummary,
)
from property_rental.auth_flow import (
    GENERATION_LOCK,
    LIVE_SESSION,
    LOCK_LIVE_SESSION,
    MAX_SESSION_TOKEN_LENGTH,
    RECENT_SESSION_REAUTHENTICATION,
    RECOVERY_CODE_REGENERATION_WINDOW,
    RECOVERY_CODES_PROVENANCE,
    RECOVERY_CODES_REGENERATED_PROVENANCE,
    RECOVERY_SET_ORIGINS,
    # The sign-in log (`property_rental.auth_flow`), so the recovery-code decisions read as before.
    logger,
    session_token_digest,
)
from property_rental.initial_owner_bootstrap import RECOVERY_CODE_COUNT
from property_rental.recovery_code_security import (
    Argon2idRecoveryCodeVerifierProvider,
    SecureRecoveryCodeGenerator,
    canonical_recovery_code,
)

# The account's recovery-code set that is not invalidated (at most one, migration 20270201_189).
LIVE_RECOVERY_SET: Final = """
    SELECT recovery_set.set_id
    FROM app.recovery_code_sets AS recovery_set
    WHERE recovery_set.actor_id = %s
      AND recovery_set.invalidated_at IS NULL
"""
# The live set without its codes for the sign-in screens (login sub-slice L6): when and how it
# was made, and its codes neither used nor invalidated.
LIVE_RECOVERY_SET_SUMMARY: Final = """
    SELECT recovery_set.set_id, recovery_set.created_at, recovery_set.provenance,
           (SELECT count(*)
            FROM app.recovery_codes AS recovery_code
            WHERE recovery_code.set_id = recovery_set.set_id
              AND recovery_code.consumed_at IS NULL
              AND recovery_code.invalidated_at IS NULL)
    FROM app.recovery_code_sets AS recovery_set
    WHERE recovery_set.actor_id = %s::uuid
      AND recovery_set.invalidated_at IS NULL
"""
# At most 5 recovery-code sets of one account in 15 minutes (review round 2, security; decided
# under the owner's 2026-10-22 rule), so no account can keep the server hashing.
RECOVERY_SETS_PER_WINDOW: Final = 5
RECENT_RECOVERY_SETS: Final = f"""
    SELECT count(*)
    FROM app.recovery_code_sets AS recovery_set
    WHERE recovery_set.actor_id = %s
      AND recovery_set.created_at
          > statement_timestamp() - interval '{RECOVERY_CODE_REGENERATION_WINDOW}'
"""
LOCK_PRIOR_RECOVERY_SET: Final = """
    SELECT recovery_set.set_id
    FROM app.recovery_code_sets AS recovery_set
    WHERE recovery_set.set_id = %s
      AND recovery_set.actor_id = %s
      AND recovery_set.invalidated_at IS NULL
    FOR UPDATE
"""
INVALIDATE_RECOVERY_SET: Final = """
    UPDATE app.recovery_code_sets AS recovery_set
    SET invalidated_at = statement_timestamp(),
        invalidated_by_actor_id = %s,
        invalidation_provenance = %s
    WHERE recovery_set.set_id = %s
      AND recovery_set.invalidated_at IS NULL
    RETURNING recovery_set.set_id
"""
INSERT_RECOVERY_SET: Final = """
    INSERT INTO app.recovery_code_sets (set_id, actor_id, created_by_actor_id, provenance)
    VALUES (%s, %s, %s, %s)
"""
INSERT_RECOVERY_CODE: Final = """
    INSERT INTO app.recovery_codes (
        code_id, set_id, verifier_encoding, algorithm, work_factor_metadata, provenance
    ) VALUES (%s, %s, %s, %s, %s::jsonb, %s)
"""


class PostgresRecoveryCodeSets:
    """The recovery-code set part of `AuthenticationFlow`; `PostgresAuthenticationFlow` passes
    its three calls here."""

    def __init__(
        self,
        transaction: Callable[[], AbstractContextManager[psycopg.Connection[tuple[object, ...]]]],
    ) -> None:
        # The flow's transaction: its connection and statement timeouts, READ COMMITTED, and a
        # database error raised as `AuthenticationUnavailable`.
        self._transaction = transaction

    @staticmethod
    def _recently_signed_in_with_code(
        connection: psycopg.Connection[tuple[object, ...]],
        digest: bytes,
        reauthentication_token: str | None,
    ) -> object:
        """The account of a live session proven with its sign-in code, which is still active,
        reauthenticated with the password and the sign-in code (a sign-in with the code counts)
        within the last 15 minutes, shown by the request's reauthentication cookie (login
        sub-slice L3d-2b, Q-2026-10-24-184 point 8; before it the session's sign-in proof
        alone, so a copied session cookie could take new codes). For the first codes too, so a
        session left open cannot take them later (L3c-2c-1 review round 1)."""
        row = connection.execute(LIVE_SESSION, (digest,)).fetchone()
        if row is None or row[7] != "totp":
            raise AuthenticationRejected
        if not reauthentication_token or len(reauthentication_token) > MAX_SESSION_TOKEN_LENGTH:
            raise AuthenticationRejected
        recent = connection.execute(
            RECENT_SESSION_REAUTHENTICATION,
            (digest, row[1], session_token_digest(reauthentication_token)),
        ).fetchone()
        if recent is None:
            raise AuthenticationRejected
        return row[1]

    @staticmethod
    def _one_generation_at_a_time(
        connection: psycopg.Connection[tuple[object, ...]], actor_id: object
    ) -> None:
        """Review round 1 (security): the slow Argon2id work of one account runs once at a time;
        a parallel request of the account is refused instead of hashing too."""
        held = connection.execute(GENERATION_LOCK, (actor_id,)).fetchone()
        if held is None or held[0] is not True:
            raise AuthenticationRejected

    @staticmethod
    def _within_the_set_limit(
        connection: psycopg.Connection[tuple[object, ...]], actor_id: object
    ) -> None:
        """At most 5 sets of the account in 15 minutes, checked before the slow hashing."""
        made = connection.execute(RECENT_RECOVERY_SETS, (actor_id,)).fetchone()
        if made is None or int(str(made[0])) >= RECOVERY_SETS_PER_WINDOW:
            raise AuthenticationRejected

    @staticmethod
    def _still_signed_in_with_code(
        connection: psycopg.Connection[tuple[object, ...]], digest: bytes
    ) -> None:
        """The session is still live and proven with an active sign-in code when the codes are
        written; the row stays locked until the commit."""
        row = connection.execute(LOCK_LIVE_SESSION, (digest,)).fetchone()
        if row is None or row[7] != "totp":
            raise AuthenticationRejected

    @staticmethod
    def _new_recovery_codes() -> tuple[tuple[str, ...], list[tuple[UUID, str, str, str]]]:
        """10 new recovery codes and their Argon2id verifiers (the existing services of
        `recovery_code_security.py`); only the verifiers are stored."""
        generator = SecureRecoveryCodeGenerator()
        verifiers = Argon2idRecoveryCodeVerifierProvider()
        codes: list[str] = []
        rows: list[tuple[UUID, str, str, str]] = []
        while len(codes) < RECOVERY_CODE_COUNT:
            code = generator.generate().get_secret_value()
            if canonical_recovery_code(code) in map(canonical_recovery_code, codes):
                # 60 random bits do not repeat in 10 codes; a repeat means a broken entropy source.
                raise RuntimeError("duplicate recovery-code material")
            verifier = verifiers.encode(code)
            codes.append(code)
            rows.append(
                (
                    uuid4(),
                    verifier.verifier_encoding,
                    verifier.algorithm,
                    json.dumps(
                        dict(verifier.work_factor_metadata), separators=(",", ":"), sort_keys=True
                    ),
                )
            )
        return tuple(codes), rows

    @staticmethod
    def _write_recovery_set(
        connection: psycopg.Connection[tuple[object, ...]],
        *,
        set_id: UUID,
        actor_id: object,
        rows: list[tuple[UUID, str, str, str]],
        provenance: str,
    ) -> None:
        """The set and its codes; a parallel set of the account answers the generic rejection."""
        try:
            connection.execute(INSERT_RECOVERY_SET, (set_id, actor_id, actor_id, provenance))
        except psycopg.errors.UniqueViolation as exc:
            if exc.diag.constraint_name != "recovery_code_sets_one_live_per_actor":
                raise
            raise AuthenticationRejected from None
        with connection.cursor() as cursor:
            cursor.executemany(
                INSERT_RECOVERY_CODE,
                [
                    (code_id, set_id, encoding, algorithm, work_factors, provenance)
                    for code_id, encoding, algorithm, work_factors in rows
                ],
            )

    def live_recovery_code_set(
        self, *, session_token: str, request_id: str
    ) -> RecoveryCodeSetSummary | None:
        """The account's live recovery-code set without its codes, or None (login sub-slice L6,
        API-098): any live session of the account may read it, so a person can replace the
        bootstrap's set and see a set whose codes they never received."""
        digest = session_token_digest(session_token)
        with self._transaction() as connection:
            session = connection.execute(LIVE_SESSION, (digest,)).fetchone()
            if session is None:
                raise AuthenticationRejected
            row = connection.execute(LIVE_RECOVERY_SET_SUMMARY, (session[1],)).fetchone()
        if row is None:
            return None
        set_id, created_at, provenance, usable = row
        return RecoveryCodeSetSummary(
            set_id=cast(UUID, set_id),
            created_at=cast(datetime, created_at),
            made_by=RECOVERY_SET_ORIGINS.get(str(provenance), "other"),
            usable_count=cast(int, usable),
        )

    def issue_recovery_codes(
        self,
        *,
        session_token: str,
        request_id: str,
        reauthentication_token: str | None = None,
    ) -> RecoveryCodeSetResult:
        """The first 10 recovery codes of an account (login sub-slice L3c-2c-1, DL-058, API-098):
        a live session proven with the account's sign-in code and reauthenticated with it within
        the last 15 minutes (L3d-2b: its reauthentication cookie), while
        the account has no recovery-code set that is not invalidated; shown once and stored
        only as Argon2id verifiers. Later sets come only by regeneration. One READ COMMITTED
        transaction: every check before the slow hashing, then the set, then the session read
        back."""
        digest = session_token_digest(session_token)
        set_id = uuid4()
        with self._transaction() as connection:
            actor_id = self._recently_signed_in_with_code(
                connection, digest, reauthentication_token
            )
            # The account's lock first (review round 2): every later check then sees what a
            # parallel request of the account committed.
            self._one_generation_at_a_time(connection, actor_id)
            if connection.execute(LIVE_RECOVERY_SET, (actor_id,)).fetchone() is not None:
                raise AuthenticationRejected
            self._within_the_set_limit(connection, actor_id)
            codes, rows = self._new_recovery_codes()
            self._write_recovery_set(
                connection,
                set_id=set_id,
                actor_id=actor_id,
                rows=rows,
                provenance=RECOVERY_CODES_PROVENANCE,
            )
            self._still_signed_in_with_code(connection, digest)
        logger.info("recovery code decision", extra={"outcome": "issued", "request_id": request_id})
        return RecoveryCodeSetResult(set_id=set_id, codes=codes)

    def regenerate_recovery_codes(
        self,
        *,
        session_token: str,
        prior_set_id: UUID,
        request_id: str,
        reauthentication_token: str | None = None,
    ) -> RecoveryCodeSetResult:
        """Replace the account's live recovery-code set (login sub-slice L3c-2c-1, API-098,
        TEST-129): a live session proven with the account's sign-in code and reauthenticated
        with it within the last 15 minutes (L3d-2b: its reauthentication cookie) names the set it
        replaces; in one READ COMMITTED transaction the prior set is
        locked before the slow hashing (review round 1), then invalidated, so none of its codes
        works again, and 10 new codes are written and shown once."""
        digest = session_token_digest(session_token)
        set_id = uuid4()
        with self._transaction() as connection:
            actor_id = self._recently_signed_in_with_code(
                connection, digest, reauthentication_token
            )
            self._one_generation_at_a_time(connection, actor_id)
            if (
                connection.execute(LOCK_PRIOR_RECOVERY_SET, (prior_set_id, actor_id)).fetchone()
                is None
            ):
                raise AuthenticationRejected
            self._within_the_set_limit(connection, actor_id)
            codes, rows = self._new_recovery_codes()
            # Review round 2: the invalidation names the set that replaces it.
            invalidation = json.dumps(
                {
                    "reason": RECOVERY_CODES_REGENERATED_PROVENANCE,
                    "replacement_set_id": str(set_id),
                },
                separators=(",", ":"),
                sort_keys=True,
            )
            if (
                connection.execute(
                    INVALIDATE_RECOVERY_SET, (actor_id, invalidation, prior_set_id)
                ).fetchone()
                is None
            ):
                raise AuthenticationRejected
            self._write_recovery_set(
                connection,
                set_id=set_id,
                actor_id=actor_id,
                rows=rows,
                provenance=RECOVERY_CODES_REGENERATED_PROVENANCE,
            )
            self._still_signed_in_with_code(connection, digest)
        logger.info(
            "recovery code decision", extra={"outcome": "regenerated", "request_id": request_id}
        )
        return RecoveryCodeSetResult(set_id=set_id, codes=codes)
