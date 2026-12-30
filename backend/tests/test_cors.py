"""Which browser origins may call the API.

The frontend's local dev servers must be allowed under every name a browser
uses for this machine and on every port Vite picks; anything else, including
look-alikes, must be refused; and a deployment's own list must replace the
defaults exactly, never as a wildcard.

The app is called in-process through ASGI, so these tests need FastAPI but not
an HTTP client or a running server.
"""
from __future__ import annotations

import logging

import pytest

pytest.importorskip("fastapi")
anyio = pytest.importorskip("anyio")

from fastapi import FastAPI  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402

from app import main  # noqa: E402
from app.config import DEV_ORIGINS, Limits, Settings, parse_origins  # noqa: E402


def call(app, method: str, path: str, headers: dict[str, str]) -> tuple[int, dict[str, str]]:
    scope = {
        "type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": method,
        "scheme": "http", "path": path, "raw_path": path.encode(), "query_string": b"", "root_path": "",
        "headers": [(k.lower().encode(), v.encode()) for k, v in headers.items()],
        "client": ("127.0.0.1", 50000), "server": ("127.0.0.1", 8000),
    }
    result: dict = {}

    async def run() -> None:
        delivered = False

        async def receive():
            nonlocal delivered
            if not delivered:
                delivered = True
                return {"type": "http.request", "body": b"", "more_body": False}
            await anyio.sleep(3600)

        async def send(message):
            if message["type"] == "http.response.start":
                result["status"] = message["status"]
                result["headers"] = {k.decode().lower(): v.decode() for k, v in message["headers"]}

        await app(scope, receive, send)

    anyio.run(run)
    return result["status"], result["headers"]


def allowed_origin(app, origin: str) -> str | None:
    status, headers = call(app, "GET", "/api/languages", {"Origin": origin})
    assert status == 200
    return headers.get("access-control-allow-origin")


def preflight(app, origin: str) -> tuple[int, dict[str, str]]:
    return call(app, "OPTIONS", "/api/execute", {
        "Origin": origin, "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
    })


ALLOWED = [
    "http://localhost:5173", "http://127.0.0.1:5173", "http://[::1]:5173",
    "http://localhost:5174", "http://127.0.0.1:5175", "http://localhost:5179",
    "http://localhost:4173", "http://127.0.0.1:4173",
]
REFUSED = [
    "http://localhost:3000", "http://localhost:8000", "http://localhost:5180",
    "https://localhost:5173",                 # a different scheme is a different origin
    "http://localhost:5173.evil.example",     # look-alike host
    "http://evil.example", "https://codeflow.example.org",
    "http://192.168.1.20:5173",               # another machine on the network
    "null",                                   # file:// pages and sandboxed frames
]


@pytest.mark.parametrize("origin", ALLOWED)
def test_local_dev_origins_are_allowed(origin):
    assert allowed_origin(main.app, origin) == origin
    status, headers = preflight(main.app, origin)
    assert status == 200 and headers["access-control-allow-origin"] == origin
    assert "POST" in headers["access-control-allow-methods"]


@pytest.mark.parametrize("origin", REFUSED)
def test_other_origins_are_refused(origin):
    assert allowed_origin(main.app, origin) is None
    status, headers = preflight(main.app, origin)
    assert status == 400 and "access-control-allow-origin" not in headers


def test_the_defaults_are_an_exact_list_without_wildcards():
    assert Settings(limits=Limits()).cors_origins == DEV_ORIGINS
    assert all("*" not in o and o.startswith("http://") for o in DEV_ORIGINS)
    options = main.cors_options(Settings(limits=Limits()))
    assert options["allow_origins"] == list(DEV_ORIGINS)
    assert options.get("allow_origin_regex") is None
    assert options.get("allow_credentials", False) is False


def test_a_refused_origin_is_named_once_in_the_server_log(caplog):
    with caplog.at_level(logging.WARNING, logger="codeflow.cors"):
        allowed_origin(main.app, "http://localhost:3999")
        allowed_origin(main.app, "http://localhost:3999")
        allowed_origin(main.app, "http://localhost:5173")
    refusals = [r.getMessage() for r in caplog.records if "Refused" in r.getMessage()]
    assert len(refusals) == 1 and "http://localhost:3999" in refusals[0]


def test_a_deployment_list_replaces_the_defaults_exactly(monkeypatch):
    monkeypatch.setenv("CODEFLOW_CORS_ORIGINS", " https://codeflow.example.org/ , https://www.codeflow.example.org,*")
    settings = Settings.from_env()
    assert settings.cors_origins == ("https://codeflow.example.org", "https://www.codeflow.example.org")
    deployed = FastAPI()
    deployed.add_middleware(CORSMiddleware, **main.cors_options(settings))
    deployed.get("/api/languages")(lambda: {"languages": []})
    assert allowed_origin(deployed, "https://codeflow.example.org") == "https://codeflow.example.org"
    for origin in ("http://localhost:5173", "http://evil.example", "https://codeflow.example.org.evil.example"):
        assert allowed_origin(deployed, origin) is None, origin


def test_wildcards_are_never_honoured_and_blank_keeps_the_defaults(monkeypatch):
    assert parse_origins("*") == ()
    assert parse_origins("https://*.example.org, http://localhost:5173/") == ("http://localhost:5173",)
    monkeypatch.setenv("CODEFLOW_CORS_ORIGINS", "*")
    assert Settings.from_env().cors_origins == ()       # refused, so no browser origin at all
    monkeypatch.setenv("CODEFLOW_CORS_ORIGINS", "  ")
    assert Settings.from_env().cors_origins == DEV_ORIGINS
    monkeypatch.delenv("CODEFLOW_CORS_ORIGINS")
    assert Settings.from_env().cors_origins == DEV_ORIGINS
