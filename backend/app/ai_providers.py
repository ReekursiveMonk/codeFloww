"""The models that can answer for ai.py, behind one small interface.

GroqProvider (the official SDK, asynchronous) is the one to configure;
AnthropicProvider is the older alternative; MockProvider is for tests and
DisabledProvider says why there is no AI.

A provider either returns text or raises ProviderError with a sentence a
learner can read. Whatever a service or an SDK says about a failure stays
here: it can quote the request, so it is neither shown nor logged.
"""
from __future__ import annotations

import asyncio
import json
import logging
import math
import os
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from typing import Any, Callable, Mapping, Protocol

log = logging.getLogger("codeflow.ai")

GROQ_MODEL_DEFAULT = "openai/gpt-oss-120b"
ANTHROPIC_MODEL_DEFAULT = "claude-sonnet-5-5"
# The browser gives up after 30 seconds (frontend/src/data/api.ts). The backend
# has to give up first, or the learner never sees the reason.
TIMEOUT_DEFAULT, TIMEOUT_MIN, TIMEOUT_MAX = 20.0, 3.0, 28.0

NO_KEY = ("No AI key is configured. Put GROQ_API_KEY in backend/.env and restart the backend "
          "(backend/.env.example shows how).")


class ProviderError(RuntimeError):
    """The AI provider could not answer. Callers fall back to the rules."""


class AIProvider(Protocol):
    name: str
    model: str

    def available(self) -> tuple[bool, str]: ...

    async def complete(self, system: str, prompt: str, max_tokens: int) -> str: ...

    async def close(self) -> None: ...


@dataclass
class DisabledProvider:
    reason: str = NO_KEY
    name: str = "none"
    model: str = ""

    def available(self) -> tuple[bool, str]:
        return False, self.reason

    async def complete(self, system: str, prompt: str, max_tokens: int) -> str:
        raise ProviderError(self.reason)

    async def close(self) -> None:
        return None


