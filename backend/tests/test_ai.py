"""AI assistance: grounded, validated, replaceable, and never required.

All tests use MockProvider: no network, no key. They check the rules the AI
layer must keep, whatever a model writes:
- an answer that states a value the recording does not contain is withheld;
- only steps up to the one explained are ever sent;
- search can only return real catalog entries;
- a view definition is drawn only if the recording supports it;
- with no key, or a failing provider, everything falls back to the rules.
"""
from __future__ import annotations

import asyncio
import inspect
import io
import json
import urllib.error
from pathlib import Path

import pytest

from app.ai import (AIService, AnthropicProvider, DisabledProvider, MockProvider, ProviderError,
                    RateLimiter, provider_from_env, step_facts, ungrounded, validate_view)
from app.catalog import Catalog
from app.explain import explain

ROOT = Path(__file__).resolve().parents[2]
CATALOG = Catalog.load()
FIXTURES = ROOT / "frontend" / "tests" / "fixtures"


def trace(name: str) -> dict:
    return json.loads((ROOT / "frontend" / "src" / "data" / "traces" / f"{name}.json").read_text(encoding="utf-8"))


class Now:
    """The service with its asynchronous methods run to the end, so a test reads top to bottom."""

    def __init__(self, provider) -> None:
        self._service = AIService(provider, CATALOG)

    def __getattr__(self, name):
        method = getattr(self._service, name)
        if not inspect.iscoroutinefunction(method):
            return method
        return lambda *args, **kwargs: asyncio.run(method(*args, **kwargs))


def service(*answers: str, fail: bool = False) -> tuple[Now, MockProvider]:
    provider = MockProvider(list(answers), fail=fail)
    return Now(provider), provider


# ------------------------------------------------------------- no AI at all

def test_without_a_key_ai_is_reported_unavailable():
    provider = provider_from_env()
    assert isinstance(provider, DisabledProvider)
    status = AIService(provider, CATALOG).status()
    assert status["available"] is False and "GROQ_API_KEY" in status["detail"]


def test_without_ai_every_feature_falls_back_or_says_so():
    ai = Now(DisabledProvider())
    found = ai.search("shortest path in a weighted graph")
    assert found["source"] == "rules" and found["results"][0]["id"] == "dijkstra"
    step = ai.explain_step(trace("bubble-sort"), 5)
    assert step["source"] == "rules" and step["rules"] == explain(trace("bubble-sort"), 5)
    assert ai.explain_code("python", "x = 1\n")["source"] == "none"
    assert ai.complexity("bubble-sort")["complexity"]["time"]["worst"] == "O(n²)"


def test_a_failing_provider_is_a_fallback_not_an_error():
    ai, _ = service(fail=True)
    assert ai.explain_step(trace("factorial"), 3)["source"] == "rules"
    assert ai.search("sort")["source"] == "rules"


