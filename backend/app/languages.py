"""Which languages this backend can actually execute.

A language is only marked executable when an execution engine for it exists and
is tested. Listing a language that cannot run is not a feature; it is a lie the
user discovers after writing a program.

This list mirrors frontend/src/data/languages.ts. A test asserts they agree.
"""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Language:
    id: str
    name: str
    executable: bool
    note: str


LANGUAGES: tuple[Language, ...] = (
    Language("python", "Python", True, "Executed with CPython inside a sandboxed container."),
    Language("javascript", "JavaScript", False, "No execution engine yet. You can write code, but it cannot be run."),
    Language("java", "Java", False, "No execution engine yet. You can write code, but it cannot be run."),
    Language("cpp", "C++", False, "No execution engine yet. You can write code, but it cannot be run."),
)

BY_ID = {language.id: language for language in LANGUAGES}


def get(language_id: str) -> Language | None:
    return BY_ID.get(language_id)


def is_executable(language_id: str) -> bool:
    language = BY_ID.get(language_id)
    return language is not None and language.executable
