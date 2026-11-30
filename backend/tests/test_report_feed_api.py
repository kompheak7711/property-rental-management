"""HTTP tests for the Reports list on the AI office page (All reports in one place, step 1,
DL-292), with an in-memory flow.

Owner (30 Nov 2026): every report the bots send, in one list on the AI office page: pick a day,
filter by topic, or search all days. The list needs the AI office right; the database leaves out
the topics the reader's rights do not open.
"""

from __future__ import annotations

from datetime import date
from uuid import uuid4

from property_rental.ai_office_api import AiOfficeInvalid, UnavailableAiOfficeFlow
from test_ai_office_api import InMemoryAiOfficeFlow, client


def test_the_reports_list_needs_ai_office_and_passes_the_day_topic_and_search() -> None:
    property_id = uuid4()
    flow = InMemoryAiOfficeFlow()
    url = f"/properties/{property_id}/ai-office/reports"
    assert client(property_id, flow, "units.read", "payments.read").get(url).status_code == 403
    assert client(uuid4(), flow, "ai_office.view").get(url).status_code == 403
    assert flow.report_reads == []

    reader = client(property_id, flow, "ai_office.view")
    found = reader.get(url)
    assert found.status_code == 200
    assert found.json()["data"]["items"][0]["body_en"] == "Day review"
    reader.get(url, params={"day": "2026-11-28", "topic": "MONEY"})
    searched = reader.get(url, params={"q": "U305"}).json()["data"]
    assert flow.report_reads == [
        (None, None, None),
        (date(2026, 11, 28), "MONEY", None),
        (None, None, "U305"),
    ]
    assert searched["day"] is None

    for params in (
        {"topic": "SERVER"},
        {"day": "28-11-2026"},
        {"q": "a"},
        {"q": "x" * 101},
        {"q": "   "},
    ):
        assert reader.get(url, params=params).status_code == 422, params
    assert len(flow.report_reads) == 3

    flow.fail = AiOfficeInvalid("OUT_OF_RANGE")
    refused = reader.get(url, params={"day": "2020-01-01"})
    assert refused.status_code == 422
    assert refused.json()["error"]["code"] == "AI_OFFICE_OUT_OF_RANGE"


def test_the_reports_list_without_a_database_answers_503() -> None:
    property_id = uuid4()
    reader = client(property_id, UnavailableAiOfficeFlow(), "ai_office.view")
    assert reader.get(f"/properties/{property_id}/ai-office/reports").status_code == 503
