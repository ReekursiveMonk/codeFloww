export type TokenType = 'keyword' | 'string' | 'number' | 'comment' | 'builtin' | 'plain';
export interface Token { type: TokenType; text: string }

const KEYWORDS = new Set(('and as assert async await break class const continue def del elif else except False finally ' +
  'for from function global if import in is lambda let None nonlocal not or pass raise return True try var while with yield ' +
  'int void public static new').split(' '));
const BUILTINS = new Set('print len range min max sum abs sorted enumerate str list dict set tuple console'.split(' '));

/** A small display-only tokenizer. It never affects execution. */
export function tokenizeLine(line: string, language: string): Token[] {
  const comment = language === 'python' ? '#.*' : '//.*';
  const pattern = new RegExp(
    `(${comment})|("(?:\\\\.|[^"\\\\])*"?|'(?:\\\\.|[^'\\\\])*'?)|(\\b\\d+(?:\\.\\d+)?\\b)|([A-Za-z_]\\w*)`, 'g');
  const tokens: Token[] = [];
  let last = 0;
  for (const match of line.matchAll(pattern)) {
    if (match.index > last) tokens.push({ type: 'plain', text: line.slice(last, match.index) });
    const [text, isComment, isString, isNumber] = match;
    const type: TokenType = isComment ? 'comment' : isString ? 'string' : isNumber ? 'number'
      : KEYWORDS.has(text) ? 'keyword' : BUILTINS.has(text) ? 'builtin' : 'plain';
    tokens.push({ type, text });
    last = match.index + text.length;
  }
  if (last < line.length) tokens.push({ type: 'plain', text: line.slice(last) });
  return tokens;
}
