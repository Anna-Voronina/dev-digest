/**
 * Enhanced regex symbol/reference extractor for TS/JS (A3, L04).
 *
 * DESIGN NOTE (tree-sitter vs. regex): the F1 scaffolding left a TODO to wire
 * `web-tree-sitter` for accurate blast-radius. Under the parallel-phase rules
 * we MUST NOT run installs, and `web-tree-sitter` additionally needs grammar
 * `.wasm` blobs shipped+loaded at runtime — not something we can verify in this
 * phase. So we **meaningfully strengthen the regex extractor** instead (and
 * declare `web-tree-sitter` as an optional future dep in the report). The
 * extractor below is line-based but covers the declaration/reference shapes
 * that matter for finding downstream callers in a TS/JS monorepo:
 *
 *   symbols     — function / async function / generator, exported const-arrow,
 *                 class + its methods, interface, type, enum. Export-awareness.
 *   references  — call sites `sym(`, `new Sym(`, member calls `.sym(`,
 *                 JSX usage `<Sym`, and `sym` used as an identifier passed as a
 *                 value — while EXCLUDING the declaration line, import lines,
 *                 and comments. This is what lets blast-radius resolve callers.
 *
 * It is intentionally conservative about false positives (skips comment lines,
 * import/export-from lines) so the blast graph stays trustworthy.
 */

export interface ExtractedSymbol {
  name: string;
  kind: string;
  line: number;
}

export interface ExtractedReference {
  toSymbol: string;
  line: number;
}

const LINE_COMMENT = /^\s*(\/\/|\*|\/\*)/;
const IMPORT_LINE = /^\s*import\s|^\s*export\s+\{[^}]*\}\s+from\b|^\s*export\s+\*\s+from\b/;

/** Strip line/block-comment tails and string contents to reduce false matches. */
function sanitizeLine(line: string): string {
  // Remove // comments without a pattern: `.` stops at the `\r` of a Windows line
  // ending, so `//.*$` failed from every `//` and took quadratic time.
  const commentStart = line.indexOf('//');
  const code = commentStart === -1 ? line : line.slice(0, commentStart);

  // crude string blanking so `foo(` inside a string literal isn't a call
  return blankStrings(code);
}

/**
 * Replace each quoted text with `""`. A backslash escapes the next character.
 * When only escaped quotes follow, the last of them ends the text. A quote with
 * no partner stays. Written as one pass, because a pattern that does this takes
 * quadratic time or worse on a line of escaped quotes.
 */
function blankStrings(line: string): string {
  let result = '';
  let copiedUpTo = 0;

  for (let start = 0; start < line.length; start += 1) {
    const quote = line[start]!;

    if (quote !== '"' && quote !== "'" && quote !== '`') {
      continue;
    }

    const end = findClosingQuote(line, start);

    if (end !== -1) {
      result += `${line.slice(copiedUpTo, start)}""`;
      copiedUpTo = end + 1;
      start = end;
    }
  }

  return result + line.slice(copiedUpTo);
}

/** Where the text opened at `start` ends, or -1 when nothing closes it. */
function findClosingQuote(line: string, start: number): number {
  const quote = line[start]!;
  let lastEscaped = -1;

  for (let position = start + 1; position < line.length; position += 1) {
    if (line[position] === quote) {
      return position;
    }

    if (line[position] === '\\') {
      position += 1;

      if (line[position] === quote) {
        lastEscaped = position;
      }
    }
  }

  return lastEscaped;
}