def test_the_key_comes_from_the_environment_only(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test-123")
    monkeypatch.setenv("CODEFLOW_AI_MODEL", "some-model")
    provider = provider_from_env()
    assert isinstance(provider, AnthropicProvider)
    assert provider.model == "some-model"
    assert "sk-test-123" not in json.dumps(AIService(provider, CATALOG).status())


def test_the_anthropic_provider_sends_one_request_and_reads_the_text():
    seen = {}

    class Response(io.BytesIO):
        def __enter__(self): return self
        def __exit__(self, *a): return False

    def opener(request, timeout):
        seen["url"] = request.full_url
        seen["headers"] = dict(request.header_items())
        seen["body"] = json.loads(request.data)
        return Response(json.dumps({"content": [{"type": "text", "text": "Hello."}]}).encode())

    provider = AnthropicProvider(api_key="k", model="m", opener=opener)
    assert asyncio.run(provider.complete("sys", "hi", 50)) == "Hello."
    assert seen["url"] == "https://api.anthropic.com/v1/messages"
    assert seen["headers"]["X-api-key"] == "k"
    assert seen["body"]["model"] == "m" and seen["body"]["system"] == "sys"

    def broken(request, timeout):
        raise urllib.error.URLError("down")
    with pytest.raises(ProviderError):
        asyncio.run(AnthropicProvider(api_key="k", model="m", opener=broken).complete("s", "p", 10))


# ------------------------------------------------------------- grounding

def test_an_answer_with_an_invented_value_is_withheld():
    t = trace("bubble-sort")
    ai, _ = service("At this point total is 4182 and the list is sorted.")
    answer = ai.explain_step(t, 4)
    assert answer["source"] == "rules"
    assert "withheld" in answer["note"] and "4182" not in answer["note"]  # nor is the learner shown it here
    assert answer["rules"] == explain(t, 4)


def test_an_answer_using_only_recorded_values_is_shown():
    t = trace("factorial")
    facts = step_facts(t, 6)
    value = next(iter(facts["variables_now"].values()))
    ai, _ = service(f"The function was called again, and its parameter is now {value}.")
    answer = ai.explain_step(t, 6)
    assert answer["source"] == "ai" and value in answer["text"]


def test_only_the_steps_up_to_the_one_explained_are_sent():
    t = trace("sum-list")
    ai, provider = service("Fine.")
    ai.explain_step(t, 2)
    _, prompt = provider.prompts[0]
    final_output = t["steps"][-1]["stdout"].strip()
    assert final_output and final_output not in prompt, "later output must never reach the model"


def test_ungrounded_finds_numbers_and_quoted_values():
    facts = '{"x": "7", "nums": "[3, 1]"}'
    assert ungrounded("x is 7 and nums is [3, 1].", facts) == []
    assert ungrounded("x is 8.", facts) == ["8"]
    assert ungrounded("It will print `[1, 3]` later.", facts) == ["[1, 3]"]


def test_error_explanations_are_grounded_too():
    t = json.loads((FIXTURES / "lang" / "js-error.json").read_text(encoding="utf-8"))
    ai, provider = service("missing is null, so reading .length fails; check it is set before line 7.")
    answer = ai.explain_error(t)
    assert answer["source"] == "ai"
    assert "TypeError" in provider.prompts[0][1]
    ai2, _ = service("It fails because missing is 42.")
    assert ai2.explain_error(t)["source"] == "rules"


def test_code_explanations_may_not_state_outputs():
    ai, _ = service("This sorts the list; it prints 12345.")
    assert ai.explain_code("python", "nums = [3, 1]\nnums.sort()\nprint(nums)\n")["source"] == "none"
    ai2, _ = service("This sorts the list in place and prints it.")
    assert ai2.explain_code("python", "nums = [3, 1]\nnums.sort()\nprint(nums)\n")["source"] == "ai"


def test_complexity_answers_must_match_the_catalog():
    ai, _ = service("Bubble sort is O(n log n) on average.")
    assert ai.complexity("bubble-sort")["text"] == ""
    ai2, _ = service("Two nested loops over the list give O(n²) in the worst case; it needs O(1) extra space.")
    assert ai2.complexity("bubble-sort")["source"] == "ai"


# ------------------------------------------------------------------ search

def test_ai_search_can_only_return_real_entries():
    ai, _ = service('{"ids": ["dijkstra", "made-up-algorithm", "bfs"], "why": "Weighted paths."}')
    found = ai.search("cheapest route between towns")
    assert found["source"] == "ai"
    assert [r["id"] for r in found["results"]] == ["dijkstra", "bfs"]
    assert "Ignored 1" in found["note"]


def test_unreadable_ai_search_falls_back_to_keywords():
    ai, _ = service("Dijkstra, probably.")
    assert ai.search("shortest path weighted graph")["source"] == "rules"


# ------------------------------------------------------------ view definitions

def test_a_view_is_accepted_only_if_the_recording_supports_it():
    t = trace("binary-search")
    ok, problems = validate_view({"kind": "array", "variable": "numbers", "pointers": ["low", "mid", "high", "target"],
                                  "range": ["low", "high"], "title": "Search"}, t)
    assert ok == {"kind": "array", "variable": "numbers", "pointers": ["low", "mid", "high", "target"],
                  "range": ["low", "high"], "title": "Search"}
    assert problems == []
    bad, why = validate_view({"kind": "array", "variable": "nope"}, t)
    assert bad is None and "no variable" in why[0]
    none, why = validate_view({"kind": "3d-hologram", "variable": "numbers"}, t)
    assert none is None and "cannot draw" in why[0]
    partial, why = validate_view({"kind": "array", "variable": "numbers", "pointers": ["low", "found"]}, t)
    assert partial["pointers"] == ["low"] and why


def test_suggest_view_reports_what_cannot_be_drawn():
    ai, _ = service('{"kind": "array", "variable": "ghost", "pointers": []}')
    result = ai.suggest_view(trace("bubble-sort"))
    assert result["definition"] is None and result["problems"]


# ------------------------------------------------------------------- tutor

def test_tutor_answers_are_grounded_in_the_entry():
    ai, provider = service("Quick sort picks a pivot and partitions around it; on average that is O(n log n).")
    answer = ai.tutor("quick-sort", "How does it work?")
    assert answer["source"] == "ai"
    assert "partition" in provider.prompts[0][1]
    ai2, _ = service("It prints 99 at the end.")
    assert ai2.tutor("quick-sort", "What does it print?")["source"] == "none"


def test_rate_limit():
    limiter = RateLimiter(limit=2, window=60)
    assert limiter.allow() and limiter.allow() and not limiter.allow()
