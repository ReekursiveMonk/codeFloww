"""A throwaway HTTP server for frontend integration tests. NOT PART OF THE APP.

Why this exists: the real API is FastAPI + Docker. Neither is available in the
environment where these tests run, and "the frontend talks to the backend
correctly" cannot be demonstrated by asserting it. This serves the REAL
ExecutionService — the same validation, the same status mapping, the same
explanations — over a minimal HTTP shim, with the sandbox replaced by a plain
subprocess.

    THE SANDBOX HERE IS NOT A SANDBOX.

It runs the submitted program as a child process of the test runner, with the
runner's own rlimits and nothing else: no container, no network isolation, no
filesystem protection. It is deliberately placed in tests/ and deliberately NOT
importable as an app sandbox, so there is no unsafe execution path in the
shipped backend. Never serve this to anyone.
"""
from __future__ import annotations

import json
import subprocess
import sys
import threading
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # so `app` imports when run directly

from app.config import Limits, Settings
from app.models import ExecuteRequest, ExplainRequest
from app.sandbox.base import Availability, Job, SandboxOutcome
from app.service import ExecutionService, http_status_for
from app.trace_schema import TraceInvalid

RUNNER = Path(__file__).resolve().parents[1] / "app" / "sandbox" / "runner.py"


@dataclass
class SubprocessSandbox:
    """Runs the real runner as a child process. Test fixture only."""

    settings: Settings
    available: bool = True

    def availability(self) -> Availability:
        if not self.available:
            return Availability(False, "test", "The test sandbox is switched off.")
        return Availability(True, "test", "Test subprocess sandbox (not isolated).")

    def run(self, job: Job) -> SandboxOutcome:
        if not self.available:
            return SandboxOutcome(kind="unavailable", detail="The test sandbox is switched off.")
        try:
            done = subprocess.run(
                [sys.executable, "-I", "-B", str(RUNNER)],
                input=json.dumps(job.to_payload()), capture_output=True,
                text=True, encoding="utf-8", errors="replace",
                timeout=job.wall_clock_seconds + self.settings.limits.kill_grace_seconds,
            )
        except subprocess.TimeoutExpired:
            return SandboxOutcome(kind="timeout", detail="no result in time")
        try:
            return SandboxOutcome(kind="completed", payload=json.loads(done.stdout),
                                  stderr=done.stderr[-1000:], exit_code=done.returncode)
        except json.JSONDecodeError:
            return SandboxOutcome(kind="sandbox_error", stderr=done.stderr[-1000:],
                                  detail="the runner returned no result")


def make_handler(service: ExecutionService):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, *args):  # keep the test output readable
            pass

        def _send(self, code: int, body: dict) -> None:
            raw = json.dumps(body).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.end_headers()
            self.wfile.write(raw)

        def do_OPTIONS(self):
            # A 204 carries no body, so it cannot go through _send without
            # breaking framing on a keep-alive connection.
            self.send_response(204)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Max-Age", "600")
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_GET(self):
            if self.path == "/api/health":
                self._send(200, service.health().model_dump(by_alias=True))
            elif self.path == "/api/languages":
                self._send(200, service.languages().model_dump(by_alias=True))
            else:
                self._send(404, {"detail": "not found"})

        def do_POST(self):
            length = int(self.headers.get("Content-Length") or 0)
            try:
                body = json.loads(self.rfile.read(length) or b"{}")
            except json.JSONDecodeError:
                self._send(400, {"detail": "invalid JSON"})
                return
            if self.path == "/api/execute":
                result = service.execute(ExecuteRequest.model_validate(body))
                self._send(http_status_for(result.status), result.model_dump(by_alias=True))
            elif self.path == "/api/explain":
                try:
                    result = service.explain(ExplainRequest.model_validate(body))
                except TraceInvalid as problem:
                    self._send(400, {"detail": f"Invalid execution trace: {problem}"})
                    return
                self._send(200, result.model_dump(by_alias=True))
            else:
                self._send(404, {"detail": "not found"})

    return Handler


class TestBackend:
    """Starts the shim on a free port for the duration of a test."""

    def __init__(self, settings: Settings | None = None) -> None:
        self.settings = settings or Settings(limits=Limits())
        self.sandbox = SubprocessSandbox(self.settings)
        self.service = ExecutionService(self.sandbox, self.settings)
        self._server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(self.service))
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)

    @property
    def url(self) -> str:
        host, port = self._server.server_address[:2]
        return f"http://{host}:{port}"

    def __enter__(self) -> "TestBackend":
        self._thread.start()
        return self

    def __exit__(self, *exc) -> None:
        self._server.shutdown()
        self._server.server_close()
        self._thread.join(timeout=5)


if __name__ == "__main__":
    # Used by the browser integration test, which needs a fixed port.
    import os

    settings = Settings(limits=Limits())
    port = int(os.environ.get("PORT", "8111"))
    service = ExecutionService(SubprocessSandbox(settings), settings)
    server = ThreadingHTTPServer(("127.0.0.1", port), make_handler(service))
    print(f"test backend on http://127.0.0.1:{port}", flush=True)
    server.serve_forever()
