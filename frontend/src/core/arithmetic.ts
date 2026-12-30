import type { TraceLanguage } from '../../../shared/trace';

/**
 * A small reader of one-line arithmetic: `rev * 10 + d`, `n % i == 0`.
 *
 * It exists to say which recorded values a calculation used ("12 * 10 + 3"),
 * never to find out what a program does. core/facts.ts compares every result
 * with what the recording shows and drops the calculation when they differ, so
 * anything this reader gets wrong is simply not shown.
 *
 * What it cannot read (a method call, a lambda, a string built from parts) is
 * null. No code is run.
 */

export type Num = bigint | number;
export type Val = Num | boolean | string;

export type Node =
  | { k: 'lit'; value: Val; text: string }
  | { k: 'name'; name: string }
  | { k: 'index'; list: Node; at: Node }
  | { k: 'call'; name: string; args: Node[] }
  | { k: 'group'; inner: Node }
  | { k: 'unary'; op: string; right: Node }
  | { k: 'binary'; op: string; left: Node; right: Node };

type Token = { t: 'num' | 'id' | 'op' | 'str'; s: string };

const PYTHON_OPERATORS = /^(?:\*\*|\/\/|==|!=|<=|>=|<<|>>|[-+*%/<>()[\],&|^])/;
const OPERATORS = /^(?:===|!==|\*\*|==|!=|<=|>=|&&|\|\||<<|>>|[-+*%/<>()[\],!&|^])/;

