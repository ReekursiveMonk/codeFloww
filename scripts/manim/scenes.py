"""Manim scenes for CodeFlow's recorded runs.

A scene receives the pictures the app itself computes from a trace (one per
step) and animates the difference between each picture and the next. It adds
movement, never information: nothing is drawn that a picture does not state.

Coordinates are the app's own: 160 x 100, y downwards.
"""
from __future__ import annotations

import re
from collections import Counter

import numpy as np
from manim import (
    BOLD, DOWN, LEFT, UP, Circle, Create, DashedVMobject, FadeIn, FadeOut, GrowFromCenter,
    LaggedStart, Line, Polygon, RoundedRectangle, Scene, ShowPassingFlash, Text, Transform, VGroup,
)

WIDTH, HEIGHT = 160, 100
MOVE = 0.5     # seconds one step's change takes
SETTLE = 0.1   # still time after it, so pausing never lands mid-movement
MONO = "JetBrains Mono"

# The app's colour tokens (frontend/src/styles/tokens.css). Meanings are fixed:
# amber = being looked at, teal = changed or visited, blue = pointer, violet = sorted.
THEMES = {
    "dark": dict(surface="#141312", sunken="#1f1d1b", ink="#f4f3f1", muted="#a8a49e", line="#6a665f",
                 flow="#8aa6ff", flow_soft="#1a2550", now="#f2b33d", now_soft="#3a2c0c",
                 changed="#4fd1b5", changed_soft="#0f3530", sorted="#c99deb", sorted_soft="#2e2342"),
    "light": dict(surface="#ffffff", sunken="#f1f0ee", ink="#111111", muted="#66625d", line="#a3a09a",
                  flow="#2d47b8", flow_soft="#e6eafa", now="#b77900", now_soft="#fff0bd",
                  changed="#0b6e60", changed_soft="#d9f1ec", sorted="#6b3a8c", sorted_soft="#f1e7f8"),
}


def at(x: float, y: float) -> np.ndarray:
    return np.array([(x - WIDTH / 2) / 10, (HEIGHT / 2 - y) / 10, 0])


_EM: dict[str, float] = {}


def text(s: str, size: float, color: str, font: str = MONO) -> Text:
    """Text whose digits are `size` * 0.73 units tall, whatever letters it holds."""
    if font not in _EM:
        _EM[font] = Text("0", font=font, weight=BOLD, font_size=48).height
    # JetBrains Mono fuses "<=" or "==" into one glyph. Set the characters apart,
    # then close the gaps, so the code reads exactly as it is written.
    apart = re.sub(r"(?<=[<>=!])(?=[<>=!])", " ", s)
    t = Text(apart, font=font, weight=BOLD, font_size=48, color=color, disable_ligatures=True)
    if apart != s:
        if "step" not in _EM:
            two = Text("00", font=font, weight=BOLD, font_size=48)
            _EM["step"] = two[1].get_x() - two[0].get_x()
        gaps, glyph = 0, 0
        for i, ch in enumerate(apart):
            if ch == " ":
                gaps += i > 0 and apart[i - 1] in "<>=!" and i + 1 < len(apart) and apart[i + 1] in "<>=!"
            else:
                t[glyph].shift(LEFT * gaps * _EM["step"])
                glyph += 1
    return t.scale(size * 0.073 / _EM[font])


def on_baseline(t: Text, s: str, y: float) -> Text:
    """Puts text on the line `y`, whether or not it has letters that hang below."""
    letters = s.replace(" ", "")
    foot = next((i for i, ch in enumerate(letters) if ch not in "gjpqyQ,;_()[]"), 0)
    return t.shift(UP * (at(0, y)[1] - t[foot].get_bottom()[1]))


def leaving(t: float) -> float:
    return min(1.0, t * 3)


def arriving(t: float) -> float:
    return max(0.0, 2 * t - 1)


class Recorded(Scene):
    """Plays one animation per changed picture and notes when each step has settled."""

    states: list = []
    theme: str = "dark"

    def construct(self) -> None:
        self.c = THEMES[self.theme]
        self.times: list[float] = []
        self.wait(2 * SETTLE)
        self.setup_picture()
        shown = None
        for state in self.states:
            if state != shown:
                self.finishing: list = []
                animations = self.change(shown, state) if state else self.clear_picture()
                if animations:
                    self.play(*animations, run_time=MOVE if shown else 2 * MOVE)
                for undo in self.finishing:
                    undo()
                self.wait(SETTLE)
                shown = state
            self.times.append(round(self.renderer.time - SETTLE / 2, 4))
        self.wait(4 * SETTLE)

    def setup_picture(self) -> None: ...
    def clear_picture(self) -> list:
        return [FadeOut(m) for m in list(self.mobjects)]
    def change(self, old, new) -> list:
        raise NotImplementedError

    def chip(self, s: str, size: float, color: str, fill: str, pad: float = 2.2, height: float = 5) -> VGroup:
        label = text(s, size, color)
        box = RoundedRectangle(width=max(label.width + pad / 10, height / 10), height=height / 10, corner_radius=0.1,
                               stroke_color=color, stroke_width=2, fill_color=fill, fill_opacity=1)
        return VGroup(box, label.move_to(box))


