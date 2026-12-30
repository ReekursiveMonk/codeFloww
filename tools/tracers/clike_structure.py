"""Static structure of a JavaScript, Java or C++ program.

The Python recorder reads loops, conditions and subscripts from Python's own
syntax tree. The other three languages share C's statement syntax, so one small
scanner covers them: it tokenizes the source (skipping comments, strings,
character and template literals and preprocessor lines), then walks statements
to find `for`, `while`, `do ... while` and `if`/`else` with their bodies.

The result has exactly the shape the Python recorder produces (shared/trace.ts
`Structure`). It is syntax only: it says where a loop or a branch IS, never
whether it ran. When the scanner meets something it does not understand it
leaves that statement out rather than guessing, so the worst case is a missing
loop annotation, never a wrong value.
"""
from __future__ import annotations

import re
from dataclasses import dataclass

__all__ = ["analyze"]

_IDENT = re.compile(r"[A-Za-z_$][A-Za-z0-9_$]*")
_NUMBER = re.compile(r"(?:0[xX][0-9a-fA-F']+|0[bB][01']+|\d[\d']*(?:\.\d*)?(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?)[A-Za-z]*")
_PUNCT3 = (">>>=", "<<=", ">>=", ">>>", "...", "->*", "<=>", "&&=", "||=", "??=")
_PUNCT2 = ("++", "--", "->", "::", "<<", ">>", "<=", ">=", "==", "!=", "&&", "||",
           "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "=>", "??", "?.")


@dataclass(frozen=True)
class Tok:
    kind: str   # "id", "num", "str", "p"
    text: str
    line: int
    start: int  # offset in the source
    end: int


def _tokens(source: str) -> list[Tok]:
    out: list[Tok] = []
    i, n, line = 0, len(source), 1
    at_line_start = True
    while i < n:
        c = source[i]
        if c == "\n":
            line += 1
            i += 1
            at_line_start = True
            continue
        if c in " \t\r\f\v":
            i += 1
            continue
        # A C++ preprocessor line (#include, #define) is not a statement.
        if c == "#" and at_line_start:
            while i < n and source[i] != "\n":
                if source[i] == "\\" and i + 1 < n and source[i + 1] == "\n":
                    line += 1
                    i += 1
                i += 1
            continue
        at_line_start = False
        if source.startswith("//", i):
            while i < n and source[i] != "\n":
                i += 1
            continue
        if source.startswith("/*", i):
            close = source.find("*/", i + 2)
            close = n if close < 0 else close + 2
            line += source.count("\n", i, close)
            i = close
            continue
        if c in "\"'`":
            start, start_line = i, line
            i += 1
            depth = 0
            while i < n:
                ch = source[i]
                if ch == "\\":
                    i += 2
                    continue
                if ch == "\n":
                    line += 1
                    if c != "`":  # an unterminated string ends at the line end
                        break
                if c == "`" and source.startswith("${", i):
                    depth += 1
                    i += 2
                    continue
                if c == "`" and ch == "}" and depth:
                    depth -= 1
                elif ch == c and not depth:
                    i += 1
                    break
                i += 1
            out.append(Tok("str", source[start:i], start_line, start, i))
            continue
        m = _IDENT.match(source, i)
        if m:
            out.append(Tok("id", m.group(), line, i, m.end()))
            i = m.end()
            continue
        m = _NUMBER.match(source, i)
        if m and (c.isdigit() or (c == "." and i + 1 < n and source[i + 1].isdigit())):
            out.append(Tok("num", m.group(), line, i, m.end()))
            i = m.end()
            continue
        for group in (_PUNCT3, _PUNCT2):
            hit = next((p for p in group if source.startswith(p, i)), None)
            if hit:
                out.append(Tok("p", hit, line, i, i + len(hit)))
                i += len(hit)
                break
        else:
            out.append(Tok("p", c, line, i, i + 1))
            i += 1
    return out


class _Unknown(Exception):
    """The scanner met syntax it does not follow."""


class _Walker:
    def __init__(self, source: str, toks: list[Tok]) -> None:
        self.source = source
        self.t = toks
        self.loops: list[dict] = []
        self.branches: list[dict] = []

    # ------------------------------------------------------------ helpers

    def text(self, a: int, b: int) -> str:
        """Source text from token a to token b inclusive, on one line."""
        return " ".join(self.source[self.t[a].start:self.t[b].end].split())

    def match(self, i: int) -> int:
        """Index of the bracket that closes the one at i."""
        pairs = {"(": ")", "[": "]", "{": "}"}
        open_, close = self.t[i].text, pairs[self.t[i].text]
        depth = 0
        for j in range(i, len(self.t)):
            tok = self.t[j]
            if tok.kind != "p":
                continue
            if tok.text == open_:
                depth += 1
            elif tok.text == close:
                depth -= 1
                if depth == 0:
                    return j
        raise _Unknown("unbalanced")

    def is_kw(self, i: int, word: str) -> bool:
        return i < len(self.t) and self.t[i].kind == "id" and self.t[i].text == word

    def is_p(self, i: int, text: str) -> bool:
        return i < len(self.t) and self.t[i].kind == "p" and self.t[i].text == text

    # --------------------------------------------------------- statements

    def walk(self, i: int, stop: int) -> None:
        """Visits every statement between tokens i and stop (exclusive)."""
        while i < stop:
            try:
                i = self.statement(i) + 1
            except _Unknown:
                i += 1

    def statement(self, i: int) -> int:
        """Records the statement starting at i. Returns its last token."""
        tok = self.t[i]
        if tok.kind == "p" and tok.text == "{":
            end = self.match(i)
            self.walk(i + 1, end)
            return end
        if tok.kind == "id" and tok.text in ("for", "while") and self.is_p(i + 1, "("):
            close = self.match(i + 1)
            body_first = close + 1
            if body_first >= len(self.t):
                raise _Unknown("no body")
            if tok.text == "while" and self.is_p(body_first, ";"):
                return body_first  # the tail of a do ... while
            body_last = self.statement(body_first)
            start, end = self.body_lines(body_first, body_last)
            header = self.text(i, close)
            self.loops.append({"kind": tok.text, "line": tok.line, "bodyStart": start,
                               "endLine": end, "header": header})
            if tok.text == "while":
                self.branches.append({"kind": "while", "line": tok.line, "bodyStart": start,
                                      "bodyEnd": end, "test": self.text(i + 2, close - 1)})
            return body_last
        if tok.kind == "id" and tok.text == "do":
            body_last = self.statement(i + 1)
            if self.is_kw(body_last + 1, "while") and self.is_p(body_last + 2, "("):
                close = self.match(body_last + 2)
                return close + 1 if self.is_p(close + 1, ";") else close
            return body_last
        if tok.kind == "id" and tok.text == "if" and self.is_p(i + 1, "("):
            # `if constexpr (` in C++ is still an if.
            close = self.match(i + 1)
            then_last = self.statement(close + 1)
            start, end = self.body_lines(close + 1, then_last)
            branch = {"kind": "if", "line": tok.line, "bodyStart": start, "bodyEnd": end,
                      "test": self.text(i + 2, close - 1)}
            self.branches.append(branch)
            last = then_last
            if self.is_kw(then_last + 1, "else"):
                other = then_last + 2
                if other >= len(self.t):
                    raise _Unknown("dangling else")
                other_last = self.statement(other)
                o_start, o_end = self.body_lines(other, other_last)
                elif_ = self.is_kw(other, "if")
                branch["orelseStart"] = self.t[other].line if elif_ else o_start
                branch["orelseEnd"] = o_end
                branch["orelseKind"] = "elif" if elif_ else "else"
                last = other_last
            return last
        if tok.kind == "id" and tok.text in ("switch", "catch", "synchronized") and self.is_p(i + 1, "("):
            close = self.match(i + 1)
            return self.statement(close + 1)
        if tok.kind == "id" and tok.text in ("try", "finally", "else"):
            return self.statement(i + 1)
        # Anything else: a declaration, expression, function or class. Walk into
        # its braces (function and class bodies, lambdas) and stop at its end.
        return self.simple(i)

    def simple(self, i: int) -> int:
        j = i
        while j < len(self.t):
            tok = self.t[j]
            if tok.kind == "p":
                if tok.text in ("(", "["):
                    close = self.match(j)
                    self.walk_nested(j + 1, close)
                    j = close
                elif tok.text == "{":
                    close = self.match(j)
                    self.walk(j + 1, close)
                    # A function or class body ends the statement; a brace
                    # initializer (`int a[] = {1, 2};`) does not.
                    if not self.is_p(close + 1, ";") and not self.is_p(close + 1, ",") \
                            and not self.is_p(close + 1, ")") and not self.is_p(close + 1, "."):
                        prev = self.t[j - 1] if j else None
                        if prev is None or prev.text in (")", "const", "override", "noexcept",
                                                          "final") or prev.kind == "id":
                            return close
                    j = close
                elif tok.text in (";", "}"):
                    return j if tok.text == ";" else j - 1
            j += 1
        return len(self.t) - 1

    def walk_nested(self, a: int, b: int) -> None:
        """Looks inside an argument list for lambdas or arrow-function bodies."""
        j = a
        while j < b:
            if self.is_p(j, "{"):
                close = self.match(j)
                self.walk(j + 1, close)
                j = close
            elif self.is_p(j, "(") or self.is_p(j, "["):
                j = self.match(j)
            j += 1

    def body_lines(self, first: int, last: int) -> tuple[int, int]:
        """First and last line of a body, without its braces."""
        if self.is_p(first, "{") and self.is_p(last, "}"):
            if last == first + 1:
                return self.t[first].line, self.t[last].line
            return self.t[first + 1].line, self.t[last - 1].line
        return self.t[first].line, self.t[last].line


def _subscripts(toks: list[Tok]) -> list[dict]:
    """`name[i]`, `name[i + k]`, `name[i - k]` and `name[3]` reads and writes."""
    found = []
    for i in range(len(toks) - 3):
        a, b = toks[i], toks[i + 1]
        if a.kind != "id" or b.text != "[" or b.kind != "p":
            continue
        if i and toks[i - 1].kind == "p" and toks[i - 1].text in (".", "->", "::"):
            continue  # obj.field[i]: not a variable the trace names
        rest = toks[i + 2:i + 6]
        texts = [t.text for t in rest]
        entry = None
        if len(rest) >= 2 and rest[0].kind == "num" and texts[1] == "]" and rest[0].text.isdigit():
            entry = {"name": None, "offset": int(rest[0].text)}
        elif len(rest) >= 2 and rest[0].kind == "id" and texts[1] == "]":
            entry = {"name": rest[0].text, "offset": 0}
        elif len(rest) >= 4 and rest[0].kind == "id" and texts[1] in ("+", "-") \
                and rest[2].kind == "num" and rest[2].text.isdigit() and texts[3] == "]":
            offset = int(rest[2].text)
            entry = {"name": rest[0].text, "offset": offset if texts[1] == "+" else -offset}
        if entry:
            found.append({"line": a.line, "array": a.text, **entry})
    return found


def analyze(source: str) -> dict:
    """Loops, conditions and subscripts, in the shape of shared/trace.ts Structure."""
    toks = _tokens(source)
    walker = _Walker(source, toks)
    walker.walk(0, len(toks))
    loops = sorted(walker.loops, key=lambda item: item["line"])
    branches = sorted(walker.branches, key=lambda item: item["line"])
    subscripts = _subscripts(toks)
    unique = {(s["line"], s["array"], s["name"] or "", s["offset"]): s for s in subscripts}
    return {"loops": loops, "branches": branches,
            "subscripts": [unique[key] for key in sorted(unique)]}


def declarations(source: str) -> list[tuple[str, int]]:
    """(function name, line) for every function or method definition.

    Used to place a `call` step on the line where a function is declared, as the
    Python recorder does with `def`. A definition is a name followed by a
    parameter list and then a body brace (allowing `const`, `throws X` and the
    like in between). Calls and control statements are excluded by the brace.
    """
    toks = _tokens(source)
    walker = _Walker(source, toks)
    found: list[tuple[str, int]] = []
    keywords = {"if", "for", "while", "switch", "catch", "return", "sizeof", "new", "do",
                "else", "synchronized", "function"}
    for i, tok in enumerate(toks):
        if tok.kind != "id" or tok.text in keywords or not walker.is_p(i + 1, "("):
            continue
        try:
            close = walker.match(i + 1)
        except _Unknown:
            continue
        j = close + 1
        # Between the parameters and the body: `const`, `throws A, B`, `noexcept`.
        while j < len(toks) and (toks[j].kind == "id" or toks[j].text in (",", ".", "::")):
            j += 1
        if walker.is_p(j, "{"):
            found.append((tok.text, tok.line))
    return found
