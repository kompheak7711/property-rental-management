"""The reason of a refused command reaches the screen (DL-381, app test 06/12/2026 bug 1).

Many routes (Products, HR, Settings, Joint Inspections, Short stays and the routes that share
their error helper) used to raise ``HTTPException(detail=...)``. The app's error handler never
sends an exception's detail, so the screen only knew "not saved" and staff tried again.

``shown_refusal`` turns the service's plain message into the API-013 error envelope instead:

* an expected refusal gets its own code from ``SHOWN_REFUSAL_CODES``, and the screens show
  their own English and Khmer words for that code (``frontend/src/shell/serverText.ts``);
* any other plain message keeps the code ``REFUSED`` and its English words, so staff can still
  read what to fix;
* text that looks like database wording (a constraint, a column or a relation) is never sent:
  the answer is the general one for its status, as before.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from typing import Final

from fastapi import HTTPException

from property_rental.api_refusals import Refusal, RefusedRequest

# The code of a refusal with plain words but no code of its own yet.
REFUSED_CODE: Final = "REFUSED"

# Each expected refusal's service message, word for word, and its code.
SHOWN_REFUSAL_CODES: Final[Mapping[str, str]] = {
    # Products and stock.
    "Another product already has this name": "PRODUCT_NAME_IN_USE",
    "There is not enough stock at this place": "STOCK_NOT_ENOUGH",
    "A discontinued product cannot be bought again": "PRODUCT_DISCONTINUED",
    "The mark-up is between the minimum and the maximum": "MARK_UP_OUT_OF_RANGE",
    "The measure unit stays once stock has moved": "MEASURE_UNIT_FIXED",
    "A place that holds stock cannot be removed; move the stock first": "PLACE_HOLDS_STOCK",
    "A Service has no stock": "SERVICE_HAS_NO_STOCK",
    "A Unit has at most 9 of one place": "UNIT_PLACE_LIMIT",
    "A product without a price cannot be quoted": "PRODUCT_HAS_NO_PRICE",
    # Human resources.
    "This app user already belongs to another employee": "EMPLOYEE_USER_IN_USE",
    "This Telegram account is linked to another employee": "EMPLOYEE_TELEGRAM_IN_USE",
    "The loan is already decided": "LOAN_ALREADY_DECIDED",
    "This salary is already marked paid": "SALARY_ALREADY_PAID",
    "This payroll is not waiting for approval": "PAYROLL_NOT_WAITING",
    "The file is empty": "FILE_EMPTY",
    # Settings: document letters.
    "Another document uses these letters": "DOCUMENT_LETTERS_IN_USE",
    "Use 2 to 5 capital letters": "DOCUMENT_LETTERS_INVALID",
    # Joint Inspections.
    "This inspection is already started. Open it and go on.": "JOINT_INSPECTION_STARTED",
    "This inspection is done. A Manager can replace it.": "JOINT_INSPECTION_DONE",
    "A Joint Inspection needs a signed Lease": "JOINT_INSPECTION_NEEDS_LEASE",
    "This Joint Inspection is finished and cannot change": "JOINT_INSPECTION_FINISHED",
    # Short stays.
    "The Unit cannot be booked for these nights": "SHORT_STAY_NIGHTS_TAKEN",
    "The Unit is already booked on one of these nights": "SHORT_STAY_ALREADY_BOOKED",
    "This building does not take short stays": "SHORT_STAY_BUILDING_CLOSED",
    "The Unit has no monthly Rent to price a short stay from": "SHORT_STAY_NO_RENT",
    "This booking is already billed or paid": "BOOKING_ALREADY_BILLED",
}

# Database wording, never shown to staff: constraint, column and relation names, SQL words.
_DATABASE_WORDS = re.compile(
    r"violates|constraint|relation \"|column \"|null value|duplicate key|syntax error|"
    r"psycopg|SQLSTATE|DETAIL:|CONTEXT:|HINT:|function app\.|app\.[a-z_]+\(",
    re.IGNORECASE,
)
_LONGEST_MESSAGE: Final = 300


def plain_message(message: str | None) -> str | None:
    """The message when it is plain words for staff, else None."""
    if message is None:
        return None
    first = message.strip().splitlines()[0].strip() if message.strip() else ""
    if first == "" or len(first) > _LONGEST_MESSAGE or _DATABASE_WORDS.search(first):
        return None
    return first


def shown_refusal(status_code: int, message: str | None) -> Exception:
    """The answer to a refused command that names its reason, when it may be shown."""
    words = plain_message(message)
    if words is None:
        return HTTPException(status_code=status_code)
    code = SHOWN_REFUSAL_CODES.get(words, REFUSED_CODE)
    return RefusedRequest(Refusal(status_code, code, words))
