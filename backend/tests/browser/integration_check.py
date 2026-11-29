"""End-to-end check: a real browser driving the real UI against a real backend.

Not collected by pytest (the filename does not start with test_), because it
needs three things the unit tests do not: a built frontend, a running backend
and Playwright. Run it by hand after a change to the run flow.

    # 1. install Playwright once
    pip install playwright && playwright install chromium

    # 2. start a backend. Either the real one (needs Docker):
    cd backend && uvicorn app.main:app --port 8000
    #    or the test shim, which needs no Docker:
    cd backend && PORT=8111 python tests/integration_server.py

    # 3. serve the frontend, pointed at that backend
    cd frontend && VITE_CODEFLOW_API=http://127.0.0.1:8111 npm run dev

    # 4. run this
    CODEFLOW_URL=http://127.0.0.1:5173 python backend/tests/browser/integration_check.py

Exits non-zero if any check fails.
"""
import os
import sys

import json, re, time
from playwright.sync_api import sync_playwright

URL = os.environ.get("CODEFLOW_URL", "http://127.0.0.1:5173")
BROWSER = os.environ.get("CODEFLOW_CHROME")  # optional explicit Chrome path
res=[]; errs=[]
def check(name, ok, extra=''):
    res.append((ok,name,extra))
with sync_playwright() as p:
    b = p.chromium.launch(**({"executable_path": BROWSER} if BROWSER else {}))
    pg=b.new_page(viewport={'width':1440,'height':900})
    pg.route(re.compile(r'https://fonts\..*'), lambda r:r.abort())
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('console', lambda m: m.type=='error' and 'ERR_FAILED' not in m.text and 'favicon' not in m.text and errs.append(m.text))

    def open_ws(sample='sum-list'):
        pg.goto(URL+'#/'); pg.goto(URL+f'#/workspace/{sample}'); pg.wait_for_selector('.runpanel')
        pg.wait_for_function("document.querySelector('.runpanel button') && !document.querySelector('.runpanel button').disabled", timeout=10000)

    def set_code(src):
        # fill() sets the value directly; typing would trigger the editor's
        # auto-indent and silently change the program under test.
        pg.fill('.editor textarea', src)
        assert pg.input_value('.editor textarea') == src

    def run_and_wait():
        pg.click('text=Visualize')
        pg.wait_for_function("!document.querySelector('.runpanel button[aria-busy=\"true\"]')", timeout=30000)
        pg.wait_for_timeout(250)

    # Phase 1 still works with no interaction
    open_ws('bubble-sort')
    check('phase 1 sample still plays', 'Step 1 of 38' in pg.inner_text('.transport-count'))
    for _ in range(6): pg.click('[aria-label="Next step"]')
    check('phase 1 stepping unaffected', 'Step 7 of 38' in pg.inner_text('.transport-count'))

    # Backend reachable -> Visualize enabled
    open_ws()
    check('visualize enabled when backend up', pg.is_enabled('text=Visualize'))

    # Run new code
    set_code("nums = [4, 1, 3]\nbest = nums[0]\nfor n in nums:\n    if n > best:\n        best = n\nprint('max', best)\n")
    check('stale shows hint', 'You changed the code' in pg.inner_text('.runpanel'))
    run_and_wait()
    txt = pg.inner_text('.runpanel')
    check('ran to the end', 'Your program ran to the end.' in txt, txt[:120])
    check('runtime reported', 'CPython' in txt)
    total = pg.inner_text('.transport-count')
    steps = int(total.split(' of ')[1])
    check('new trace loaded', total.startswith('Step 1 of') and steps != 15, total)
    pg.screenshot(path='integration-ok.png')
    # step to the end and confirm real output
    for _ in range(40):
        if not pg.is_enabled('[aria-label="Next step"]'): break
        pg.click('[aria-label="Next step"]')
    check('real output shown', 'max 4' in pg.inner_text('.pane-data'), repr(pg.inner_text('.pane-data')[-160:]))
    check('variables from my code', 'best' in pg.inner_text('.pane-data'))

    # Syntax error
    set_code("x = 1\nif x\n    print(x)\n")
    run_and_wait()
    t = pg.inner_text('.runpanel')
    check('syntax error explained', 'could not read your program' in t and 'line 2' in t, t[:160])
    check('syntax error highlighted in editor', pg.locator('.editor-band-error').count() == 1)
    pg.screenshot(path='integration-syntax-error.png')

    # Runtime error -> trace still shown
    set_code("items = [1, 2]\nprint(items[7])\n")
    run_and_wait()
    t = pg.inner_text('.runpanel')
    check('runtime error named', 'IndexError' in t, t[:160])
    check('runtime error still gives a trace', pg.locator('.flowmap').count() > 0)
    for _ in range(12):
        if not pg.is_enabled('[aria-label="Next step"]'): break
        pg.click('[aria-label="Next step"]')
    check('error step explained', 'IndexError' in pg.inner_text('.explanation'))
    pg.screenshot(path='integration-runtime-error.png')

    # stdin
    set_code("name = input()\ntimes = int(input())\nprint(name * times)\n")
    pg.click('.stdin summary')
    pg.fill('.stdin textarea', 'ab\n3')
    run_and_wait()
    check('stdin delivered', 'ran to the end' in pg.inner_text('.runpanel'))
    for _ in range(10):
        if not pg.is_enabled('[aria-label="Next step"]'): break
        pg.click('[aria-label="Next step"]')
    check('stdin output correct', 'ababab' in pg.inner_text('.pane-data'), pg.inner_text('.pane-data')[-100:])

    # infinite loop -> truncated, not a hang
    set_code("n = 0\nwhile True:\n    n = n + 1\n")
    start=time.time(); run_and_wait(); took=time.time()-start
    t = pg.inner_text('.runpanel')
    check('infinite loop truncated', 'Recording stopped' in t, t[:140])
    check('infinite loop did not hang the ui', took < 25, f'{took:.1f}s')

    # unsupported language
    pg.select_option('.topbar label:nth-of-type(2) select','java')
    check('java marked not runnable', 'cannot be run yet' in pg.inner_text('.runpanel'))
    check('visualize disabled for java', pg.is_disabled('text=Visualize'))
    pg.select_option('.topbar label:nth-of-type(2) select','python')

    # restore
    pg.click('text=Back to the example')
    check('restore brings back the sample', 'numbers = [4, 8, 15, 16, 23]' in pg.input_value('textarea'))
    check('restore clears the banner', pg.locator('.banner').count()==0)
    check('sample plays again', pg.is_enabled('[aria-label="Next step"]'))

    # challenge mode on a live trace
    set_code("total = 0\nfor i in [5, 6]:\n    total = total + i\nprint(total)\n")
    run_and_wait()
    pg.get_by_role('button', name='Challenge', exact=True).click()
    asked=0
    for _ in range(80):
        opts=pg.locator('.option:not([disabled])')
        if opts.count(): opts.first.click(); pg.get_by_role('button',name='Run this step').click(); asked+=1
        elif pg.is_enabled('[aria-label="Next step"]'): pg.click('[aria-label="Next step"]')
        else: break
    check('challenge works on my own code', asked>0 and 'You finished' in pg.inner_text('.challenge'), f'{asked} questions')
    b.close()
failed = [(n, e) for ok, n, e in res if not ok]
for name, extra in failed:
    print("FAIL:", name, extra)
print(f"{len(res) - len(failed)} of {len(res)} integration checks passed")
if errs:
    print("page errors:", errs[:5])
sys.exit(1 if failed or errs else 0)
