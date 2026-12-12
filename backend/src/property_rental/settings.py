"""Environment-backed application settings."""

from typing import Literal
from uuid import UUID

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Non-secret settings required by the foundation application."""

    model_config = SettingsConfigDict(
        env_prefix="APP_",
        env_file=None,
        case_sensitive=False,
        extra="ignore",
        populate_by_name=True,
    )

    service_name: str = "property-rental-backend"
    build_version: str = Field(default="development", min_length=1, max_length=128)
    environment: str = Field(default="development", min_length=1, max_length=64)
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"] = "INFO"
    database_url: SecretStr | None = Field(default=None, validation_alias="APP_DATABASE_URL")
    financial_database_url: SecretStr | None = Field(
        default=None,
        validation_alias="APP_FINANCIAL_DATABASE_URL",
    )
    billing_service_actor_id: UUID | None = None
    allowed_browser_origin: str = Field(
        default="https://localhost",
        pattern=r"^https://[^/]+$",
    )
    # DL-391 (12 Dec 2026): the Mac test app may also be opened from anywhere, through a
    # Cloudflare tunnel behind Cloudflare Access. That outside address is the one other Origin a
    # change may come from. Unset (the cloud server, and a Mac without the tunnel), only
    # allowed_browser_origin is accepted, as before.
    outside_browser_origin: str | None = Field(default=None, pattern=r"^https://[^/]+$")
    # Login sub-slice L3c-1 (owner answer (a) to Q-2026-10-21-155): paths only, never a key or a
    # list. Both files are read once at start-up; since login sub-slice L4 the blocklist file is
    # required like the key file.
    totp_key_file: str | None = Field(default=None, validation_alias="APP_TOTP_KEY_FILE")
    password_blocklist_file: str | None = Field(
        default=None,
        validation_alias="APP_PASSWORD_BLOCKLIST_FILE",
    )
    # DL-276 (owner, 24 Nov 2026): on the cloud server every account needs the 6-digit sign-in
    # code. A new Staff account is made with the code required, and the code cannot be turned
    # off. Off (the Mac mini) keeps the rules of docs/008: the code is optional for Staff.
    every_account_needs_sign_in_code: bool = Field(
        default=False, validation_alias="APP_EVERY_ACCOUNT_NEEDS_SIGN_IN_CODE"
    )
    # Daily and weekly rent step 5a: our calendar for the booking sites is served without a
    # sign-in only when the owner opens it (decision pending; off keeps the app office-only).
    short_stay_public_calendar: bool = Field(
        default=False, validation_alias="APP_SHORT_STAY_PUBLIC_CALENDAR"
    )
    # Full test 17/11/2026 (finding 1): Needs check warns when the books were last updated longer
    # ago than this. The office server's worker runs about every 5 minutes; a day and two hours
    # leaves room for a restart. The test app sets 10 minutes.
    ledger_posting_max_age_minutes: int = Field(
        default=1560, ge=1, le=10080, validation_alias="APP_LEDGER_POSTING_MAX_AGE_MINUTES"
    )
    # V1-059 (DL-071): the folder of the operations status files, mounted read-only; a path
    # only. Without it the health page says the records are not set up.
    operations_status_directory: str | None = Field(
        default=None,
        validation_alias="APP_OPERATIONS_STATUS_DIRECTORY",
    )
    # HRIS phase 6: the folder for employee documents and the staff bot's card photos; a path
    # only. Without it a document upload or download answers 503.
    hr_files_directory: str | None = Field(
        default=None,
        validation_alias="APP_HR_FILES_DIRECTORY",
    )
    # DL-243: the folder for Joint Inspection photos and finger signatures; a path only.
    # Without it a photo upload or download answers 503.
    inspection_files_directory: str | None = Field(
        default=None,
        validation_alias="APP_INSPECTION_FILES_DIRECTORY",
    )
    # DL-181: ABA's riel rate from ABA PayWay (owner card 12/11/2026). Paths only: the merchant
    # id and the API key stay in secret files. Without them the rate is "not available" and staff
    # type ABA's rate by hand.
    aba_payway_host: str | None = Field(default=None, validation_alias="APP_ABA_PAYWAY_HOST")
    aba_payway_merchant_id_file: str | None = Field(
        default=None, validation_alias="APP_ABA_PAYWAY_MERCHANT_ID_FILE"
    )
    aba_payway_api_key_file: str | None = Field(
        default=None, validation_alias="APP_ABA_PAYWAY_API_KEY_FILE"
    )

    def browser_origin_allowed(self, origin: str | None) -> bool:
        """Whether a browser change may come from this Origin: the app's own address, or the
        outside address of DL-391 when one is set. The comparison is exact, as before."""
        if origin is None:
            return False
        return origin in (self.allowed_browser_origin, self.outside_browser_origin)
