// Records one JavaScript program as a CodeFlow trace (shared/trace.ts).
//
// Runs INSIDE the JavaScript sandbox container, started by lang_runner.py. The
// program runs in a second Node process with the V8 inspector on the loopback
// interface; this process drives it over the Chrome DevTools Protocol:
//
//   * a breakpoint on every breakable position in the program's own file, so
//     every statement the program runs pauses, while Node's internals (and the
//     code behind console.log) never do;
//   * at each pause, the program's frames and variables are read with
//     Runtime.getProperties, which returns stored values only. Getters are
//     reported as getters and never run, and no toString/valueOf is ever called;
//   * object identity across steps comes from a WeakMap created before the
//     program's first line runs, holding only references this tracer captured,
//     so the program cannot change how it is read by patching built-ins.
//
// Usage: node tracer.mjs <program.js> <stdin file> <workdir> <maxSteps> <maxOutput> <seconds> <heapMb>
// Prints one JSON object: { runtime, reason, steps, error }.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [programPath, stdinPath, workdir, maxStepsArg, maxOutputArg, secondsArg, heapArg] = process.argv.slice(2);
const MAX_STEPS = Number(maxStepsArg) || 1000;
const MAX_OUTPUT = Number(maxOutputArg) || 10000;
const DEADLINE = Date.now() + (Number(secondsArg) || 8) * 1000;
const HEAP_MB = Number(heapArg) || 128;
const MAX_ITEMS = 100;
const MAX_DEPTH = 6;
const MAX_TEXT = 200;
const HIDDEN = new Set(['exports', 'require', 'module', '__filename', '__dirname']);

const outPath = path.join(workdir, 'stdout.txt');
const errPath = path.join(workdir, 'stderr.txt');
const programUrlEnd = '/' + path.basename(programPath);

let finishing = false;
function finish(result) {
  if (finishing) return new Promise(() => {});
  finishing = true;
  try { child.kill('SIGKILL'); } catch {}
  // A pipe may take the result in several writes: exit only once it is all out.
  process.stdout.write(JSON.stringify({ runtime: `Node.js ${process.version}`, ...result }), () => process.exit(0));
  return new Promise(() => {}); // nothing after a finish runs
}

function clip(text) {
  return text.length > MAX_TEXT ? text.slice(0, MAX_TEXT - 1) + '…' : text;
}

// ------------------------------------------------------------------ process

const child = spawn(process.execPath, [
  '--inspect-brk=127.0.0.1:0',
  `--max-old-space-size=${HEAP_MB}`,
  '--disallow-code-generation-from-strings',
  programPath,
], {
  stdio: [fs.openSync(stdinPath, 'r'), fs.openSync(outPath, 'w'), fs.openSync(errPath, 'w')],
  cwd: workdir,
  env: { PATH: process.env.PATH ?? '', HOME: workdir, NODE_OPTIONS: '' },
});
let exited = null;
child.on('exit', (code, signal) => { exited = { code, signal }; });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readText = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };

/** stderr without the inspector's own announcements. */
function programStderr() {
  return readText(errPath).split('\n')
    .filter((l) => !/^(Debugger listening on|Debugger attached|For help, see|Waiting for the debugger to disconnect)/.test(l))
    .join('\n');
}

let url = null;
while (!url) {
  const m = /ws:\/\/127\.0\.0\.1:\d+\/[\w-]+/.exec(readText(errPath));
  if (m) url = m[0];
  else if (exited || Date.now() > DEADLINE) await finish({ reason: 'runner', steps: [], error: { type: 'TracerError', message: 'The JavaScript runtime did not start.' } });
  else await sleep(5);
}

// --------------------------------------------------------------------- CDP

const ws = new WebSocket(url);
let nextId = 0;
const pending = new Map();
const pauses = [];
let pauseWaiter = null;
let userScript = null;
const scripts = new Map();

const post = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++nextId;
  pending.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params }));
  nudge();
});

/**
 * Node's inspector writes an answer in two small pieces, and TCP holds the
 * second back until the first is acknowledged, which the receiving side delays
 * by about 40 ms. Anything sent in the meantime carries the acknowledgement,
 * so while an answer is due a tiny request goes out every millisecond. That
 * turns 40 ms per step into 1 or 2.
 */
