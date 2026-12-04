"""Refactor safety net (R0): the application's API contract and wiring are pinned to snapshots.

A refactor must not change what the API accepts and answers, which routes exist, the order the
app matches them in, which checks run before each route, or which errors and middleware apply.
Two snapshot files hold that picture:

- ``snapshots/openapi.json``: the whole OpenAPI document (paths, parameters, bodies, answers and
  every schema), with sorted keys so a change shows as a readable diff.
- ``snapshots/app_wiring.txt``: what OpenAPI does not show: the middleware in order, the error
  handlers, and every route in the order the app matches it, with its endpoint and the names of
  the dependencies that run before it (the sign-in and capability checks).

When a change to the API is intended, rewrite both files with
``UPDATE_API_SNAPSHOTS=1 make backend-test`` (or the same variable with ``pytest`` on this file)
and review the diff with the change. A refactor must leave both files unchanged.

The app is built with fixed settings so the snapshots do not depend on the machine's
environment: the build version is fixed and the optional public booking-site calendar is off.
"""

from __future__ import annotations

import json
import os
from collections.abc import Callable, Iterable, Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.routing import APIRoute

from property_rental.app import create_app
from property_rental.settings import Settings

SNAPSHOTS = Path(__file__).with_name("snapshots")
OPENAPI_SNAPSHOT = SNAPSHOTS / "openapi.json"
WIRING_SNAPSHOT = SNAPSHOTS / "app_wiring.txt"
UPDATE = os.environ.get("UPDATE_API_SNAPSHOTS") == "1"
HOW_TO_UPDATE = (
    "If this change to the API is intended, run `UPDATE_API_SNAPSHOTS=1 make backend-test` "
    "and review the snapshot diff with the change. A refactor must not change it."
)


def _app() -> FastAPI:
    settings = Settings(build_version="snapshot", short_stay_public_calendar=False)
    return create_app(settings, actor_resolver=lambda _: None)


def _name(value: object) -> str:
    target = getattr(value, "dependency", value)
    return str(getattr(target, "__name__", type(target).__name__))


def _dependency_names(dependencies: Iterable[Any]) -> Iterator[str]:
    for dependency in dependencies:
        if dependency.call is not None:
            yield _name(dependency.call)
        yield from _dependency_names(dependency.dependencies)


def _route_lines(routes: Iterable[Any], prefix: str, outer: tuple[str, ...]) -> Iterator[str]:
    for route in routes:
        context = getattr(route, "include_context", None)
        if context is not None:
            names = outer + tuple(_name(item) for item in context.dependencies)
            hidden = "" if context.include_in_schema else " [not in schema]"
            yield f"router prefix={prefix + context.prefix!r} deps={list(names)}{hidden}"
            yield from _route_lines(route.original_router.routes, prefix + context.prefix, names)
        elif isinstance(route, APIRoute):
            methods = ",".join(sorted(route.methods or ()))
            endpoint = f"{route.endpoint.__module__}.{route.endpoint.__name__}"
            own = [_name(item) for item in route.dependencies]
            params = sorted(set(_dependency_names(route.dependant.dependencies)))
            hidden = "" if route.include_in_schema else " [not in schema]"
            yield (
                f"  {methods} {prefix}{route.path} -> {endpoint} "
                f"router_deps={list(outer)} route_deps={own} param_deps={params}{hidden}"
            )
        else:
            path = getattr(route, "path", "?")
            yield f"  other {type(route).__name__} {prefix}{path}"


def _wiring(app: FastAPI) -> str:
    lines = ["[middleware] (outermost last, as added)"]
    for middleware in app.user_middleware:
        options = {key: _name(value) for key, value in sorted(middleware.kwargs.items())}
        lines.append(f"  {_name(middleware.cls)} {options}")
    lines.append("[error handlers] (exception -> handler)")
    handlers: dict[object, Callable[..., Any]] = dict(app.exception_handlers)
    for key in sorted(handlers, key=_key_name):
        lines.append(f"  {_key_name(key)} -> {_name(handlers[key])}")
    lines.append("[routes] (in the order the app matches them)")
    lines.extend(_route_lines(app.routes, "", ()))
    return "\n".join(lines) + "\n"


def _key_name(key: object) -> str:
    if isinstance(key, int):
        return f"status {key}"
    return f"{getattr(key, '__module__', '')}.{_name(key)}"


def _openapi(app: FastAPI) -> str:
    return json.dumps(app.openapi(), sort_keys=True, indent=1, ensure_ascii=False) + "\n"


def _check(snapshot: Path, actual: str) -> None:
    if UPDATE:
        snapshot.parent.mkdir(exist_ok=True)
        snapshot.write_text(actual, encoding="utf-8")
    assert snapshot.exists(), f"{snapshot.name} is missing. {HOW_TO_UPDATE}"
    expected = snapshot.read_text(encoding="utf-8")
    if actual != expected:
        changed = _first_difference(expected.splitlines(), actual.splitlines())
        raise AssertionError(f"{snapshot.name} differs from the app ({changed}). {HOW_TO_UPDATE}")


def _first_difference(expected: list[str], actual: list[str]) -> str:
    for number, (old, new) in enumerate(zip(expected, actual, strict=False), start=1):
        if old != new:
            return f"first change at line {number}: {old.strip()!r} became {new.strip()!r}"
    return f"{len(expected)} lines expected, {len(actual)} lines now"


def test_the_openapi_document_matches_its_snapshot() -> None:
    """Every path, parameter, body, answer and schema is as recorded."""
    _check(OPENAPI_SNAPSHOT, _openapi(_app()))


def test_the_app_wiring_matches_its_snapshot() -> None:
    """The middleware, the error handlers, and every route in match order with its checks."""
    _check(WIRING_SNAPSHOT, _wiring(_app()))


def test_the_snapshots_do_not_depend_on_the_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    """The two environment settings that change the API (the build version shown in the
    document and the optional public calendar route) do not reach the snapshots."""
    monkeypatch.delenv("APP_BUILD_VERSION", raising=False)
    monkeypatch.delenv("APP_SHORT_STAY_PUBLIC_CALENDAR", raising=False)
    plain = _app()
    before = (_openapi(plain), _wiring(plain))
    monkeypatch.setenv("APP_BUILD_VERSION", "some-release")
    monkeypatch.setenv("APP_SHORT_STAY_PUBLIC_CALENDAR", "true")
    changed = _app()
    assert (_openapi(changed), _wiring(changed)) == before
