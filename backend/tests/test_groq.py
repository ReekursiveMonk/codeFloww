"""Groq: the official SDK against a stubbed network, and questions about a run.

Nothing here opens a connection. The real AsyncGroq client is used with an
httpx transport that answers from the test, so what is checked is the SDK's own
request and its own exceptions, not an imitation of them.
"""
from __future__ import annotations

import asyncio
import json
import logging
import subprocess
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient
from groq import AsyncGroq

import app.main as main
from app.ai import AIService, false_claims, run_history, step_facts
from app.ai_providers import (GROQ_MODEL_DEFAULT, AnthropicProvider, DisabledProvider, GroqProvider, MockProvider,
                              ProviderError, provider_from_env)
from app.catalog import Catalog
from app.config import ai_environment
from app.explain import explain

ROOT = Path(__file__).resolve().parents[2]
KEY = "gsk_test_never_a_real_key"


def trace(name: str) -> dict:
    return json.loads((ROOT / "frontend" / "src" / "data" / "traces" / f"{name}.json").read_text(encoding="utf-8"))


def reply(text: str | None, finish: str = "stop") -> httpx.Response:
    return httpx.Response(200, json={
        "id": "c1", "object": "chat.completion", "created": 1, "model": GROQ_MODEL_DEFAULT,
        "choices": [{"index": 0, "finish_reason": finish, "message": {"role": "assistant", "content": text}}],
    })


def refusal(status: int, **headers: str) -> httpx.Response:
    # What a service says can quote the request; it must not travel any further.
    return httpx.Response(status, headers=headers, json={"error": {"message": f"SECRET DETAIL about {KEY}"}})


def groq(*answers, model: str = GROQ_MODEL_DEFAULT, timeout: float = 5.0):
    """A provider whose network answers with these, in order, and the requests it was sent."""
    sent: list[httpx.Request] = []
    queue = list(answers)

    async def handle(request: httpx.Request) -> httpx.Response:
        sent.append(request)
        answer = queue.pop(0)
        if callable(answer):
            return await answer(request)
        if isinstance(answer, Exception):
            raise answer
        return answer

    client = AsyncGroq(api_key=KEY, max_retries=0, http_client=httpx.AsyncClient(transport=httpx.MockTransport(handle)))
    return GroqProvider(api_key=KEY, model=model, timeout=timeout, client=client, retry_pause=0), sent


def complete(provider, tokens: int = 100) -> str:
    async def go() -> str:
        try:
            return await provider.complete("the rules", "the question", tokens)
        finally:
            await provider.close()
    return asyncio.run(go())


def problem(*answers, **options) -> tuple[str, GroqProvider, list]:
    provider, sent = groq(*answers, **options)
    with pytest.raises(ProviderError) as caught:
        complete(provider)
    assert KEY not in str(caught.value) and "SECRET" not in str(caught.value)
    return str(caught.value), provider, sent


# ------------------------------------------------------------- the request

def test_one_request_goes_to_groq_with_the_key_in_its_header_only():
    provider, sent = groq(reply("Hello."))
    assert complete(provider) == "Hello."
    assert len(sent) == 1
    assert str(sent[0].url) == "https://api.groq.com/openai/v1/chat/completions"
    assert sent[0].headers["authorization"] == f"Bearer {KEY}"
    assert KEY not in sent[0].content.decode()
    body = json.loads(sent[0].content)
    assert body["model"] == GROQ_MODEL_DEFAULT
    assert [m["role"] for m in body["messages"]] == ["system", "user"]


def test_reasoning_options_are_sent_only_to_models_that_have_them():
    provider, sent = groq(reply("ok"))
    complete(provider, tokens=300)
    body = json.loads(sent[0].content)
    assert body["reasoning_effort"] == "low" and body["include_reasoning"] is False
    assert body["max_completion_tokens"] > 300, "thinking uses the same allowance as the answer"
    provider, sent = groq(reply("ok"), model="some/other-model")
    complete(provider, tokens=300)
    body = json.loads(sent[0].content)
    assert "reasoning_effort" not in body and "include_reasoning" not in body
    assert body["max_completion_tokens"] == 300