let nudging = false;
function nudge() {
  if (nudging) return;
  nudging = true;
  const again = () => {
    if (!pending.size && !awaitingPause) { nudging = false; return; }
    if (ws.readyState === WebSocket.OPEN) ws.send('{"id":0,"method":"Runtime.getIsolateId"}');
    setTimeout(again, 1);
  };
  setTimeout(again, 1);
}
let awaitingPause = false;

ws.onmessage = ({ data }) => {
  const m = JSON.parse(data);
  if (m.id === 0) return;
  if (m.id) {
    const p = pending.get(m.id);
    pending.delete(m.id);
    if (m.error) p?.reject(new Error(m.error.message)); else p?.resolve(m.result);
    return;
  }
  if (m.method === 'Debugger.scriptParsed') {
    scripts.set(m.params.scriptId, m.params.url);
    if (!userScript && m.params.url.endsWith(programUrlEnd)) userScript = m.params.scriptId;
  } else if (m.method === 'Debugger.paused') {
    pauses.push(m.params);
    pauseWaiter?.();
  }
};
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });

/** The next pause, or null when the program finished or the deadline passed. */
async function nextPause() {
  for (;;) {
    if (pauses.length) return pauses.shift();
    if (exited) return null;
    if (Date.now() > DEADLINE) return 'time';
    // Node keeps a finished program alive while a debugger is attached.
    if (readText(errPath).includes('Waiting for the debugger to disconnect')) return null;
    awaitingPause = true;
    nudge();
    await new Promise((resolve) => { pauseWaiter = resolve; setTimeout(resolve, 20); });
    pauseWaiter = null;
    awaitingPause = false;
  }
}

await post('Runtime.enable');
await post('Debugger.enable');
await post('Debugger.setPauseOnExceptions', { state: 'uncaught' });
await post('Debugger.setAsyncCallStackDepth', { maxDepth: 0 });
await post('Runtime.runIfWaitingForDebugger');

// ------------------------------------------------------------ value reading

let identity = null; // a function in the program's realm: object -> small integer

async function prepare() {
  // Evaluated before the program's first line, so every built-in captured here
  // is the original. Nothing is stored where the program can reach it.
  const made = await post('Runtime.evaluate', {
    expression: `(() => {
      const map = new WeakMap(), apply = Reflect.apply, get = WeakMap.prototype.get, set = WeakMap.prototype.set;
      let next = 0;
      return function (args) {
        let text = '';
        for (let i = 0; i < args.length; i++) {
          let id = apply(get, map, [args[i]]);
          if (id === undefined) { id = ++next; apply(set, map, [args[i], id]); }
          text += (i ? ',' : '') + id;
        }
        return text;
      };
    })()`,
    objectGroup: 'codeflow-keep',
  });
  identity = made.result.objectId;
}

/**
 * Stable identities for objects, in ONE call however many there are.
 *
 * Every call is a round trip to the paused program, so a step's objects are
 * all identified together, after they have been read.
 */
async function stableIds(objectIds) {
  if (!objectIds.length) return [];
  const r = await post('Runtime.callFunctionOn', {
    objectId: identity,
    functionDeclaration: 'function () { return this(arguments); }',
    arguments: objectIds.map((objectId) => ({ objectId })),
    returnByValue: true,
    silent: true,
  });
  return String(r.result.value).split(',').map(Number);
}

function functionName(obj) {
  const m = /^(?:async\s+)?function\s*\*?\s*([\w$]+)/.exec(obj.description ?? '');
  return m ? m[1] : null;
}

/** A Value, with objects to read queued in `queue` as [objectId, remote, depth]. */
function valueOf(remote, queue, depth, nameHint) {
  switch (remote.type) {
    case 'undefined': return { k: 'prim', t: 'NoneType', v: 'undefined', label: 'undefined' };
    case 'boolean': return { k: 'prim', t: 'bool', v: String(remote.value), label: 'boolean' };
    case 'string': return { k: 'prim', t: 'str', v: clip(JSON.stringify(remote.value)), label: 'string' };
    case 'number': {
      if (remote.unserializableValue !== undefined) return { k: 'prim', t: 'float', v: remote.unserializableValue, label: 'number' };
      const v = remote.value;
      return { k: 'prim', t: Number.isInteger(v) ? 'int' : 'float', v: String(v), label: 'number' };
    }
    case 'bigint': return { k: 'other', t: 'bigint', v: clip(remote.unserializableValue ?? remote.description ?? '') };
    case 'symbol': return { k: 'other', t: 'symbol', v: clip(remote.description ?? 'Symbol()') };
    case 'function': {
      if (/^class\b/.test(remote.description ?? '')) return { k: 'other', t: 'class', v: `class ${remote.className === 'Function' ? (nameHint ?? '') : remote.className}`.trim() };
      return { k: 'func', name: functionName(remote) ?? nameHint ?? 'anonymous' };
    }
    case 'object': {
      if (remote.subtype === 'null') return { k: 'prim', t: 'NoneType', v: 'null', label: 'null' };
      const readable = ['array', 'map', 'set', 'typedarray', undefined].includes(remote.subtype);
      if (!readable) {
        return { k: 'other', t: remote.className ?? 'object', v: clip(remote.description ?? remote.className ?? 'object') };
      }
      // Past the depth limit an object is still identified, so a cycle back to
      // one already shown is a reference; it is just not read again.
      const slot = { k: 'ref', id: -1 };
      queue.push({ objectId: remote.objectId, remote, depth, slot, read: depth < MAX_DEPTH });
      return slot;
    }
    default: return { k: 'other', t: remote.type, v: clip(remote.description ?? '') };
  }
}

