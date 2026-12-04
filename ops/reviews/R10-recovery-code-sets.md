# R10 — the recovery-code sets move out of PostgresAuthenticationFlow — review record

Plan item R10 (DL-324). Base commit: 1bf0b44a (R9a). Built on 2026-12-04. A move of code only; it
waits for the owner's security review before it is merged.

## Independent review (security)

One reviewer, given the code and not the author's conclusions, compared the change with the base.

- **Verdict:** the change keeps behaviour and security as they were. No blocker; nothing to fix.
- **Checked:**
  - The nine moved methods and the eight moved SQL statements are identical to the base, on the
    parser's tree and at run time. Every module-level name the new class uses is the same object
    or value as before.
  - The three methods the flow keeps have the same signatures and pass every argument by name.
  - The order of the checks and the locks is unchanged:
    1. The session and its reauthentication.
    2. The advisory `GENERATION_LOCK`.
    3. The live-set check, or `FOR UPDATE` on the prior set.
    4. The limit of 5 sets in 15 minutes.
    5. The hashing.
    6. The invalidation and the inserts.
    7. `FOR SHARE` on the session.
  - The transaction is the flow's own bound `_transaction`: the same timeouts, READ COMMITTED, and
    the same translation of database errors.
  - The decisions log under the same logger, `property_rental.auth_flow`, with the same messages
    and fields. No code reaches a log or a repr.
  - `RECOVERY_TRY_LOCK` and `GENERATION_LOCK` stay in `auth_flow.py` with the same key. The new
    module imports the lock rather than copying it.
  - The modules load in any order. `auth_flow.py` imports the new module only inside `__init__`.
  - The three database tests that replace the hashing step now replace it where it runs, and none
    of them can pass without checking: the count is asserted, and the refused-request test fails
    if hashing runs. The new unit test checks every argument, the default reauthentication token,
    the answer and the shared transaction.
- **Small points, both done:**
  - `GENERATION_LOCK` is no longer used in `auth_flow.py`. Its comment now names
    `recovery_code_sets.py` and the key it shares with `RECOVERY_TRY_LOCK`.
  - DL-324 is written.

## After the review

- The first version named the logger by its text, `"property_rental.auth_flow"`. The capability
  catalog test (`test_access_control.py`) reads every dotted text in the code as a capability name
  and refused it. `recovery_code_sets.py` now imports `logger` from `auth_flow.py`: the same
  object, with the same name, as the reviewer checked.

## Checks

- Parser comparison:
  - The moved code is unchanged.
  - The rest of `auth_flow.py` is unchanged.
  - `__init__` gains only its two lines.
  - All 172 comments are kept.
- ruff, the ruff format check and mypy pass. mypy shows only the Linux-only `POSIX_FADV_DONTNEED`
  error on this Mac, as on the base.
- The backend tests that run without a database pass, with the same 8 Mac-only failures as the
  base. The database suites (42 recovery-code,
  recovery sign-in and reauthentication tests) run in CI.