def test_an_answer_that_was_cut_off_ends_at_a_whole_sentence():
    provider, _ = groq(reply("The loop adds each number. Then it pri", finish="length"))
    assert complete(provider) == "The loop adds each number."


# ------------------------------------------------------------- failures

def test_an_invalid_key_is_reported_once_and_not_tried_again():
    message, provider, sent = problem(refusal(401))
    assert "GROQ_API_KEY" in message
    available, detail = provider.available()
    assert available is False and "GROQ_API_KEY" in detail
    with pytest.raises(ProviderError):
        asyncio.run(provider.complete("s", "p", 10))
    assert len(sent) == 1


@pytest.mark.parametrize("header, expected", [
    ("7", "7 seconds"), ("1", "1 second."), ("7.2", "8 seconds"), ("600", "10 minutes"), ("20000", "6 hours"), (None, "in a minute"),
])
def test_a_rate_limit_says_how_long_to_wait_and_does_not_retry(header, expected):
    message, provider, sent = problem(refusal(429, **({"retry-after": header} if header else {})))
    assert "limit" in message and expected in message
    assert len(sent) == 1
    assert provider.available()[0] is True, "a limit passes; AI is not switched off"


@pytest.mark.parametrize("status, expected", [
    (400, "HTTP 400"), (403, "GROQ_MODEL"), (404, "GROQ_MODEL"), (413, "shorter program"), (422, "HTTP 422"),
])
def test_other_refusals_say_what_to_do(status, expected):
    message, _, sent = problem(refusal(status))
    assert expected in message and len(sent) == 1


def test_a_server_error_is_tried_once_more():
    provider, sent = groq(refusal(503), reply("Back."))
    assert complete(provider) == "Back." and len(sent) == 2
    message, _, sent = problem(refusal(500), refusal(502))
    assert "could not be reached" in message and len(sent) == 2


def test_no_connection_is_tried_once_more_then_reported():
    message, _, sent = problem(httpx.ConnectError("down"), httpx.ConnectError("down"))
    assert "could not be reached" in message and len(sent) == 2


def test_a_slow_answer_is_given_up_on():
    async def slow(request):
        await asyncio.sleep(5)
    message, _, _ = problem(slow, timeout=0.05)
    assert "in time" in message
    message, _, sent = problem(httpx.ReadTimeout("slow"))
    assert "in time" in message and len(sent) == 1


@pytest.mark.parametrize("answer", [reply(""), reply(None), reply("   "),
                                    httpx.Response(200, json={"id": "c", "object": "chat.completion", "created": 1, "model": "m", "choices": []})])
def test_an_empty_answer_is_a_failure_not_a_blank_explanation(answer):
    message, _, _ = problem(answer)
    assert "empty" in message


def test_the_log_names_the_status_and_nothing_else(caplog):
    with caplog.at_level(logging.DEBUG, logger="codeflow.ai"):
        problem(refusal(401))
    assert "401" in caplog.text
    ours = [r.getMessage() for r in caplog.records if r.name == "codeflow.ai"]
    assert ours and not any(KEY in m or "SECRET" in m for m in ours)


# ------------------------------------------------------------- configuration

def test_groq_is_chosen_from_the_environment():
    provider = provider_from_env({"GROQ_API_KEY": f" {KEY} ", "GROQ_MODEL": "some/model", "CODEFLOW_AI_TIMEOUT": "9"})
    assert isinstance(provider, GroqProvider)
    assert (provider.api_key, provider.model, provider.timeout) == (KEY, "some/model", 9.0)
    assert KEY not in repr(provider)
    assert provider_from_env({"GROQ_API_KEY": KEY}).model == GROQ_MODEL_DEFAULT


@pytest.mark.parametrize("env", [{}, {"GROQ_API_KEY": ""}, {"GROQ_API_KEY": "   "}, {"GROQ_MODEL": "x"},
                                 {"CODEFLOW_AI_PROVIDER": "groq"}, {"CODEFLOW_AI_PROVIDER": "groq", "ANTHROPIC_API_KEY": "k"}])
def test_a_missing_groq_key_disables_ai_and_says_what_to_do(env):
    provider = provider_from_env(env)
    assert isinstance(provider, DisabledProvider)
    assert "GROQ_API_KEY" in provider.available()[1] and "backend/.env" in provider.available()[1]