class GraphScene(Recorded):
    R = 6.2

    def setup_picture(self) -> None:
        self.nodes: dict[str, VGroup] = {}
        self.pos: dict[str, tuple[float, float]] = {}
        self.edges: dict[tuple[str, str], dict] = {}
        self.badges: dict[str, VGroup] = {}
        self.rings: dict[str, DashedVMobject] = {}
        self.labels: dict[str, tuple[str, Text]] = {}
        self.strips = {"frontier": [], "order": []}
        self.titles: dict[str, Text] = {}
        self.has_frontier = any(s and s["frontier"] for s in self.states)

    # ------------------------------------------------------------- pieces
    def ends(self, a: str, b: str):
        p, q = np.array(self.pos[a]), np.array(self.pos[b])
        d = (q - p) / (np.linalg.norm(q - p) or 1)
        return p + d * (self.R + 0.6), q - d * (self.R + 0.6), d

    def edge_line(self, a: str, b: str, color: str, width: float, directed: bool) -> VGroup:
        p, q, d = self.ends(a, b)
        n = np.array([-d[1], d[0]])
        tip = 3.4
        stop = q - d * (tip * 0.8) if directed else q
        group = VGroup(Line(at(*p), at(*stop), color=color, stroke_width=width))
        if directed:
            group.add(Polygon(at(*q), at(*(q - d * tip + n * 1.5)), at(*(q - d * tip - n * 1.5)),
                              fill_color=color, fill_opacity=1, stroke_width=0))
        return group

    def strip_x(self, kind: str, items: list[VGroup]) -> list[float]:
        x = (82 if kind == "order" and self.has_frontier else 6) + self.titles[kind].width * 10 + 3
        out = []
        for chip in items:
            w = chip.width * 10
            out.append(x + w / 2)
            x += w + 1.6
        return out

    # ------------------------------------------------------------- change
    def change(self, old, new) -> list:
        c, anims = self.c, []
        late = []
        before = {n["key"]: n for n in old["nodes"]} if old else {}

        fresh_nodes = [n for n in new["nodes"] if n["key"] not in self.nodes]
        for n in new["nodes"]:
            self.pos[n["key"]] = (n["x"], n["y"])
        grow = []
        for e in new["edges"]:
            key = (e["from"], e["to"])
            if key in self.edges:
                continue
            line = self.edge_line(*key, c["line"], 3, new["directed"])
            line.set_z_index(0)
            self.edges[key] = {"line": line, "over": None, "active": False}
            grow.append(Create(line))
            if e["weight"] is not None:
                p, q, d = self.ends(*key)
                mid, n = (p + q) / 2, np.array([-d[1], d[0]])
                if n[1] > 0:
                    n = -n
                w = text(e["weight"], 4, c["muted"]).move_to(at(*(mid + n * 3.6))).set_z_index(3)
                self.edges[key]["weight"] = w
                grow.append(FadeIn(w))
        for n in fresh_nodes:
            disc = Circle(self.R / 10, stroke_color=c["line"], stroke_width=3, fill_color=c["sunken"], fill_opacity=1)
            size = 5.2 if len(n["key"]) <= 2 else min(5.2, 15 / len(n["key"]))
            g = VGroup(disc, text(n["key"], size, c["ink"])).move_to(at(n["x"], n["y"])).set_z_index(5)
            g[1].move_to(disc)
            self.nodes[n["key"]] = g
            grow.append(GrowFromCenter(g))
        if grow:
            anims.append(LaggedStart(*grow, lag_ratio=0.06))

        for n in new["nodes"]:
            key, was = n["key"], before.get(n["key"])
            node = self.nodes[key]
            # Visited: the colour fills the node and one ring runs outwards.
            if n["visited"] != bool(was and was["visited"]):
                on = n["visited"]
                anims.append(node[0].animate.set_fill(c["changed_soft"] if on else c["sunken"]).set_stroke(c["changed"] if on else c["line"], 5 if on else 3))
                if on:
                    ring = Circle(self.R / 10, color=c["changed"], stroke_width=5).move_to(node).set_z_index(4)
                    anims.append(ring.animate.scale(1.7).set_stroke(opacity=0))
                    late.append(ring)
            # Waiting in the queue, stack or heap.
            if n["waiting"] and key not in self.rings:
                ring = DashedVMobject(Circle((self.R + 1.3) / 10, color=c["now"], stroke_width=4), num_dashes=18)
                self.rings[key] = ring.move_to(at(n["x"], n["y"])).set_z_index(6)
                anims.append(FadeIn(ring, scale=1.25))
            elif not n["waiting"] and key in self.rings:
                anims.append(FadeOut(self.rings.pop(key), scale=0.8))
            # The node's number.
            if n["label"] is not None:
                had = self.labels.get(key)
                if had is None or had[0] != n["label"]:
                    changed = had is not None
                    t = text(n["label"], 4.6, c["changed"]).move_to(at(n["x"] + (self.R + 5) * n["side"][0], n["y"] + (self.R + 4.6) * n["side"][1])).set_z_index(7)
                    if changed:
                        anims += [FadeOut(had[1], shift=UP * 0.25), FadeIn(t, shift=UP * 0.25, scale=1.6)]
                    else:
                        anims.append(FadeIn(t))
                    self.labels[key] = (n["label"], t)
            elif key in self.labels:
                anims.append(FadeOut(self.labels.pop(key)[1]))

        # Edges: amber while looked along, teal once a node was reached along them.
        for e in new["edges"]:
            key, mine = (e["from"], e["to"]), self.edges[(e["from"], e["to"])]
            want = "active" if e["active"] else "walked" if e["walked"] else None
            if want == mine["active"]:
                continue
            forward = key
            if not new["directed"]:
                held = [n["key"] for n in new["nodes"] if n["held"]]
                came = [k for k in key if before.get(k, {}).get("visited")]
                if len(came) == 1 and came[0] == key[1]:
                    forward = (key[1], key[0])
                elif want == "active" and key[1] in held and self.first_held(new) == key[1]:
                    forward = (key[1], key[0])
            if mine["over"] is not None and want is None:
                anims.append(FadeOut(mine["over"]))
                mine["over"] = None
            elif want:
                color = c["now"] if want == "active" else c["changed"]
                over = self.edge_line(*forward, color, 6, new["directed"]).set_z_index(1)
                if mine["over"] is not None:
                    anims.append(FadeOut(mine["over"]))
                anims.append(Create(over))
                mine["over"] = over
                if want == "active":
                    p, q, _ = self.ends(*forward)
                    spark = Line(at(*p), at(*q), color=c["ink"], stroke_width=9).set_z_index(2)
                    anims.append(ShowPassingFlash(spark, time_width=0.35))
            mine["active"] = want

        # Variables that point at nodes slide from node to node.
        held: dict[str, tuple[float, float]] = {}
        for n in new["nodes"]:
            chips = [self.badges.get(b) or self.chip(b, 3.4, c["now"], c["now_soft"], height=4.6) for b in n["held"]]
            total = sum(ch.width * 10 for ch in chips) + 1 * (len(chips) - 1)
            x = n["x"] - total / 2
            for b, ch in zip(n["held"], chips):
                w = ch.width * 10
                held[b] = (x + w / 2, n["y"] + (self.R + 4.6) * (1 if n["flip"] else -1))
                x += w + 1
                if b in self.badges:
                    if np.linalg.norm(ch.get_center() - at(*held[b])) > 1e-3:
                        anims.append(ch.animate(path_arc=-0.5).move_to(at(*held[b])))
                else:
                    self.badges[b] = ch.move_to(at(*held[b])).set_z_index(8)
                    anims.append(FadeIn(ch, shift=DOWN * 0.2))
        for b in [b for b in self.badges if b not in held]:
            anims.append(FadeOut(self.badges.pop(b), shift=UP * 0.2))

        for kind, title in (("frontier", new["frontierName"]), ("order", new["visitedName"])):
            anims += self.change_strip(kind, title, new[kind])

        self.finishing.append(lambda: self.remove(*late))
        return anims

    @staticmethod
    def first_held(state) -> str | None:
        names = [(n["held"], n["key"]) for n in state["nodes"] if n["held"]]
        firsts = {"node", "u", "current", "cur"}
        return next((k for held, k in names if firsts & set(held)), None)

    def change_strip(self, kind: str, title: str | None, keys: list[str]) -> list:
        """The queue (or stack) and the visit order: chips fly in from their node."""
        c, anims = self.c, []
        color, fill = (c["now"], c["now_soft"]) if kind == "frontier" else (c["changed"], c["changed_soft"])
        if kind not in self.titles:
            if not title:
                return []
            t = text(title, 3.6, c["muted"])
            left = 82 if kind == "order" and self.has_frontier else 6
            on_baseline(t.move_to(at(left + t.width * 5, 94.5)), title, 95.8)
            self.titles[kind] = t
            anims.append(FadeIn(t))
        chips = self.strips[kind]
        kept, pool = [], list(chips)
        for k in keys:
            hit = next((item for item in pool if item[0] == k), None)
            if hit:
                pool.remove(hit)
            kept.append(hit or (k, None))
        for _, chip in pool:
            anims.append(FadeOut(chip, shift=UP * 0.45))
        fresh = [i for i, (_, chip) in enumerate(kept) if chip is None]
        for i in fresh:
            chip = self.chip(kept[i][0], 3.8, color, fill, height=6.4).set_z_index(9)
            kept[i] = (kept[i][0], chip)
        for i, x in enumerate(self.strip_x(kind, [chip for _, chip in kept])):
            key, chip = kept[i]
            if i in fresh:
                chip.move_to(at(*self.pos[key]))
                self.add(chip)
                anims.append(chip.animate(path_arc=0.6).move_to(at(x, 94.5)))
            elif abs(chip.get_x() - at(x, 0)[0]) > 1e-3:
                anims.append(chip.animate.move_to(at(x, 94.5)))
        self.strips[kind] = kept
        return anims


