# Design system

White surfaces, near-black ink cards, one burnt-orange accent, Onest beside JetBrains Mono. Light is the default theme, dark is the second.

| File (frontend/src/styles) | What it holds |
| --- | --- |
| `tokens.css` | Colours for both themes, type and space scales, control heights, radii, durations |
| `base.css` | Page defaults, buttons, logo, code colours, list cells |
| `components.css` | Header, icon buttons, inputs, segmented choices, chips, tabs, tags, notices, empty states, page layout, code blocks |
| `workspace.css` | The drawings and panels inside the workspace |
| `ws.css` | The workspace layout: editor, canvas, step line, details, playback |
| `pages.css` | Explore and Learn |
| `landing.css`, `fx.css` | The landing page and its arrivals |

## Rules

- **Two families of colour that never mix.** Interface: `--action` (filled buttons) and `--accent` (brand, focus, the current place, in small amounts). What a program is doing: amber runs next, teal just changed, blue is pointed at or new, violet is in its final place, red is an error.
- **`.ink` makes one card dark** by giving it the dark theme's values, so everything inside it just works. The editor is always an ink card.
- **One filled pill per view**, for its main action. A chosen option is a neutral fill.
- **The workspace is cards on a tray** (`--tray`), one gap apart. The gap between editor and canvas is the resize handle.
- **`--surface` is also the background of the Manim movies.** Changing it means rendering the movies again (`scripts/manim`).
- **The header is `components/AppNav.tsx` on every page**, and it opens the full-screen menu (`NavMenu.tsx`), the only navigation below 1024px. A page adds its own control as a child.

## Fitting a visualization to the canvas

`.ws-canvas-body` is a CSS size container that fills whatever height the other rows leave. Nothing in it is placed with margins or fixed offsets.

- Ordinary content (lists, tables, stack frames, Hanoi, Fibonacci, decisions) goes through `components/workspace/Stage.tsx`. It lays the content out at the largest scale that fits both ways, wraps long lists onto rows, centres it, and scrolls only when the smallest readable size is still too big. During one recording the scale only goes down, so the picture never pumps.
- Bars, graphs and linked nodes draw themselves to the container (`100cqh`, or an SVG framed around its content). Movies use `object-fit: contain`.

A new drawing needs neither: return it from `AlgorithmView`, and Stage fits it. Add its id to `drawsToSize` in `pages/Workspace.tsx` only if it fills the canvas by itself.

## Motion

Movement shows what the recording says happened at this step: a swap, an edge crossed, a frame pushed, a value changed. It starts from a step change and ends before the next step. In the app, everything else only changes colour or nudges on hover. The landing page also has an intro (once per visit), smooth scrolling (Lenis, that page only) and the hero's brush, which uncovers tiles drawn from the recorded bubble sort. `prefers-reduced-motion` turns all of it off.