def test_a_badly_pasted_key_is_caught_before_it_is_sent():
    provider = provider_from_env({"GROQ_API_KEY": "gsk abc"})
    assert isinstance(provider, DisabledProvider)
    assert "gsk" not in provider.available()[1]


def test_the_older_provider_and_the_off_switch_still_work():
    both = {"GROQ_API_KEY": KEY, "ANTHROPIC_API_KEY": "k"}
    assert isinstance(provider_from_env(both), GroqProvider)
    assert isinstance(provider_from_env({"ANTHROPIC_API_KEY": "k"}), AnthropicProvider)
    assert isinstance(provider_from_env({**both, "CODEFLOW_AI_PROVIDER": "anthropic"}), AnthropicProvider)
    assert "switched off" in provider_from_env({**both, "CODEFLOW_AI_PROVIDER": "none"}).available()[1]


@pytest.mark.parametrize("raw, expected", [("nonsense", 20.0), ("nan", 20.0), ("inf", 20.0), ("0", 3.0), ("500", 28.0)])
def test_the_timeout_stays_below_the_browsers(raw, expected):
    assert provider_from_env({"GROQ_API_KEY": KEY, "CODEFLOW_AI_TIMEOUT": raw}).timeout == expected


def test_the_env_file_is_read_but_never_put_into_the_process_environment(tmp_path, monkeypatch):
    import os
    file = tmp_path / ".env"
    file.write_text(f"GROQ_API_KEY={KEY}\nGROQ_MODEL=from/file\n", encoding="utf-8-sig")  # as Notepad may save it
    monkeypatch.setenv("CODEFLOW_ENV_FILE", str(file))
    monkeypatch.setenv("GROQ_API_KEY", "")  # set but blank must not hide the file
    env = ai_environment()
    assert env["GROQ_API_KEY"] == KEY and env["GROQ_MODEL"] == "from/file"
    assert KEY not in os.environ.values(), "docker is started with this environment"
    monkeypatch.setenv("GROQ_MODEL", "from/shell")
    assert ai_environment()["GROQ_MODEL"] == "from/shell"


def test_an_unreadable_env_file_leaves_codeflow_working(tmp_path, monkeypatch):
    file = tmp_path / ".env"
    file.write_bytes(f"GROQ_API_KEY={KEY}\n".encode("utf-16"))  # PowerShell's > writes this
    monkeypatch.setenv("CODEFLOW_ENV_FILE", str(file))
    assert isinstance(provider_from_env(ai_environment()), DisabledProvider)


# ------------------------------------------------------------- secrets

def test_no_key_can_reach_git_or_the_frontend():
    ignored = (ROOT / ".gitignore").read_text(encoding="utf-8").splitlines()
    assert ".env" in ignored and "!.env.example" in ignored
    example = (ROOT / "backend" / ".env.example").read_text(encoding="utf-8")
    assert "\nGROQ_API_KEY=\n" in example, "the example must never hold a key"
    for file in [*(ROOT / "frontend" / "src").rglob("*.ts*"), ROOT / "frontend" / "vite.config.ts", ROOT / "frontend" / "index.html"]:
        text = file.read_text(encoding="utf-8")
        assert "GROQ_API_KEY" not in text and "api.groq.com" not in text and "gsk_" not in text, file


def test_git_ignores_the_real_env_file():
    try:
        done = subprocess.run(["git", "check-ignore", "-q", "backend/.env"], cwd=ROOT, capture_output=True)
        tracked = subprocess.run(["git", "ls-files", "backend/.env", ".env", "frontend/.env"], cwd=ROOT, capture_output=True, text=True)
    except FileNotFoundError:
        pytest.skip("git is not installed")
    if done.returncode == 128:
        pytest.skip("this copy is not a git repository")
    assert done.returncode == 0 and tracked.stdout == ""


# ------------------------------------------------------------- what the AI is told