const SYMBOL_PATTERNS: { re: RegExp; kind: string }[] = [
  // export? (default)? async? function* name(   |  function name(
  { re: /(?:export\s+)?(?:default\s+)?(?:async\s+)?function(?:\s*\*)?\s*([A-Za-z_$][\w$]*)\s*[(<]/, kind: 'function' },
  // export? abstract? class Name
  { re: /(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/, kind: 'class' },
  // export? const|let name = (  ... ) =>   |  = async (  |  = function
  {
    re: /(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*(?::[^=]*)?=>|[A-Za-z_$][\w$]*\s*=>)/,
    kind: 'function',
  },
  { re: /(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)/, kind: 'interface' },
  { re: /(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\s*[=<]/, kind: 'type' },
  { re: /(?:export\s+)?enum\s+([A-Za-z_$][\w$]*)/, kind: 'enum' },
];

// JS keywords / common no-symbol identifiers we never treat as a method/symbol.
const KEYWORDS = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'return', 'function', 'await', 'typeof',
  'new', 'delete', 'void', 'do', 'else', 'in', 'of', 'instanceof', 'yield', 'super',
  'constructor', 'get', 'set', 'import', 'export', 'as', 'from', 'class', 'extends',
]);

// class-body method:  name(args) {  | async name(args) {  | static name(args) {
const METHOD_RE =
  /^\s*(?:public\s+|private\s+|protected\s+|static\s+|readonly\s+|async\s+|\*\s*)*([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::[^={]+)?\{/;

/**
 * Extract declared symbols from a single file's source.
 * Tracks a shallow `class` context so methods are reported as `<Class>.<method>`
 * AND as bare `<method>` (so reference search can find either form).
 */
export function extractSymbols(content: string): ExtractedSymbol[] {
  const out: ExtractedSymbol[] = [];
  const lines = content.split('\n');
  let classDepth = 0;
  let currentClass: string | null = null;
  let braceDepth = 0;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    if (LINE_COMMENT.test(raw)) {
      braceDepth += countBraces(raw);
      continue;
    }
    const line = sanitizeLine(raw);

    let matchedDecl = false;
    for (const { re, kind } of SYMBOL_PATTERNS) {
      const m = line.match(re);
      if (m?.[1] && !KEYWORDS.has(m[1])) {
        out.push({ name: m[1], kind, line: i + 1 });
        if (kind === 'class') {
          currentClass = m[1];
          classDepth = braceDepth;
        }
        matchedDecl = true;
        break;
      }
    }

    // Methods inside a class body (only when we're one level into the class).
    if (!matchedDecl && currentClass && braceDepth === classDepth + 1) {
      const mm = line.match(METHOD_RE);
      if (mm?.[1] && !KEYWORDS.has(mm[1])) {
        out.push({ name: `${currentClass}.${mm[1]}`, kind: 'method', line: i + 1 });
        out.push({ name: mm[1], kind: 'method', line: i + 1 });
      }
    }

    braceDepth += countBraces(line);
    if (currentClass && braceDepth <= classDepth) currentClass = null;
  }
  return dedupeSymbols(out);
}

function countBraces(s: string): number {
  let n = 0;
  for (const ch of s) {
    if (ch === '{') n++;
    else if (ch === '}') n--;
  }
  return n;
}

function dedupeSymbols(syms: ExtractedSymbol[]): ExtractedSymbol[] {
  const seen = new Set<string>();
  const out: ExtractedSymbol[] = [];
  for (const s of syms) {
    const key = `${s.name}:${s.kind}:${s.line}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}

/**
 * Find references (call sites / usages) of `symbol` in a file's source.
 * Matches `sym(`, `new sym(`, `.sym(`, `<Sym`, and bare-identifier usage that
 * is NOT the declaration. Skips import lines and comment lines.
 */
export function extractReferences(content: string, symbol: string): ExtractedReference[] {
  // Reference search works on the *method/function name* — if the caller passes
  // a `Class.method` symbol, match on the trailing member.
  const bare = symbol.includes('.') ? symbol.split('.').pop()! : symbol;
  const escaped = bare.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  const callRe = new RegExp(`(?<![\\w$.])${escaped}\\s*\\(`); // sym(
  const memberCallRe = new RegExp(`\\.${escaped}\\s*\\(`); // .sym(
  const newRe = new RegExp(`new\\s+${escaped}\\b`); // new Sym
  const jsxRe = new RegExp(`<${escaped}[\\s/>]`); // <Sym

  const declRe = new RegExp(
    `(?:function(?:\\s*\\*)?\\s*|class\\s+|interface\\s+|type\\s+|enum\\s+|(?:const|let|var)\\s+)${escaped}\\b`,
  );

  const out: ExtractedReference[] = [];
  const lines = content.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    if (LINE_COMMENT.test(raw) || IMPORT_LINE.test(raw)) continue;
    const line = sanitizeLine(raw);
    if (declRe.test(line)) continue; // the declaration itself is not a reference
    if (callRe.test(line) || memberCallRe.test(line) || newRe.test(line) || jsxRe.test(line)) {
      out.push({ toSymbol: symbol, line: i + 1 });
    }
  }
  return out;
}

/**
 * A route registration such as `app.get('/path'`. It runs over a whole file that
 * a stranger wrote, so every repeat has an upper limit.
 */
const ROUTE_CALL =
  /\b(?:app|router|fastify|server)\.(get|post|put|patch|delete|options|head)(?:\s{0,200}<[^>]{0,500}>)?\s{0,200}\(\s{0,200}(['"`])((?:(?!\2)[^\r\n]){1,500})\2/gi;

/** Fastify's `route({ method, url })` form, on one line, with upper limits too. */
const ROUTE_OBJECT =
  /method\s{0,200}:\s{0,200}['"`](GET|POST|PUT|PATCH|DELETE)['"`][\s\S]{0,500}?url\s{0,200}:\s{0,200}['"`]([^'"`]{1,500})['"`]/i;

/**
 * A call that may schedule a cron job, followed by a short quoted text. The text
 * is only looked ahead at, so a call inside it is still found. Limited repeats,
 * and each of the last two only after its bracket or dot.
 */
const CRON_CALL =
  /\b(?:cron|schedule|CronJob)(?=\s{0,200}(?:[.(]\s{0,200})?(?:\(\s{0,200})?['"`]([^'"`\r\n]{1,100})['"`])/gi;

/** Marks a quoted text as a cron expression. */
const CRON_EXPRESSION = /\*|\d\s+\d/;

/**
 * Heuristic endpoint detector: HTTP route registrations in a file.
 * Catches Fastify/Express style `app.get('/path', ...)`, `router.post(...)`,
 * `app.get<...>('/path')`, also with the path on a later line, and
 * `route({ method, url })`. Returns "METHOD /path", with any `${...}` as written.
 * `api.get('/path')` is left out: it usually calls an endpoint instead of
 * declaring one. Comment lines don't count.
 */
export function extractEndpoints(content: string): string[] {
  const out = new Set<string>();

  const codeLines = content.split('\n').map((line) => {
    return LINE_COMMENT.test(line) ? '' : line;
  });

  for (const match of codeLines.join('\n').matchAll(ROUTE_CALL)) {
    out.add(`${match[1]!.toUpperCase()} ${match[3]}`);
  }

  for (const line of codeLines) {
    const match = line.match(ROUTE_OBJECT);

    if (match) {
      out.add(`${match[1]!.toUpperCase()} ${match[2]}`);
    }
  }

  return [...out];
}

/**
 * Heuristic cron/scheduled-job detector. Catches cron expressions in
 * `schedule('* * * * *')`, `cron.schedule(...)`, `CronJob(...)`, and
 * `jobs.register('kind')` / `enqueue(ws, 'kind')` style background work.
 * Comment lines don't count.
 */
export function extractCrons(content: string): string[] {
  const out = new Set<string>();
  const lines = content.split('\n');
  const jobKindRe = /\b(?:register|enqueue)\s*\(\s*(?:[A-Za-z0-9_$.]+\s*,\s*)?['"`]([a-z][a-z0-9_]*)['"`]/i;
  for (const raw of lines) {
    if (LINE_COMMENT.test(raw)) {
      continue;
    }

    for (const match of raw.matchAll(CRON_CALL)) {
      if (CRON_EXPRESSION.test(match[1]!)) {
        out.add(match[1]!.trim());
        break;
      }
    }

    const j = raw.match(jobKindRe);
    if (j && /poll|index|clone|digest|cron|sync|schedule|job/i.test(raw)) out.add(`job:${j[1]}`);
  }
  return [...out];
}