@dataclass
class GroqProvider:
    """Groq's chat completions through its official Python SDK."""

    api_key: str = field(repr=False)
    model: str = GROQ_MODEL_DEFAULT
    timeout: float = TIMEOUT_DEFAULT
    name: str = "groq"
    # Tests pass a client whose transport is a stub; the app makes its own.
    client: Any = field(default=None, repr=False)
    retry_pause: float = 0.5
    _refused: str = field(default="", init=False, repr=False)

    def available(self) -> tuple[bool, str]:
        if self._refused:
            return False, self._refused
        return True, f"Groq, model {self.model}."

    def _connect(self) -> Any:
        if self.client is None:
            from groq import AsyncGroq  # only needed once there is a key
            # Retries are ours (complete): the SDK's would sleep through a rate
            # limit's whole waiting time instead of telling the learner about it.
            self.client = AsyncGroq(api_key=self.api_key, timeout=self.timeout, max_retries=0)
        return self.client

    async def complete(self, system: str, prompt: str, max_tokens: int) -> str:
        if self._refused:
            raise ProviderError(self._refused)
        try:
            async with asyncio.timeout(self.timeout):
                return await self._complete(system, prompt, max_tokens)
        except TimeoutError:
            log.warning("Groq did not answer within %s seconds.", self.timeout)
            raise ProviderError("The AI did not answer in time. Try again.") from None

    async def _complete(self, system: str, prompt: str, max_tokens: int) -> str:
        try:
            import groq
            client = self._connect()
        except ImportError:
            raise ProviderError("The Groq package is not installed. Run: pip install -r requirements.txt "
                                "(in the backend folder), then restart the backend.") from None
        options: dict[str, Any] = {"max_completion_tokens": max_tokens}
        if self.model.startswith("openai/gpt-oss"):
            # These models think before they answer, out of the same allowance.
            options.update(max_completion_tokens=max_tokens + 1000, reasoning_effort="low", include_reasoning=False)
        messages = [{"role": "system", "content": system}, {"role": "user", "content": prompt}]

        for attempt in (1, 2):
            try:
                reply = await client.chat.completions.create(
                    model=self.model, messages=messages, temperature=0.2, **options)
                break
            except groq.APITimeoutError:
                raise TimeoutError from None
            except (groq.APIConnectionError, groq.InternalServerError) as problem:
                # A dropped connection or a server hiccup is worth one more try.
                if attempt == 1:
                    await asyncio.sleep(self.retry_pause)
                    continue
                log.warning("Groq could not be reached: %s.", type(problem).__name__)
                raise ProviderError("The AI service could not be reached. Check the internet connection, or try again soon.") from None
            except groq.APIStatusError as problem:
                raise self._explain(problem) from None
            except groq.GroqError as problem:
                log.warning("Groq's answer could not be read: %s.", type(problem).__name__)
                raise ProviderError("The AI service sent an answer that could not be read.") from None

        choice = reply.choices[0] if reply.choices else None
        text = ((choice.message.content if choice else None) or "").strip()
        if not text:
            raise ProviderError("The AI returned an empty answer. Try again.")
        if choice.finish_reason == "length":
            # Cut off mid-sentence: keep the sentences that were finished.
            end = max(text.rfind(". "), text.rfind(".\n"), len(text) - 1 if text.endswith(".") else -1)
            text = text[: end + 1] if end > 0 else text + "…"
        return text

    def _explain(self, problem: Any) -> ProviderError:
        """What to tell the learner about a refused request. Only the status is logged."""
        status = problem.status_code
        log.warning("Groq refused a request with HTTP %s.", status)
        if status == 401:
            # It will be refused every time, so stop asking and let the status say so.
            self._refused = ("Groq did not accept the API key. Check GROQ_API_KEY in backend/.env "
                             "and restart the backend.")
            return ProviderError(self._refused)
        if status == 403:
            return ProviderError(f"This Groq account may not use the model {self.model}. "
                                 "Allow it in the Groq console, or set GROQ_MODEL to another one.")
        if status == 404:
            return ProviderError(f"Groq has no model called {self.model}. Set GROQ_MODEL in backend/.env "
                                 "to one listed at console.groq.com/docs/models.")
        if status == 413:
            return ProviderError("This is more than the AI plan accepts in one request. Try a shorter program.")
        if status == 429:
            return ProviderError(f"The AI's request limit is reached. {_wait(problem.response.headers.get('retry-after'))}")
        return ProviderError(f"The AI service refused the request (HTTP {status}).")

    async def close(self) -> None:
        if self.client is not None:
            await self.client.close()


def _wait(retry_after: str | None) -> str:
    """Groq's retry-after header (seconds) as a sentence."""
    try:
        seconds = math.ceil(float(retry_after or ""))
    except ValueError:
        return "Try again in a minute."
    if seconds <= 90:
        return f"Try again in {max(1, seconds)} second{'' if seconds <= 1 else 's'}."
    minutes = math.ceil(seconds / 60)
    return f"Try again in about {minutes} minutes." if minutes < 90 else f"Try again in about {math.ceil(minutes / 60)} hours."