def test_the_history_says_what_each_line_did_and_nothing_later():
    t = trace("sum-list")
    history = run_history(t, 6)
    assert "step 7:" in history["what_each_step_did"] and "step 8:" not in history["what_each_step_did"]
    assert history["the_program_has_finished"] is False
    end = run_history(t, len(t["steps"]) - 1, limit=50_000)
    assert end["the_program_has_finished"] is True
    assert t["steps"][-1]["stdout"].strip() in end["what_each_step_did"]
    ran = sum(1 for step in t["steps"][:-1] if step["event"] == "line")
    assert sum(end["times_each_line_has_run"].values()) == ran


@pytest.mark.parametrize("name", sorted(p.stem for p in (ROOT / "frontend" / "src" / "data" / "traces").glob("*.json")))
def test_the_history_stays_small_and_says_what_it_left_out(name):
    t = trace(name)
    last = len(t["steps"]) - 1
    text = run_history(t, last, limit=1500)["what_each_step_did"]
    assert len(text) < 3000
    listed = sum(line.startswith("step ") for line in text.splitlines())
    left_out = [int(line[1:].split()[0]) for line in text.splitlines() if "steps in between" in line]
    assert listed + sum(left_out) == last


def test_a_large_run_still_fits_a_small_token_allowance():
    padding = "y" * 400
    big = {"traceVersion": 1, "language": "python", "source": "x = 1\n" * 3000, "structure": {"loops": [], "branches": [], "subscripts": []}, "status": "truncated", "steps": [
        {"event": "line", "line": n % 9 + 1, "stdout": "", "heap": {},
         "frames": [{"id": 0, "name": "<module>", "line": 1, "locals": [
             {"name": f"variable_{i}", "value": {"k": "prim", "t": "str", "v": f"'{n}{padding}'"}} for i in range(40)]}]}
        for n in range(1000)]}
    provider = MockProvider(["Fine."])
    asyncio.run(AIService(provider, Catalog.load()).ask(big, 999, "What happened?"))
    system, prompt = provider.prompts[0]
    assert len(system) + len(prompt) < 20_000, "about 6,000 tokens, under Groq's free 8,000 a minute"


# ------------------------------------------------------------- questions about a run

def ask(answer: str, name: str = "sum-list", index: int | None = None, question: str = "Why?") -> tuple[dict, MockProvider]:
    t = trace(name)
    provider = MockProvider([answer])
    at = len(t["steps"]) - 1 if index is None else index
    return asyncio.run(AIService(provider, Catalog.load()).ask(t, at, question)), provider


def test_a_question_is_sent_with_the_code_the_language_and_the_recording():
    t = trace("sum-list")
    answer, provider = ask("It adds each number in turn.", index=5, question="What does the loop do?")
    prompt = provider.prompts[0][1]
    assert answer["source"] == "ai" and "step 6" in answer["note"]
    assert t["source"].strip() in prompt and "Python" in prompt and "What does the loop do?" in prompt
    for name, value in step_facts(t, 5)["variables_now"].items():
        assert json.dumps(name) in prompt and json.dumps(value, ensure_ascii=False)[1:-1] in prompt
    assert t["steps"][-1]["stdout"].strip() not in prompt


def test_a_value_the_variable_never_had_is_withheld_even_if_it_is_a_small_number():
    t = trace("factorial")
    last = len(t["steps"]) - 1
    # 0 occurs nowhere for n in factorial(…): n stops at 1.
    assert false_claims("At the end `n` is 0.", t, last) == ["n = 0"]
    answer, _ = ask("At the end `n` is 0, so it stops.", name="factorial")
    assert answer["source"] == "rules" and "withheld" in answer["note"] and answer["text"] == ""


@pytest.mark.parametrize("text", [
    "`n` is 1 less than before.", "`n` is 0 or more.", "n is 1 of the parameters.", "Then n becomes 1.", "`n` = 1 now.",
    "n is checked against 1.", "The size is 0 here.",
])
def test_true_or_unrelated_sentences_are_not_claims(text):
    t = trace("factorial")
    assert false_claims(text, t, len(t["steps"]) - 1) == []


RECORDINGS = sorted([*(ROOT / "frontend" / "src" / "data" / "traces").glob("*.json"),
                     *(ROOT / "frontend" / "public" / "manim").glob("*/trace.json"),
                     *(ROOT / "frontend" / "tests" / "fixtures").rglob("*.json")])