function tokenize(text: string, language: TraceLanguage): Token[] | null {
  const out: Token[] = [];
  let rest = text.trim();
  while (rest) {
    let m: RegExpExecArray | null;
    if (/^(\+\+|--)/.test(rest)) return null; // changes a variable in the middle of a calculation
    if ((m = /^\d[\d_]*(?:\.\d+)?(?:[eE][-+]?\d+)?[lLuUfFdD]*(?![\w.])/.exec(rest))) out.push({ t: 'num', s: m[0] });
    else if ((m = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*/.exec(rest))) out.push({ t: 'id', s: m[0] });
    else if ((m = /^'[^'\\]*'|^"[^"\\]*"/.exec(rest))) out.push({ t: 'str', s: m[0] });
    else if ((m = (language === 'python' ? PYTHON_OPERATORS : OPERATORS).exec(rest))) out.push({ t: 'op', s: m[0] });
    else return null;
    rest = rest.slice(m[0].length).trimStart();
  }
  return out;
}

const LEVELS: string[][] = [
  ['||', 'or'], ['&&', 'and'], ['not'], ['==', '!=', '===', '!==', '<', '<=', '>', '>='],
  ['|'], ['^'], ['&'], ['<<', '>>'], ['+', '-'], ['*', '/', '//', '%'],
];
const WORDS = new Set(['and', 'or', 'not']);
const CASTS = new Set(['int', 'long', 'double', 'float', 'short']);

/** The expression in `text`, or null when it holds anything this reader does not know. */
export function parseExpression(text: string, language: TraceLanguage): Node | null {
  const tokens = tokenize(text, language);
  if (!tokens?.length) return null;
  let i = 0;
  const is = (s: string) => tokens[i]?.s === s && tokens[i].t !== 'str';
  class Unknown extends Error {}
  const need = (s: string) => { if (!is(s)) throw new Unknown(); i++; };

  function level(n: number): Node {
    if (n === LEVELS.length) return unary();
    if (LEVELS[n][0] === 'not') {
      if (is('not')) { i++; return { k: 'unary', op: 'not', right: level(n) }; }
      return level(n + 1);
    }
    let left = level(n + 1);
    while (tokens![i] && tokens![i].t !== 'str' && LEVELS[n].includes(tokens![i].s)) {
      const op = tokens![i++].s;
      const right = level(n + 1);
      // Outside Python, `a & 1 == 0` means `a & (1 == 0)`. Rather than guess, such a mixture needs brackets.
      if (n === 3 && language !== 'python' && [left, right].some((x) => x.k === 'binary' && '&|^'.includes(x.op))) throw new Unknown();
      left = { k: 'binary', op, left, right };
      // `a < b < c` chains only in Python and means something else elsewhere.
      if (n === 3 && tokens![i] && LEVELS[3].includes(tokens![i].s)) throw new Unknown();
    }
    return left;
  }
  function unary(): Node {
    if (is('-') || is('+') || is('!')) { const op = tokens![i++].s; return { k: 'unary', op, right: unary() }; }
    // A cast: (double) total
    if (is('(') && tokens![i + 1]?.t === 'id' && CASTS.has(tokens![i + 1].s) && tokens![i + 2]?.s === ')') {
      const name = tokens![i + 1].s; i += 3;
      return { k: 'call', name: `(${name})`, args: [unary()] };
    }
    const base = primary();
    if (is('**')) { i++; return { k: 'binary', op: '**', left: base, right: unary() }; }
    return base;
  }
  function primary(): Node {
    const token = tokens![i];
    if (!token) throw new Unknown();
    if (token.t === 'num') {
      i++;
      const plain = token.s.replace(/[_lLuU]/g, '').replace(/[fFdD]$/, '');
      const whole = /^\d+$/.test(plain) && !/[fFdD]$/.test(token.s);
      return { k: 'lit', value: whole ? BigInt(plain) : Number(plain), text: token.s };
    }
    if (token.t === 'str') { i++; return { k: 'lit', value: token.s.slice(1, -1), text: token.s }; }
    if (is('(')) { i++; const inner = level(0); need(')'); return { k: 'group', inner }; }
    if (token.t !== 'id' || WORDS.has(token.s)) throw new Unknown();
    i++;
    if (/^(true|True)$/.test(token.s)) return { k: 'lit', value: true, text: token.s };
    if (/^(false|False)$/.test(token.s)) return { k: 'lit', value: false, text: token.s };
    if (is('(')) {
      i++;
      const args: Node[] = [];
      if (!is(')')) { args.push(level(0)); while (is(',')) { i++; args.push(level(0)); } }
      need(')');
      return { k: 'call', name: token.s, args };
    }
    if (token.s.includes('.')) throw new Unknown();
    let node: Node = { k: 'name', name: token.s };
    while (is('[')) { i++; const at = level(0); need(']'); node = { k: 'index', list: node, at }; }
    return node;
  }
  try {
    const node = level(0);
    return i === tokens.length ? node : null;
  } catch (e) {
    if (e instanceof Unknown) return null;
    throw e;
  }
}

// ------------------------------------------------------------ evaluation

export interface Environment {
  language: TraceLanguage;
  /** A variable's recorded value, or undefined when it has none this reader can use. */
  name(name: string): Val | undefined;
  /** `list[at]`, as recorded. */
  index(list: Node, at: Val): Val | undefined;
  /** What a call to one of the program's own functions returned, as recorded. */
  call(name: string, args: (Val | undefined)[]): Val | undefined;
}

const isNum = (v: Val | undefined): v is Num => typeof v === 'bigint' || typeof v === 'number';
const asNumber = (v: Num): number => Number(v);

/** A number as the recordings write it: whole numbers without a point, others as they are. */
export function numText(v: Val): string {
  if (typeof v === 'bigint') return v.toString();
  if (typeof v === 'number') return Number.isInteger(v) && Math.abs(v) < 1e21 ? v.toFixed(1) : String(v);
  return typeof v === 'string' ? `'${v}'` : String(v);
}

function truthy(v: Val): boolean {
  return typeof v === 'bigint' ? v !== 0n : typeof v === 'number' ? v !== 0 : typeof v === 'string' ? v !== '' : v;
}

/** JavaScript has one number type; whole results are compared as whole numbers. */
function settle(v: number, language: TraceLanguage): Num {
  return language === 'javascript' && Number.isSafeInteger(v) ? BigInt(v) : v;
}

function divideDown(a: bigint, b: bigint): bigint {
  const q = a / b;
  return a % b !== 0n && (a < 0n) !== (b < 0n) ? q - 1n : q;
}

export function remainder(a: bigint, b: bigint, language: TraceLanguage): bigint {
  const r = a % b;
  return language === 'python' && r !== 0n && (r < 0n) !== (b < 0n) ? r + b : r;
}

function calculate(op: string, a: Num, b: Num, language: TraceLanguage): Num | undefined {
  if (typeof a === 'bigint' && typeof b === 'bigint') {
    switch (op) {
      case '+': return a + b;
      case '-': return a - b;
      case '*': return a * b;
      case '%': return b === 0n ? undefined : remainder(a, b, language);
      case '//': return b === 0n ? undefined : divideDown(a, b);
      case '/':
        if (b === 0n) return undefined;
        if (language === 'python' || language === 'javascript') return settle(asNumber(a) / asNumber(b), language);
        return a / b;
      case '**': return b >= 0n && b < 4096n ? a ** b : undefined;
      case '&': return a & b;
      case '|': return a | b;
      case '^': return a ^ b;
      case '<<': return b >= 0n && b < 64n ? a << b : undefined;
      case '>>': return b >= 0n && b < 64n ? a >> b : undefined;
    }
    return undefined;
  }
  const [x, y] = [asNumber(a), asNumber(b)];
  switch (op) {
    case '+': return settle(x + y, language);
    case '-': return settle(x - y, language);
    case '*': return settle(x * y, language);
    case '/': return y === 0 ? undefined : settle(x / y, language);
    case '//': return y === 0 ? undefined : Math.floor(x / y);
    case '%': return y === 0 ? undefined : settle(language === 'python' ? ((x % y) + y) % y : x % y, language);
    case '**': return settle(x ** y, language);
  }
  return undefined;
}

function compare(op: string, a: Val, b: Val): boolean | undefined {
  if (isNum(a) !== isNum(b)) return undefined;
  switch (op) {
    // Loose equality on purpose: 3n == 3 compares a whole number with a decimal one.
    case '==': case '===': return a == b; // eslint-disable-line eqeqeq
    case '!=': case '!==': return a != b; // eslint-disable-line eqeqeq
    case '<': return a < b;
    case '<=': return a <= b;
    case '>': return a > b;
    case '>=': return a >= b;
  }
  return undefined;
}

const toWhole = (v: Val | undefined): bigint | undefined => {
  if (typeof v === 'bigint') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? BigInt(Math.trunc(v)) : undefined;
  return typeof v === 'string' && /^\s*-?\d+\s*$/.test(v) ? BigInt(v.trim()) : undefined;
};

/** Library functions with one obvious meaning. Everything else must be a call the recording shows. */
const LIBRARY: Record<string, (args: Val[]) => Val | undefined> = {
  int: ([a]) => toWhole(a),
  '(int)': ([a]) => toWhole(a), '(long)': ([a]) => toWhole(a), '(short)': ([a]) => toWhole(a),
  '(double)': ([a]) => (isNum(a) ? asNumber(a) : undefined), '(float)': ([a]) => (isNum(a) ? asNumber(a) : undefined),
  float: ([a]) => (isNum(a) ? asNumber(a) : undefined),
  Number: ([a]) => toWhole(a), parseInt: ([a]) => toWhole(a),
  'Math.trunc': ([a]) => toWhole(a),
  'Math.floor': ([a]) => (typeof a === 'bigint' ? a : typeof a === 'number' ? BigInt(Math.floor(a)) : undefined),
  abs: ([a]) => (typeof a === 'bigint' ? (a < 0n ? -a : a) : typeof a === 'number' ? Math.abs(a) : undefined),
};
LIBRARY['Math.abs'] = LIBRARY.abs;
const POWER: Record<string, true> = { pow: true, 'Math.pow': true, 'std::pow': true };

export interface Evaluated {
  /** What `node` came to, or undefined when a part has no recorded value. */
  value: Val | undefined;
  /** The source with every variable replaced by its recorded value. */
  shown: string;
  /** Every remainder that was really worked out on the way. */
  remainders: Remainder[];
}

/** One `dividend % divisor` with the values it had. */
export interface Remainder {
  dividend: string; divisor: string; remainder: string;
  dividendName: string | null; divisorName: string | null;
}

export function evaluate(node: Node, env: Environment): Evaluated {
  const remainders: Remainder[] = [];
  const names = (n: Node): string | null => (n.k === 'name' ? n.name : n.k === 'group' ? names(n.inner) : null);

  /** `live` is false for the part of `a and b` the program never reached. */
  function go(n: Node, live: boolean): { value: Val | undefined; shown: string } {
    switch (n.k) {
      case 'lit': return { value: n.value, shown: n.text };
      case 'name': {
        const value = env.name(n.name);
        return { value, shown: value === undefined ? n.name : numText(value) };
      }
      case 'index': {
        const at = go(n.at, live);
        const value = at.value === undefined ? undefined : env.index(n.list, at.value);
        return { value, shown: value === undefined ? `${write(n.list)}[${at.shown}]` : numText(value) };
      }
      case 'group': {
        const inner = go(n.inner, live);
        // (n) and (-3) read better without the brackets once they are one value.
        return { value: inner.value, shown: n.inner.k === 'binary' ? `(${inner.shown})` : inner.shown };
      }
      case 'call': {
        const args = n.args.map((a) => go(a, live));
        const values = args.map((a) => a.value);
        const known = values.every((v): v is Val => v !== undefined);
        const cast = n.name.startsWith('(');
        const text = cast ? `${n.name}${args[0].shown}` : `${n.name}(${args.map((a) => a.shown).join(', ')})`;
        const recorded = live && !cast ? env.call(n.name, values) : undefined;
        if (recorded !== undefined) return { value: recorded, shown: text };
        if (known && POWER[n.name] && isNum(values[0]) && isNum(values[1])) {
          const p = calculate('**', values[0], values[1], env.language);
          return { value: p === undefined ? undefined : env.language === 'java' || env.language === 'c' || env.language === 'cpp' ? asNumber(p) : p, shown: text };
        }
        const f = Object.hasOwn(LIBRARY, n.name) ? LIBRARY[n.name] : undefined;
        return { value: known && f ? f(values) : undefined, shown: text };
      }
      case 'unary': {
        const right = go(n.right, live);
        const shown = n.op === 'not' ? `not ${right.shown}` : `${n.op}${right.shown}`;
        if (right.value === undefined) return { value: undefined, shown };
        if (n.op === '!' || n.op === 'not') return { value: !truthy(right.value), shown };
        return { value: isNum(right.value) ? (n.op === '-' ? -right.value : right.value) : undefined, shown };
      }
      case 'binary': {
        const left = go(n.left, live);
        const word = n.op;
        if (word === '&&' || word === 'and' || word === '||' || word === 'or') {
          const stops = left.value !== undefined && truthy(left.value) === (word === '||' || word === 'or');
          const right = go(n.right, live && !stops && left.value !== undefined);
          const value = left.value === undefined ? undefined : stops ? truthy(left.value) : right.value === undefined ? undefined : truthy(right.value);
          return { value, shown: `${left.shown} ${word} ${right.shown}` };
        }
        const right = go(n.right, live);
        const shown = `${left.shown} ${word} ${right.shown}`;
        if (left.value === undefined || right.value === undefined) return { value: undefined, shown };
        if (LEVELS[3].includes(word)) return { value: compare(word, left.value, right.value), shown };
        if (!isNum(left.value) || !isNum(right.value)) return { value: undefined, shown };
        const value = calculate(word, left.value, right.value, env.language);
        if (word === '%' && live && value !== undefined) {
          remainders.push({
            dividend: numText(left.value), divisor: numText(right.value), remainder: numText(value),
            dividendName: names(n.left), divisorName: names(n.right),
          });
        }
        return { value, shown };
      }
    }
  }
  const { value, shown } = go(node, true);
  return { value, shown, remainders };
}

/** An expression back as text, with single spaces. */
export function write(n: Node): string {
  switch (n.k) {
    case 'lit': return n.text;
    case 'name': return n.name;
    case 'index': return `${write(n.list)}[${write(n.at)}]`;
    case 'group': return `(${write(n.inner)})`;
    case 'call': return n.name.startsWith('(') ? `${n.name}${write(n.args[0])}` : `${n.name}(${n.args.map(write).join(', ')})`;
    case 'unary': return n.op === 'not' ? `not ${write(n.right)}` : `${n.op}${write(n.right)}`;
    case 'binary': return `${write(n.left)} ${n.op} ${write(n.right)}`;
  }
}

/** Every node of an expression, itself included. */
export function parts(n: Node): Node[] {
  switch (n.k) {
    case 'lit': case 'name': return [n];
    case 'index': return [n, ...parts(n.list), ...parts(n.at)];
    case 'group': return [n, ...parts(n.inner)];
    case 'call': return [n, ...n.args.flatMap(parts)];
    case 'unary': return [n, ...parts(n.right)];
    case 'binary': return [n, ...parts(n.left), ...parts(n.right)];
  }
}

// ------------------------------------------------------------ statements

export type Statement =
  /** `a, b = b, a % b` has two targets, set together. */
  | { kind: 'set'; targets: Node[]; values: Node[]; code: string }
  | { kind: 'return'; value: Node; code: string }
  | { kind: 'print'; value: Node; code: string };

const COMPOUND = /^([\w$]+(?:\[[^\]=]*\])?)\s*(\/\/|\*\*|<<|>>|[-+*/%&|^])=(?!=)\s*(.+)$/;
const PLAIN = /^([^=!<>]+?)\s*=(?!=)\s*(.+)$/;
const STEP = /^(?:([\w$]+(?:\[[^\]=]*\])?)\s*(\+\+|--)|(\+\+|--)\s*([\w$]+))$/;