@dataclass
class AnthropicProvider:
    """Anthropic's Messages API over HTTPS with the standard library only."""

    api_key: str = field(repr=False)
    model: str = ANTHROPIC_MODEL_DEFAULT
    timeout: float = TIMEOUT_DEFAULT
    endpoint: str = "https://api.anthropic.com/v1/messages"
    name: str = "anthropic"
    opener: Callable[..., Any] = urllib.request.urlopen

    def available(self) -> tuple[bool, str]:
        return True, f"Anthropic, model {self.model}."

    async def complete(self, system: str, prompt: str, max_tokens: int) -> str:
        return await asyncio.to_thread(self._complete, system, prompt, max_tokens)

    def _complete(self, system: str, prompt: str, max_tokens: int) -> str:
        body = json.dumps({
            "model": self.model, "max_tokens": max_tokens, "system": system,
            "messages": [{"role": "user", "content": prompt}],
        }).encode("utf-8")
        request = urllib.request.Request(self.endpoint, data=body, method="POST", headers={
            "content-type": "application/json", "x-api-key": self.api_key,
            "anthropic-version": "2023-06-01",
        })
        try:
            with self.opener(request, timeout=self.timeout) as response:
                data = json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as problem:
            raise ProviderError(f"The AI provider refused the request (HTTP {problem.code}).") from None
        except (urllib.error.URLError, TimeoutError, OSError) as problem:
            raise ProviderError(f"The AI provider could not be reached: {type(problem).__name__}.") from None
        except json.JSONDecodeError:
            raise ProviderError("The AI provider returned something that is not JSON.") from None
        parts = [p.get("text", "") for p in data.get("content", []) if isinstance(p, dict) and p.get("type") == "text"]
        text = "".join(parts).strip()
        if not text:
            raise ProviderError("The AI provider returned an empty answer.")
        return text

    async def close(self) -> None:
        return None


@dataclass
class MockProvider:
    """Answers from a script, for tests. Records every prompt it was given."""

    answers: list[str] = field(default_factory=list)
    fail: bool = False
    name: str = "mock"
    model: str = "mock-1"
    prompts: list[tuple[str, str]] = field(default_factory=list)

    def available(self) -> tuple[bool, str]:
        return True, "Mock provider (tests)."

    async def complete(self, system: str, prompt: str, max_tokens: int) -> str:
        self.prompts.append((system, prompt))
        if self.fail or not self.answers:
            raise ProviderError("The mock provider was told to fail.")
        return self.answers.pop(0)

    async def close(self) -> None:
        return None


def provider_from_env(env: Mapping[str, str] | None = None) -> AIProvider:
    """The provider the environment asks for.

    Groq when GROQ_API_KEY is set, otherwise Anthropic when ANTHROPIC_API_KEY
    is. CODEFLOW_AI_PROVIDER (groq, anthropic or none) decides instead of that.
    """
    env = os.environ if env is None else env

    def read(name: str) -> str:
        return (env.get(name) or "").strip()

    keys = {"groq": read("GROQ_API_KEY"), "anthropic": read("ANTHROPIC_API_KEY")}
    choice = read("CODEFLOW_AI_PROVIDER").lower()
    if choice in ("none", "off", "disabled"):
        return DisabledProvider("AI features are switched off (CODEFLOW_AI_PROVIDER=none).")
    if choice and choice not in keys:
        return DisabledProvider(f"Unknown AI provider {choice!r}. Use 'groq', 'anthropic' or 'none'.")
    if not choice:
        choice = "anthropic" if keys["anthropic"] and not keys["groq"] else "groq"
    key = keys[choice]
    if not key:
        return DisabledProvider(NO_KEY if choice == "groq" else
                                "No AI key is configured. Put ANTHROPIC_API_KEY in backend/.env and restart the backend.")
    if not key.isascii() or any(c.isspace() for c in key):
        # It could not be sent as a header; the usual cause is a bad paste.
        return DisabledProvider(f"{choice.upper()}_API_KEY contains spaces or unusual characters. Paste it again, without quotes.")
    try:
        timeout = float(read("CODEFLOW_AI_TIMEOUT") or TIMEOUT_DEFAULT)
    except ValueError:
        timeout = TIMEOUT_DEFAULT
    timeout = max(TIMEOUT_MIN, min(timeout, TIMEOUT_MAX)) if math.isfinite(timeout) else TIMEOUT_DEFAULT
    if choice == "groq":
        return GroqProvider(api_key=key, model=read("GROQ_MODEL") or GROQ_MODEL_DEFAULT, timeout=timeout)
    return AnthropicProvider(api_key=key, model=read("CODEFLOW_AI_MODEL") or ANTHROPIC_MODEL_DEFAULT, timeout=timeout)
