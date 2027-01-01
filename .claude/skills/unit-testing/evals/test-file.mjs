// Reads a generated test file with the TypeScript parser, for the checks that a regex can't do reliably.

import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const requireFromServer = createRequire(join(resolve(import.meta.dirname, '../../../../server'), 'package.json'));
const ts = requireFromServer('typescript');

const CLEANUP_HOOKS = ['afterEach', 'afterAll', 'onTestFinished'];
const TEST_FUNCTIONS = ['it', 'test'];
const EXPECT_CALL = /^expect(?:\.(?:soft|poll))?$/;
const TOOL_COMMENT = /^\/[/*]\s*(?:eslint|oxlint|biome|prettier|@ts-)/;

function parseSource(text) {
  return ts.createSourceFile('generated.test.ts', text, ts.ScriptTarget.Latest, true);
}

function blankOut(text) {
  return text.replace(/\S/g, ' ');
}

function findCalls(root, isMatch) {
  const calls = [];

  function visit(node) {
    if (ts.isCallExpression(node) && isMatch(node)) {
      calls.push(node);
    }

    ts.forEachChild(node, visit);
  }

  visit(root);

  return calls;
}

/** Replaces comments with spaces, so that line numbers stay the same. */
export function removeComments(text) {
  const source = parseSource(text);
  let result = '';

  function visit(node) {
    const children = node.getChildren(source).filter((child) => !ts.isJSDoc(child));

    if (children.length > 0) {
      children.forEach(visit);

      return;
    }

    // Before a token there can only be whitespace and comments.
    result += blankOut(text.slice(node.getFullStart(), node.getStart(source)));
    result += text.slice(node.getStart(source), node.getEnd());
  }

  visit(source);

  return result;
}

/** Keeps only the cleanup hooks and replaces the rest with spaces, so that line numbers stay the same. */
export function keepCleanupHooks(text) {
  const source = parseSource(text);
  const hooks = findCalls(source, ({ expression }) => {
    const name = ts.isPropertyAccessExpression(expression) ? expression.name : expression;

    return CLEANUP_HOOKS.includes(name.getText(source));
  });
  let result = blankOut(text);

  for (const hook of hooks) {
    const start = hook.getStart(source);
    const end = hook.getEnd();
    result = result.slice(0, start) + text.slice(start, end) + result.slice(end);
  }

  return result;
}

function isTestCallback(node) {
  if (!ts.isArrowFunction(node) || !ts.isCallExpression(node.parent)) {
    return false;
  }

  let callee = node.parent.expression;

  while (callee.expression ?? callee.tag) {
    callee = callee.expression ?? callee.tag;
  }

  return TEST_FUNCTIONS.includes(callee.getText());
}

/** Returns nothing for `it('...', () => expect(...))`, where a comment can't be directly above the assertion. */
function findStatement(call) {
  let node = call;

  while (!ts.isStatement(node)) {
    if (isTestCallback(node)) {
      return undefined;
    }

    node = node.parent;
  }

  return node;
}

/** Checks that each `expect` has a comment directly above it, or follows another `expect` that has one. */
export function checkContractComments(text) {
  const source = parseSource(text);
  const calls = findCalls(source, ({ expression }) => EXPECT_CALL.test(expression.getText(source)));
  const statements = new Set(calls.map(findStatement));

  function getLine(position) {
    return source.getLineAndCharacterOfPosition(position).line + 1;
  }

  function hasComment(statement) {
    const lineAbove = getLine(statement.getStart(source)) - 1;
    const comments = ts.getLeadingCommentRanges(text, statement.getFullStart()) ?? [];

    if (comments.length > 0) {
      return (
        getLine(comments.at(-1).end) >= lineAbove &&
        comments.some(({ pos, end }) => !TOOL_COMMENT.test(text.slice(pos, end)))
      );
    }

    const siblings = statement.parent.statements ?? [];
    const previous = siblings[siblings.indexOf(statement) - 1];

    return statements.has(previous) && getLine(previous.getEnd()) === lineAbove && hasComment(previous);
  }

  const uncovered = calls.filter((call) => {
    const statement = findStatement(call);

    return !statement || !hasComment(statement);
  });
  const lines = [...new Set(uncovered.map((call) => getLine(call.getStart(source))))];

  return {
    passed: calls.length > 0 && lines.length === 0,
    evidence: lines.length > 0 ? `no comment above lines ${lines.join(', ')}` : `${calls.length} expect calls checked`,
  };
}

/** Checks that `fetch` is restored in a cleanup hook, with the call that fits how it was replaced. */
export function checkFetchRestored(text) {
  const code = removeComments(text);
  const cleanup = keepCleanupHooks(code);
  const isStubbed = /vi\s*\.stubGlobal\(\s*['"]fetch['"]/.test(code);
  const isSpied = /vi\s*\.spyOn\(\s*(?:globalThis|global)\s*,\s*['"]fetch['"]/.test(code);
  const missing = [];

  if (isStubbed && !/\.unstubAllGlobals\b/.test(cleanup)) {
    missing.push('vi.unstubAllGlobals() for vi.stubGlobal()');
  }

  if (isSpied && !/\.(?:restoreAllMocks|mockRestore)\b/.test(cleanup)) {
    missing.push('vi.restoreAllMocks() for vi.spyOn()');
  }

  if (!isStubbed && !isSpied) {
    return { passed: false, evidence: 'fetch is not replaced with vi.stubGlobal() or vi.spyOn()' };
  }

  return {
    passed: missing.length === 0,
    evidence: missing.length > 0 ? `missing in cleanup: ${missing.join(', ')}` : 'restored in cleanup',
  };
}