function withoutComment(line: string, language: TraceLanguage): string {
  const mark = language === 'python' ? '#' : '//';
  let quote = '';
  for (let i = 0; i < line.length; i++) {
    if (quote) { if (line[i] === quote) quote = ''; }
    else if (line[i] === '"' || line[i] === "'") quote = line[i];
    else if (line.startsWith(mark, i)) return line.slice(0, i).trim();
  }
  return line.trim();
}

function splitTop(text: string, by: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if ('([{'.includes(text[i])) depth++;
    else if (')]}'.includes(text[i])) depth--;
    else if (text[i] === by && depth === 0) { out.push(text.slice(start, i)); start = i + 1; }
  }
  return [...out, text.slice(start)].map((s) => s.trim());
}

/** The one statement on a source line, when it is one this reader knows. Two statements on a line are left alone. */
export function parseStatement(line: string, language: TraceLanguage): Statement | null {
  let code = withoutComment(line, language);
  if (language !== 'python') code = code.replace(/^\{\s*/, '').replace(/\s*\}$/, '');
  code = code.replace(/;\s*$/, '');
  if (!code || splitTop(code, ';').length > 1 || /^(if|else|elif|for|while|do|switch|case|def|class|import)\b/.test(code)) return null;

  const back = /^return\s+(.+)$/.exec(code);
  if (back) {
    const value = parseExpression(back[1], language);
    return value && { kind: 'return', value, code };
  }
  const print = /^(?:print|console\.log|System\.out\.println)\s*\((.*)\)$/.exec(code);
  if (print) {
    const value = splitTop(print[1], ',').length === 1 ? parseExpression(print[1], language) : null;
    return value && { kind: 'print', value, code };
  }
  if (language !== 'python') {
    // `int d = n % 10`, `const auto x = 3`: the types say nothing about the calculation.
    code = code.replace(/^(?:(?:const|final|static|unsigned|signed|let|var|auto)\s+)*(?:(?:int|long|short|double|float|boolean|bool|size_t|BigInteger)\s+)*(?=[\w$]+\s*[-+*/%&|^<>]*=)/, '');
  }
  const stepped = STEP.exec(code);
  const compound = COMPOUND.exec(code);
  if (stepped || compound) {
    const text = stepped ? stepped[1] ?? stepped[4] : compound![1];
    const target = parseExpression(text, language);
    const by = stepped ? ({ k: 'lit', value: 1n, text: '1' } as Node) : parseExpression(compound![3], language);
    if (!target || !by) return null;
    const op = stepped ? (stepped[2] ?? stepped[3])[0] : compound![2];
    const right: Node = by.k === 'binary' ? { k: 'group', inner: by } : by;
    return { kind: 'set', targets: [target], values: [{ k: 'binary', op, left: target, right }], code };
  }
  const plain = PLAIN.exec(code);
  if (!plain) return null;
  const [targets, values] = language === 'python' ? [splitTop(plain[1], ','), splitTop(plain[2], ',')] : [[plain[1]], [plain[2]]];
  if (targets.length !== values.length) return null;
  const left = targets.map((t) => parseExpression(t, language));
  const right = values.map((v) => parseExpression(v, language));
  if (left.some((t) => !t || (t.k !== 'name' && t.k !== 'index')) || right.some((v) => !v)) return null;
  return { kind: 'set', targets: left as Node[], values: right as Node[], code };
}