async function props(objectId) {
  const r = await post('Runtime.getProperties', {
    objectId, ownProperties: true, accessorPropertiesOnly: false, generatePreview: false, objectGroup: 'step',
  });
  return r;
}

const MAX_OBJECTS = 400; // objects read per step, so a large graph cannot stall a step

/** Reads every queued object, then identifies them all at once and fills `heap`. */
async function readHeap(queue, heap) {
  const all = [];
  let read = 0;
  while (queue.length) {
    const entry = queue.shift();
    all.push(entry);
    if (entry.read && read < MAX_OBJECTS) {
      read += 1;
      entry.body = await readObject(entry.objectId, entry.remote, entry.depth, queue);
    } else {
      entry.read = false;
    }
  }
  const ids = await stableIds(all.map((e) => e.objectId));
  all.forEach((entry, i) => {
    entry.slot.id = ids[i];
    if (entry.read && !(String(ids[i]) in heap)) heap[String(ids[i])] = entry.body;
  });
  for (const entry of all) {
    if (!entry.read && !(String(entry.slot.id) in heap)) {
      // Never read and not shown elsewhere: named, not expanded.
      delete entry.slot.id;
      Object.assign(entry.slot, { k: 'other', t: entry.remote.className ?? 'object',
        v: clip(entry.remote.description ?? 'object') });
    }
  }
}

async function readObject(objectId, remote, depth, queue) {
  const { result, internalProperties = [] } = await props(objectId);
  const sub = remote.subtype;
  if (sub === 'array' || sub === 'typedarray') {
    const items = [];
    let truncated = false;
    for (const p of result) {
      if (!/^\d+$/.test(p.name)) continue;
      if (items.length >= MAX_ITEMS) { truncated = true; break; }
      // A hole or an index defined with a getter is shown, not run.
      items.push(p.value ? valueOf(p.value, queue, depth + 1) : { k: 'other', t: 'getter', v: '(getter not run)' });
    }
    const length = result.find((p) => p.name === 'length')?.value?.value;
    if (typeof length === 'number' && length > items.length) truncated = true;
    const out = { type: 'list', items, label: sub === 'array' ? 'Array' : remote.className };
    if (truncated) out.truncated = true;
    return out;
  }
  if (sub === 'map' || sub === 'set') {
    const entries = internalProperties.find((p) => p.name === '[[Entries]]')?.value;
    const pairs = [];
    let truncated = false;
    if (entries?.objectId) {
      const list = (await props(entries.objectId)).result.filter((p) => /^\d+$/.test(p.name));
      for (const e of list) {
        if (pairs.length >= MAX_ITEMS) { truncated = true; break; }
        const fields = (await props(e.value.objectId)).result;
        const key = fields.find((f) => f.name === 'key')?.value;
        const val = fields.find((f) => f.name === 'value')?.value;
        pairs.push([key && valueOf(key, queue, depth + 1), val && valueOf(val, queue, depth + 1)]);
      }
    }
    if (sub === 'set') {
      const out = { type: 'set', items: pairs.map(([, v]) => v).filter(Boolean), label: 'Set' };
      if (truncated) out.truncated = true;
      return out;
    }
    const out = { type: 'dict', entries: pairs.filter(([k, v]) => k && v), label: 'Map' };
    if (truncated) out.truncated = true;
    return out;
  }
  const fields = [];
  let truncated = false;
  for (const p of result) {
    if (!p.enumerable || p.symbol || p.name === '__proto__') continue;
    if (fields.length >= MAX_ITEMS) { truncated = true; break; }
    const value = p.value ? valueOf(p.value, queue, depth + 1, p.name)
      : { k: 'other', t: 'getter', v: '(getter not run)' };
    fields.push({ name: clip(p.name), value });
  }
  const out = { type: 'object', className: clip(remote.className || 'Object'), fields };
  if (truncated) out.truncated = true;
  return out;
}

