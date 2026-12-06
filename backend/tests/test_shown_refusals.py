"""A refused command names its reason, never database text (DL-381, app test bug 1)."""

from __future__ import annotations

import pytest
from fastapi import HTTPException

from property_rental.api_refusals import RefusedRequest
from property_rental.shown_refusals import REFUSED_CODE, shown_refusal


def test_an_expected_refusal_gets_its_own_code() -> None:
    answer = shown_refusal(409, "Another product already has this name")
    assert isinstance(answer, RefusedRequest)
    assert answer.refusal.status_code == 409
    assert answer.refusal.code == "PRODUCT_NAME_IN_USE"
    assert answer.refusal.message == "Another product already has this name"


def test_other_plain_words_keep_the_refused_code_and_the_first_line() -> None:
    answer = shown_refusal(422, "  The note is at most 500 letters\nmore text")
    assert isinstance(answer, RefusedRequest)
    assert answer.refusal.code == REFUSED_CODE
    assert answer.refusal.message == "The note is at most 500 letters"


@pytest.mark.parametrize(
    "message",
    [
        None,
        "",
        "   ",
        'duplicate key value violates unique constraint "employees_phone_key"',
        'new row for relation "products" violates check constraint "price_positive"',
        'null value in column "name_en" violates not-null constraint',
        "x" * 301,
    ],
)
def test_database_words_are_never_sent(message: str | None) -> None:
    answer = shown_refusal(409, message)
    assert isinstance(answer, HTTPException)
    assert answer.status_code == 409
