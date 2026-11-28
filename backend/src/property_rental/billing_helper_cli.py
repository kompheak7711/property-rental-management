"""Register the Property's billing helper once, on the cloud server (DL-285).

The scheduled billing worker runs as a service actor of the Property (a "billing service
principal", `app.billing_service_principals`), registered by the Owner account. On the Mac test
app the Telegram set-up registers it; on the cloud server `deploy/cloud/owner-setup.sh` runs this
command right after the Property is set up, so the timed jobs can start the billing worker.
Running it again changes nothing. It prints no identifier, address or secret.
"""

from __future__ import annotations

from collections.abc import Sequence
from uuid import UUID

import psycopg

from property_rental.settings import Settings
from property_rental.telegram_local_setup_cli import service_actor


class BillingHelperError(RuntimeError):
    """The server is not ready for the billing helper; the message says what to do."""


def property_and_owner(database_url: str) -> tuple[UUID, UUID]:
    """The one Property and the one Owner-class account."""
    with psycopg.connect(database_url) as connection:
        properties = connection.execute("SELECT id FROM app.properties ORDER BY id").fetchall()
        owners = connection.execute(
            "SELECT actor_id FROM app.user_account_classes WHERE account_class = 'owner'"
        ).fetchall()
    if len(owners) != 1:
        raise BillingHelperError("Make the first Owner account first.")
    if len(properties) != 1:
        raise BillingHelperError("Set up the one Property first.")
    return UUID(str(properties[0][0])), UUID(str(owners[0][0]))


def main(arguments: Sequence[str] | None = None, *, settings: Settings | None = None) -> int:
    del arguments
    resolved = settings or Settings()
    if resolved.database_url is None:
        print("APP_DATABASE_URL is required.")
        return 2
    database_url = resolved.database_url.get_secret_value()
    try:
        property_id, owner_id = property_and_owner(database_url)
    except BillingHelperError as error:
        print(str(error))
        return 1
    service_actor(database_url, property_id, owner_id)
    print("The billing helper is ready.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