// -------------------------------------------------------------- recording

const steps = [];
const frameStack = []; // { id, key, returned }
let frameCounter = 0;
const lastLine = new Map(); // frame id -> last recorded line
const visited = new Map(); // frame id -> pause positions seen in the current run of that line
let endCandidate = null;
let lastOutput = '';

function isUser(cf) { return cf.location.scriptId === userScript; }
const keyOf = (cf) => `${cf.functionLocation?.lineNumber}:${cf.functionLocation?.columnNumber}`;
const isModule = (cf, i) => i === 0 && !cf.functionName && cf.functionLocation?.lineNumber === 0 && cf.functionLocation?.columnNumber === 0;
const sourceLines = fs.readFileSync(programPath, 'utf8').split('\n');

function stdoutNow() {
  const text = readText(outPath);
  return text;
}

/** Variables of one call frame, innermost binding of each name. */
async function frameLocals(cf, moduleFrame, queue) {
  const seen = new Set();
  const out = [];
  if (!moduleFrame && cf.this?.type === 'object' && cf.this.subtype !== 'null'
      && !['Object', 'global', 'Window', 'Module'].includes(cf.this.className)) {
    out.push({ name: 'this', value: valueOf(cf.this, queue, 0) });
    seen.add('this');
  }
  const scopes = cf.scopeChain.filter((s) => s.type === 'local' || s.type === 'block' || (moduleFrame && s.type === 'script'));
  // Outer bindings first, as a reader meets them; inner ones shadow.
  const lists = [];
  for (const scope of scopes) lists.push((await props(scope.object.objectId)).result);
  const chosen = new Map();
  for (const list of lists) for (const p of list) if (!chosen.has(p.name)) chosen.set(p.name, p);
  for (const list of lists.reverse()) {
    for (const p of list) {
      if (seen.has(p.name) || chosen.get(p.name) !== p) continue;
      seen.add(p.name);
      if (moduleFrame && HIDDEN.has(p.name)) continue;
      if (!p.value) continue; // declared with let/const but not reached yet
      out.push({ name: p.name, value: valueOf(p.value, queue, 0, p.name) });
    }
  }
  return out;
}

/** A step from the program's frames, outermost first. */
async function snapshot(user, event, overrideTopLine, returning) {
  const queue = [];
  const frames = [];
  for (let i = 0; i < user.length; i++) {
    const cf = user[i];
    const moduleFrame = isModule(cf, i);
    frames.push({
      id: frameStack[i].id,
      name: moduleFrame ? '<module>' : (cf.functionName || 'anonymous'),
      line: cf.location.lineNumber + 1,
      locals: await frameLocals(cf, moduleFrame, queue),
    });
  }
  if (overrideTopLine) frames[frames.length - 1].line = overrideTopLine;
  const returnValue = returning === undefined ? undefined : valueOf(returning, queue, 0);
  const heap = {};
  await readHeap(queue, heap);
  await post('Runtime.releaseObjectGroup', { objectGroup: 'step' });
  const step = { event, line: frames[frames.length - 1].line, frames, heap, stdout: lastOutput };
  if (returnValue) step.returnValue = returnValue;
  return step;
}

function syncFrames(user) {
  // Frames are matched to the previous pause by function; a frame seen
  // returning is never matched again, so a fresh call gets a fresh id.
  let keep = 0;
  while (keep < frameStack.length && keep < user.length && frameStack[keep].key === keyOf(user[keep]) && !frameStack[keep].returned) keep++;
  frameStack.length = keep;
  const added = [];
  for (let i = keep; i < user.length; i++) {
    frameStack.push({ id: ++frameCounter, key: keyOf(user[i]), returned: false });
    added.push(i);
  }
  return added;
}

function push(step) {
  steps.push(step);
  return steps.length >= MAX_STEPS;
}

function stop(reason, error) {
  return finish({ reason, steps, error, stderr: programStderr().slice(-2000) });
}

