"""Ledger Overview API (Ledger design, DL-344).

`GET /api/v1/properties/{property_id}/ledger/overview` (`ledger.read`, `private, no-store`)
answers the numbers of the Ledger Overview that no other read gives (see ``ledger_overview``):
cash in and out for this month and the 5 months before it, the suppliers added this month, and
the To-do items. It takes no query values and writes nothing.
"""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, HTTPException, Request, Response, status

from property_rental.identity import ActorResolver
from property_rental.ledger_money_api import FLOW_ERRORS, _http, _require
from property_rental.ledger_overview import LedgerOverviewFlow
from property_rental.ledger_reports_api import LEDGER_READ


def create_ledger_overview_router(resolver: ActorResolver, flow: LedgerOverviewFlow) -> APIRouter:
    router = APIRouter(prefix="/api/v1/properties/{property_id}/ledger", tags=["ledger"])

    @router.get("/overview")
    def read_overview(property_id: UUID, request: Request, response: Response) -> dict[str, object]:
        _require(request, resolver, LEDGER_READ, property_id)
        if request.query_params:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT)
        try:
            made = flow.overview(property_id)
        except FLOW_ERRORS as exc:
            raise _http(exc) from exc
        response.headers["Cache-Control"] = "private, no-store"
        return {"data": made.as_json(), "meta": {"request_id": request.state.request_id}}

    return router
