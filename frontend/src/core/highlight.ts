export type TokenType = 'keyword' | 'string' | 'number' | 'comment' | 'builtin' | 'plain';
export interface Token { type: TokenType; text: string }

const words = (text: string) => new Set(text.split(/\s+/).filter(Boolean));

/** Each language's own keywords and common built-in names, for display only. */
const KEYWORDS: Record<string, Set<string>> = {
  python: words(`and as assert async await break class continue def del elif else except False finally
    for from global if import in is lambda None nonlocal not or pass raise return True try while with yield`),
  javascript: words(`async await break case catch class const continue default delete do else export extends
    false finally for function if import in instanceof let new null of return static super switch this throw
    true try typeof undefined var void while yield`),
  java: words(`abstract boolean break byte case catch char class continue default do double else enum extends
    final finally float for if implements import instanceof int interface long new null package private
    protected public return short static super switch this throw throws true false try var void while record`),
  c: words(`auto break case char const continue default do double else enum extern float for goto if inline
    int long register return short signed sizeof static struct switch typedef union unsigned void volatile
    while include define NULL bool true false`),
  cpp: words(`auto bool break case catch char class const constexpr continue default delete do double else enum
    false float for if include inline int long namespace new nullptr private protected public return short
    signed sizeof static struct switch template this throw true try typedef typename unsigned using void
    while`),
};
const BUILTINS: Record<string, Set<string>> = {
  python: words('print len range min max sum abs sorted enumerate str list dict set tuple int float input'),
  javascript: words('console Math Array Object Map Set JSON Number String require'),
  java: words('System String Math Integer List ArrayList Map HashMap Arrays Scanner'),
  c: words('printf scanf malloc calloc realloc free strlen strcmp strcpy puts putchar getchar fgets stdin abs sqrt size_t'),
  cpp: words('std cout cin endl vector string map set pair printf size push_back'),
};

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
    const keywords = KEYWORDS[language] ?? KEYWORDS.python;
    const builtins = BUILTINS[language] ?? BUILTINS.python;
    const type: TokenType = isComment ? 'comment' : isString ? 'string' : isNumber ? 'number'
      : keywords.has(text) ? 'keyword' : builtins.has(text) ? 'builtin' : 'plain';
    tokens.push({ type, text });
    last = match.index + text.length;
  }
  if (last < line.length) tokens.push({ type: 'plain', text: line.slice(last) });
  return tokens;
}