async function errorOf(data) {
  if (!data) return { type: 'Error', message: '' };
  if (data.type !== 'object' || data.subtype === 'null') {
    const v = valueOf(data, [], MAX_DEPTH);
    return { type: 'Uncaught', message: v.v ?? '' };
  }
  let message = '';
  try {
    const own = (await props(data.objectId)).result.find((p) => p.name === 'message');
    if (own?.value?.type === 'string') message = own.value.value;
  } catch {}
  return { type: data.className || 'Error', message: clip(message) };
}

let armed = false;
for (;;) {
  const pause = await nextPause();
  if (pause === 'time') await stop('time');
  if (pause === null) break;
  if (!armed) {
    armed = true;
    await prepare();
    if (userScript) {
      const r = await post('Debugger.getPossibleBreakpoints', { start: { scriptId: userScript, lineNumber: 0, columnNumber: 0 } });
      for (const loc of r.locations) {
        await post('Debugger.setBreakpoint', { location: { scriptId: loc.scriptId, lineNumber: loc.lineNumber, columnNumber: loc.columnNumber } });
      }
    }
  }
  const callFrames = pause.callFrames;
  if (!callFrames.length || !isUser(callFrames[0])) { await post('Debugger.resume'); continue; }

  lastOutput = stdoutNow();
  if (Buffer.byteLength(lastOutput) > MAX_OUTPUT) await stop('output');

  const user = callFrames.filter(isUser).reverse();
  const added = syncFrames(user);
  const top = frameStack[frameStack.length - 1];

  // A new call: one `call` step per new frame, on the function's own line.
  for (const at of added) {
    if (at === 0 && isModule(user[0], 0)) continue;
    const fnLine = (user[at].functionLocation?.lineNumber ?? user[at].location.lineNumber) + 1;
    if (push(await snapshot(user.slice(0, at + 1), 'call', fnLine))) await stop('steps');
  }

  if (pause.reason === 'exception' || pause.reason === 'promiseRejection') {
    const error = await errorOf(pause.data);
    const step = await snapshot(user, 'exception');
    step.error = error;
    steps.push(step);
    await stop('error', { type: error.type, message: error.message, line: step.line });
  }

  const returning = callFrames[0].returnValue;
  if (returning !== undefined) {
    const topIsOutermost = frameStack.length === 1;
    const line = lastLine.get(top.id) ?? callFrames[0].location.lineNumber + 1;
    const ownLine = callFrames[0].location.lineNumber + 1;
    // An implicit return pauses on the closing brace; show the last line run.
    const shown = /^\s*}/.test(sourceLines[ownLine - 1] ?? '') ? line : ownLine;
    if (topIsOutermost) {
      endCandidate = await snapshot(user, 'end', shown);
    } else {
      if (push(await snapshot(user, 'return', shown, returning))) await stop('steps');
    }
    top.returned = true;
  } else {
    // V8 pauses at several positions on one line. They are one step, like a
    // Python line event, until a position repeats: then the line is running
    // again (the next pass of a loop written on one line).
    const line = callFrames[0].location.lineNumber + 1;
    const position = callFrames[0].location.columnNumber;
    const seen = visited.get(top.id);
    if (lastLine.get(top.id) !== line || !seen || seen.has(position)) {
      lastLine.set(top.id, line);
      visited.set(top.id, new Set([position]));
      if (push(await snapshot(user, 'line'))) await stop('steps');
    } else {
      seen.add(position);
    }
  }
  await post('Debugger.resume');
}

// The program finished (or its process ended on its own).
lastOutput = stdoutNow();
if (Buffer.byteLength(lastOutput) > MAX_OUTPUT) await stop('output');
const stderr = programStderr();
if (exited && exited.code !== 0 && !endCandidate) {
  if (/heap out of memory|Reached heap limit/i.test(stderr)) await stop('memory');
  await stop('crashed', { type: 'ProcessExit', message: clip(stderr.trim().split('\n').pop() ?? '') });
}
if (endCandidate) {
  endCandidate.stdout = lastOutput;
  steps.push(endCandidate);
} else if (steps.length) {
  const last = steps[steps.length - 1];
  steps.push({ ...last, event: 'end', stdout: lastOutput, returnValue: undefined, error: undefined });
  delete steps[steps.length - 1].returnValue;
  delete steps[steps.length - 1].error;
}
try { ws.close(); } catch {}
try { child.kill('SIGKILL'); } catch {}
await finish({ reason: 'completed', steps, stderr: stderr.slice(-2000) });