@pytest.mark.parametrize("path", RECORDINGS, ids=lambda p: f"{p.parent.name}/{p.stem}")
def test_no_true_sentence_is_ever_called_false(path):
    """The rules read their sentences off the recording, so every one of them has to pass."""
    t = json.loads(path.read_text(encoding="utf-8"))
    if "steps" not in t:
        pytest.skip("not a recording")
    for index in range(len(t["steps"])):
        said = explain(t, index)
        for sentence in [said["title"], *said["details"]]:
            assert false_claims(sentence, t, index) == [], f"step {index + 1}: {sentence}"


@pytest.mark.parametrize("text", ["`n` = 9", "`n = 9`", "n=9", "`n` is `9`", "`n` was 9.", "the value of n is now 9,",
                                  "`n` is '9x'", "`n` holds [9]"])
def test_an_invented_value_is_caught_however_it_is_written(text):
    t = trace("factorial")
    assert false_claims(text, t, len(t["steps"]) - 1)


def test_a_value_from_a_later_step_counts_as_invented():
    t = trace("sum-list")
    final = next(v for v in t["steps"][-1]["frames"][-1]["locals"] if v["name"] == "total")["value"]["v"]
    assert false_claims(f"`total` is {final}.", t, len(t["steps"]) - 1) == []
    assert false_claims(f"`total` is {final}.", t, 3) == [f"total = {final}"]


def test_a_question_without_ai_is_answered_from_the_recording():
    t = trace("sum-list")
    answer = asyncio.run(AIService(DisabledProvider(), Catalog.load()).ask(t, 4, "Why?"))
    assert answer["source"] == "rules" and answer["rules"] and "GROQ_API_KEY" in answer["note"]


# ------------------------------------------------------------- over HTTP

@pytest.fixture
def api(monkeypatch):
    def use(provider) -> TestClient:
        monkeypatch.setattr(main, "ai", AIService(provider, main.catalog))
        return TestClient(main.app)
    return use


def test_the_whole_path_from_request_to_groq_and_back(api):
    provider, sent = groq(reply("The loop visits each number and adds it."))
    client = api(provider)
    body = client.post("/api/ai/ask", json={"trace": trace("sum-list"), "stepIndex": 4, "question": "What is this doing?"}).json()
    assert body["source"] == "ai" and body["provider"] == "groq" and body["model"] == GROQ_MODEL_DEFAULT
    assert "What is this doing?" in json.loads(sent[0].content)["messages"][1]["content"]
    assert KEY not in json.dumps(body) and KEY not in client.get("/api/ai/status").text


@pytest.mark.parametrize("path, body", [
    ("search", {"query": "sort"}),
    ("explain-code", {"language": "Python", "source": "x = 1\n"}),
    ("tutor", {"algorithmId": "quick-sort", "question": "Why?"}),
    ("complexity", {"algorithmId": "bubble-sort"}),
])
def test_every_ai_route_survives_a_provider_that_fails(api, path, body):
    provider, _ = groq(refusal(429))
    response = api(provider).post(f"/api/ai/{path}", json=body)
    assert response.status_code == 200 and "limit" in response.json()["note"]


def test_bad_questions_are_refused_before_any_ai_call(api):
    provider, sent = groq()
    client = api(provider)
    t = trace("sum-list")
    assert client.post("/api/ai/ask", json={"trace": t, "stepIndex": 9999, "question": "x"}).status_code == 400
    assert client.post("/api/ai/ask", json={"trace": {"traceVersion": 1}, "stepIndex": 0, "question": "x"}).status_code == 400
    assert client.post("/api/ai/ask", json={"trace": t, "stepIndex": 0, "question": "x" * 601}).status_code == 422
    assert client.post("/api/ai/ask", json={"trace": t, "stepIndex": 0, "question": "  "}).json()["source"] == "none"
    assert sent == []


def test_the_rules_endpoint_never_uses_ai(api):
    provider, sent = groq()
    body = api(provider).post("/api/explain", json={"trace": trace("sum-list"), "stepIndex": 3}).json()
    assert body["source"] == "rules" and body["explanations"] and sent == []
