"""Add user for a Staff account that must use the sign-in code (API-079, DL-276, DL-447)."""

from dataclasses import replace

from property_rental.access_admin_api import UserAccountView
from test_access_admin_api import (
    CREATED_USER_ID,
    ONE_TIME_PASSWORD,
    PROPERTY_ID,
    RecordingAccessAdministrationFlow,
    authorized_app,
    request,
)

USERS_PATH = f"/api/v1/properties/{PROPERTY_ID}/users"
STAFF_WITH_CODE = UserAccountView(
    user_id=CREATED_USER_ID,
    property_id=PROPERTY_ID,
    username="new.operator",
    display_name="New Operator",
    audit_name="new-operator-audit",
    lifecycle_state="active",
    mfa_policy_class="required",
    version=2,
    account_class="staff",
    settings_access=False,
    one_time_password=ONE_TIME_PASSWORD,
)


def test_a_staff_account_made_with_the_code_required_shows_its_one_time_password() -> None:
    """DL-447 (task T145): a new Staff account must use the sign-in code when the server asks every
    account for it (DL-276) or when the default Staff role holds a right that needs it. The Owner
    then still gets the one-time password, which is shown only here. A Manager account without the
    code, and an account of another class than asked for, are still refused."""

    def add(account_class: str, made: UserAccountView) -> tuple[int, dict[str, object]]:
        answer = request(
            authorized_app(RecordingAccessAdministrationFlow(created_account=made)),
            "POST",
            USERS_PATH,
            payload={
                "username": made.username,
                "display_name": made.display_name,
                "audit_name": made.audit_name,
                "account_class": account_class,
            },
        )
        return answer.status_code, answer.json()

    status, answer = add("staff", STAFF_WITH_CODE)
    assert status == 201, f"Add user answered {status} for a Staff account that must use the code"
    assert answer["one_time_password"] == {
        "value": ONE_TIME_PASSWORD.value,
        "expires_at": "2026-10-25T03:00:00Z",
    }
    data = answer["data"]
    assert isinstance(data, dict)
    assert (data["account_class"], data["mfa_policy_class"]) == ("staff", "required")

    without_code = replace(STAFF_WITH_CODE, mfa_policy_class="optional")
    assert add("staff", without_code)[0] == 201
    assert add("manager", replace(without_code, account_class="manager"))[0] == 503
    assert add("manager", STAFF_WITH_CODE)[0] == 503
    assert add("staff", replace(STAFF_WITH_CODE, account_class="manager"))[0] == 503
    assert add("staff", replace(STAFF_WITH_CODE, one_time_password=None))[0] == 503