class BarsScene(Recorded):
    TOP, ROW = 12, 5.6

    def setup_picture(self) -> None:
        shown = [s for s in self.states if s]
        self.high = max(1, *(max(s["values"]) for s in shown))
        if min(min(s["values"]) for s in shown) < 0:
            raise ValueError("bars below zero are drawn live, not as a movie")
        self.count = max(len(s["values"]) for s in shown)
        deepest = max([max(Counter(m["index"] for m in s["marks"]).values(), default=0) for s in shown] + [1])
        self.base = 88 - 7 - deepest * self.ROW
        self.slot = min(20, 144 / self.count)
        self.bars: list[VGroup] = []
        self.indices: list[Text] = []
        self.marks: dict[str, VGroup] = {}
        self.caption = None
        self.name = None

    def x(self, i: int) -> float:
        return WIDTH / 2 + (i - (self.count - 1) / 2) * self.slot

    def bar(self, value: float, cell: str) -> VGroup:
        h = max(1.2, (self.base - self.TOP) * value / self.high)
        w = min(13, self.slot * 0.72)
        rect = RoundedRectangle(width=w / 10, height=h / 10, corner_radius=min(0.1, h / 21), stroke_width=3)
        return VGroup(rect, text(cell, 4.8, self.c["ink"]).next_to(rect, UP, buff=0.16))

    def place(self, bar: VGroup, i: int) -> VGroup:
        bar.shift(at(self.x(i), self.base) - bar[0].get_bottom())
        return bar

    def paint(self, bar: VGroup, state: str, comparing: bool, outside: bool) -> VGroup:
        c = self.c
        stroke, fill = {
            "found": (c["changed"], c["changed"]), "swapped": (c["changed"], c["changed_soft"]),
            "written": (c["changed"], c["changed_soft"]), "selected": (c["now"], c["now_soft"]),
            "compared": (c["flow"], c["flow_soft"]), "sorted": (c["sorted"], c["sorted_soft"]),
        }.get(state, (c["line"], c["sunken"]))
        if comparing and state in ("selected", "idle", "checked"):
            stroke, fill = c["flow"], c["flow_soft"]
        dim = 0.32 if outside else 0.55 if state == "checked" and not comparing else 1
        bar[0].set_stroke(stroke, 4 if comparing or state in ("swapped", "written", "found") else 3, opacity=dim)
        bar[0].set_fill(fill, opacity=dim)
        lit = comparing or state in ("swapped", "written", "found", "selected")
        bar[1].set_fill(stroke if lit else c["ink"], opacity=dim)
        return bar

    def change(self, old, new) -> list:
        c, anims = self.c, []
        n = len(new["values"])
        outside = lambda i: new["range"] is not None and not new["range"][0] <= i <= new["range"][1]
        target = [self.paint(self.place(self.bar(new["values"][i], new["cells"][i]), i), new["states"][i],
                             i in new["comparing"], outside(i)) for i in range(n)]
        if self.name is None:
            self.name = text(new["name"], 3.8, c["muted"])
            self.name.move_to(at(5 + self.name.width * 5, 4.5))
            anims.append(FadeIn(self.name))
        if not self.bars:
            self.bars = target
            self.indices = [text(str(i), 3.4, c["muted"]).move_to(at(self.x(i), self.base + 4)) for i in range(n)]
            floor = Line(at(self.x(0) - self.slot / 2, self.base), at(self.x(self.count - 1) + self.slot / 2, self.base),
                         color=c["line"], stroke_width=2)
            anims.append(Create(floor))
            anims.append(LaggedStart(*[FadeIn(b, shift=UP * 0.4) for b in target], lag_ratio=0.12))
            anims += [FadeIn(t) for t in self.indices]
        else:
            if len(self.bars) != n:
                raise ValueError("a list that changes length is drawn live, not as a movie")
            swap = new["swapped"] if new["swapped"] and old and new["cells"] != old["cells"] else None
            if swap:
                # The two bars really trade places, one passing over the other.
                a, b = swap
                self.bars[a], self.bars[b] = self.bars[b], self.bars[a]
                for i in (a, b):
                    self.bars[i].set_z_index(5)
                    anims.append(Transform(self.bars[i], target[i], path_arc=1.1 if i == a else 0))
                    self.finishing.append(lambda i=i: self.bars[i].set_z_index(0))
            moved = set(swap or ())
            shift = new["shifted"] if old and new["cells"] != old["cells"] else None
            if shift and not swap:
                ghost = self.bars[shift[0]].copy().set_z_index(6)
                ghost[0].set_stroke(c["changed"])
                anims.append(ghost.animate(path_arc=-0.8 if shift[1] > shift[0] else 0.8).move_to(
                    target[shift[1]], aligned_edge=DOWN).set_opacity(0.0))
                self.finishing.append(lambda: self.remove(ghost))
            for i in range(n):
                same = old and i not in moved and all(old[k][i] == new[k][i] for k in ("cells", "states")) \
                    and (i in old["comparing"]) == (i in new["comparing"]) and old["range"] == new["range"]
                if i in moved or same:
                    continue
                if old and old["cells"][i] != new["cells"][i]:
                    anims += [Transform(self.bars[i][0], target[i][0]), FadeOut(self.bars[i][1], rate_func=leaving),
                              FadeIn(target[i][1], rate_func=arriving)]
                    rect = self.bars[i][0]
                    self.finishing.append(lambda i=i, rect=rect: self.regroup(i, rect, target[i][1]))
                else:
                    anims.append(Transform(self.bars[i], target[i]))

        depth: Counter = Counter()
        seen = set()
        for m in new["marks"]:
            where = at(self.x(m["index"]), self.base + 9.6 + depth[m["index"]] * self.ROW)
            depth[m["index"]] += 1
            seen.add(m["name"])
            color, fill = (c["now"], c["now_soft"]) if m["min"] else (c["flow"], c["flow_soft"])
            if m["name"] in self.marks:
                chip = self.marks[m["name"]]
                if np.linalg.norm(chip.get_center() - where) > 1e-3:
                    anims.append(chip.animate.move_to(where))
            else:
                chip = self.chip(m["name"], 3.4, color, fill, height=4.6).move_to(where).set_z_index(8)
                self.marks[m["name"]] = chip
                anims.append(FadeIn(chip, shift=UP * 0.2))
        for name in [k for k in self.marks if k not in seen]:
            anims.append(FadeOut(self.marks.pop(name)))

        if not old or old["caption"] != new["caption"]:
            if self.caption is not None:
                anims.append(FadeOut(self.caption, rate_func=leaving))
                self.caption = None
            if new["caption"]:
                cap = new["caption"]
                parts = [(cap["text"].strip(), c["ink"]), (cap["strong"], c["flow"]), (cap["rest"].strip(), c["ink"])]
                row = VGroup(*[text(s, 5.2, col) for s, col in parts if s]).arrange(buff=0.28).move_to(at(WIDTH / 2, 95))
                for t, (s, _) in zip(row, [p for p in parts if p[0]]):
                    on_baseline(t, s, 97)
                self.caption = row
                anims.append(FadeIn(row, rate_func=arriving))
        return anims

    def regroup(self, i: int, rect, label) -> None:
        self.remove(rect, label, self.bars[i])
        self.bars[i] = VGroup(rect, label)
        self.add(self.bars[i])
