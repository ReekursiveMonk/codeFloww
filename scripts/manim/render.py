"""Renders the workspace's Manim movies from recorded traces.

  pip install manim            (needs ffmpeg; on Linux also libpango1.0-dev)
  python scripts/manim/render.py            every movie
  python scripts/manim/render.py bfs dfs    only these

For each program: record it with the project's own recorder (or use its bundled
recording), ask the app what every step looks like (pictures.mts), animate that
with Manim in both themes, and write frontend/public/manim/<id>/. Only needed
when a program, the recorder or the drawing changes; the app and the backend do
not need Manim. The JetBrains Mono font should be installed.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "frontend" / "public" / "manim"
sys.path[:0] = [str(ROOT / "tools" / "trace-recorder"), str(Path(__file__).parent)]

GRAPHS = ["bfs", "dfs", "dijkstra", "prim", "topological-sort", "cycle-detection"]
BARS = ["bubble-sort", "selection-sort", "insertion-sort", "merge-sort", "linear-search", "binary-search"]
SIZE = (1440, 900)


def main(ids: list[str]) -> None:
    from manim import tempconfig
    from recorder import record
    from scenes import THEMES, BarsScene, GraphScene

    for name in ids:
        folder = OUT / name
        folder.mkdir(parents=True, exist_ok=True)
        if name in GRAPHS:
            source = (ROOT / "catalog" / "algorithms" / name / "solution.py").read_text(encoding="utf-8")
            trace_file = folder / "trace.json"
            trace_file.write_text(json.dumps(record(source), separators=(",", ":")) + "\n", encoding="utf-8", newline="\n")
        else:
            trace_file = ROOT / "frontend" / "src" / "data" / "traces" / f"{name}.json"
        tsx = ROOT / "frontend" / "node_modules" / "tsx" / "dist" / "cli.mjs"
        told = subprocess.run(["node", str(tsx), str(Path(__file__).parent / "pictures.mts"), str(trace_file), name],
                              check=True, capture_output=True, text=True, encoding="utf-8").stdout
        told = json.loads(told)
        if not any(told["states"]):
            raise SystemExit(f"{name}: the app draws no graph or bars for this recording")
        times = {}
        for theme in ("dark", "light"):
            with tempfile.TemporaryDirectory() as tmp, tempconfig({
                "pixel_width": SIZE[0], "pixel_height": SIZE[1], "frame_rate": 30, "frame_width": 16, "frame_height": 10,
                "media_dir": tmp, "disable_caching": True, "verbosity": "ERROR", "progress_bar": "none", "output_file": "movie",
                "format": "mov", "transparent": True,
            }):
                scene = (GraphScene if name in GRAPHS else BarsScene)()
                scene.states, scene.theme = told["states"], theme
                scene.render()
                times[theme] = scene.times
                # Lossless frames from Manim, laid on the app's own surface colour and
                # encoded once. A key frame twice a second keeps jumping instant.
                backdrop = f"color=c={THEMES[theme]['surface'].replace('#', '0x')}:s={SIZE[0]}x{SIZE[1]}:r=30,format=gbrp"
                subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", backdrop,
                                "-i", str(scene.renderer.file_writer.movie_file_path), "-filter_complex",
                                "[1]format=gbrap,unpremultiply=inplace=1[film];[0][film]overlay=format=gbrp:shortest=1,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-an",
                                "-c:v", "libx264", "-preset", "slower", "-tune", "animation", "-crf", "24", "-g", "15", "-bf", "0",
                                "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
                                "-movflags", "+faststart", str(folder / f"{theme}.mp4")], check=True)
        assert times["dark"] == times["light"]
        (folder / "movie.json").write_text(json.dumps({
            "fingerprint": told["fingerprint"], "times": times["dark"], "width": SIZE[0], "height": SIZE[1],
        }, separators=(",", ":")) + "\n", encoding="utf-8", newline="\n")
        sizes = [os.path.getsize(folder / f"{t}.mp4") // 1024 for t in ("dark", "light")]
        print(f"{name:18} {len(told['states']):4} steps  {times['dark'][-1]:5.1f} s  {sizes[0]} + {sizes[1]} KB", flush=True)


if __name__ == "__main__":
    main(sys.argv[1:] or GRAPHS + BARS)
