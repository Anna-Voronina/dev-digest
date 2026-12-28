import { describe, it, expect } from 'vitest';
import {
  extractSymbols,
  extractReferences,
  extractEndpoints,
  extractCrons,
} from '../src/adapters/codeindex/extract.js';

/**
 * A3 — unit tests for the enhanced TS/JS symbol/reference extractor (L04).
 * Pure (no DB/network) — the core of blast-radius accuracy.
 */
describe('extractSymbols', () => {
  it('finds functions, arrows, classes, methods, interfaces, types', () => {
    const src = `
export function rateLimit(req) { return true; }
const helper = (x) => x + 1;
export const compute = async (n: number) => n * 2;
export class Bucket {
  refill(now: number) { return now; }
  static make() { return new Bucket(); }
}
export interface Config { port: number }
export type Id = string;
`;
    const syms = extractSymbols(src);
    const names = syms.map((s) => s.name);
    expect(names).toContain('rateLimit');
    expect(names).toContain('helper');
    expect(names).toContain('compute');
    expect(names).toContain('Bucket');
    expect(names).toContain('refill'); // class method (bare)
    expect(names).toContain('Bucket.refill'); // class method (qualified)
    expect(names).toContain('Config');
    expect(names).toContain('Id');
    expect(syms.find((s) => s.name === 'Bucket')?.kind).toBe('class');
    expect(syms.find((s) => s.name === 'Config')?.kind).toBe('interface');
  });

  it('ignores keywords and comment lines', () => {
    const src = `
// function notReal(x) {}
/* class AlsoNot {} */
if (x) { doThing(); }
`;
    const syms = extractSymbols(src);
    expect(syms.map((s) => s.name)).not.toContain('notReal');
    expect(syms.map((s) => s.name)).not.toContain('AlsoNot');
    expect(syms.map((s) => s.name)).not.toContain('if');
  });
});

describe('extractReferences (downstream callers)', () => {
  it('finds call sites and excludes the declaration', () => {
    const caller = `
import { rateLimit } from './mw';
export function handler(req) {
  if (!rateLimit(req)) return 429;
  return 200;
}
`;
    const refs = extractReferences(caller, 'rateLimit');
    // exactly the call site on the if-line, NOT the import line
    expect(refs.length).toBe(1);
    expect(refs[0]!.line).toBe(4);
  });

  it('matches member calls, new, and JSX usage', () => {
    expect(extractReferences('obj.compute(1)', 'compute').length).toBe(1);
    expect(extractReferences('const b = new Bucket()', 'Bucket').length).toBe(1);
    expect(extractReferences('return <Widget id={1} />', 'Widget').length).toBe(1);
  });

  it('does not count the declaration line as a reference', () => {
    const decl = `export function rateLimit(req) { return true; }`;
    expect(extractReferences(decl, 'rateLimit').length).toBe(0);
  });
});

describe('extractEndpoints / extractCrons', () => {
  it('detects fastify/express route registrations', () => {
    const src = `
app.get('/users', handler);
router.post("/users/:id", update);
app.get<{ Params: { id: string } }>('/pulls/:id/blast', blast);
`;
    const eps = extractEndpoints(src);
    expect(eps).toContain('GET /users');
    expect(eps).toContain('POST /users/:id');
    expect(eps).toContain('GET /pulls/:id/blast');
  });

  it('detects cron expressions and background job kinds', () => {
    const src = `
cron.schedule('*/5 * * * *', poll);
jobs.register('poll_repo', handler);
`;
    const crons = extractCrons(src);
    expect(crons.some((c) => c.includes('*/5'))).toBe(true);
    expect(crons).toContain('job:poll_repo');
  });
});

describe('extractEndpoints: what counts as an endpoint', () => {
  it('finds a path on a later line, also after a type argument over several lines', () => {
    const source = `
app.get(
  '/repos/:id/index-state',
  handler,
);
router.post<{
  Params: { id: string };
  Body: { name: string };
}>(
  '/repos/:id/resync',
  handler,
);
`;

    expect(extractEndpoints(source)).toEqual(['GET /repos/:id/index-state', 'POST /repos/:id/resync']);
  });

  it('leaves out client requests through `api`', () => {
    const source = `
app.get('/health', handler);
api.get("/agents");
api.post<Repo>("/repos", body);
`;

    expect(extractEndpoints(source)).toEqual(['GET /health']);
  });

  it('leaves out endpoints in comments and keeps a path with a variable as written', () => {
    const source = [
      "// app.get('/line-comment', handler)",
      '/*',
      " * app.post('/block-comment', handler)",
      " * route({ method: 'GET', url: '/object-comment' })",
      ' */',
      "app.post('/findings/:id/${action}', handler);",
      'app.get(`/pulls/${kind}`, handler);',
    ].join('\n');

    expect(extractEndpoints(source)).toEqual(['POST /findings/:id/${action}', 'GET /pulls/${kind}']);
  });
});

describe('extractCrons: comments and quoted calls', () => {
  it('leaves out a cron expression in a comment', () => {
    const source = [
      "// cron.schedule('0 1 * * *', nightly)",
      '/**',
      " * schedule('0 2 * * *')",
      ' */',
      "cron.schedule('0 3 * * *', nightly);",
    ].join('\n');

    expect(extractCrons(source)).toEqual(['0 3 * * *']);
  });

  it('still finds a call inside another quoted text', () => {
    expect(extractCrons(`const sample = "schedule('0 4 * * *')";`)).toEqual(['0 4 * * *']);
  });
});

describe('extractReferences: quotes and comments', () => {
  it('blanks a quoted text that follows a quote with no partner', () => {
    expect(extractReferences(`it's "rateLimit(1)"`, 'rateLimit')).toEqual([]);
    expect(extractReferences(`it's rateLimit(1)`, 'rateLimit')).toHaveLength(1);
  });

  it('ignores a comment at the end of a line with a Windows ending', () => {
    expect(extractReferences('const one = 1; // rateLimit(1)\r', 'rateLimit')).toEqual([]);
    expect(extractReferences('rateLimit(1); // done\r', 'rateLimit')).toHaveLength(1);
  });
});

/**
 * The patterns run over files that strangers wrote. Each limit is far above what
 * the pattern takes now (under 0.1 s on a laptop) and far below what a
 * backtracking pattern takes on the same text (10 s and more), so a slow CI
 * machine passes and the old kind of pattern fails.
 */
describe('crafted input takes no more than linear time', () => {
  const LIMIT_MS = 3_000;

  function measureMs(run: () => unknown): number {
    const startedAt = performance.now();
    run();

    return performance.now() - startedAt;
  }

  it.each<[string, () => unknown]>([
    ['400 KB of spaces after `app.get`', () => extractEndpoints('app.get' + ' '.repeat(400_000))],
    ['400 KB of unclosed type arguments', () => extractEndpoints('app.get<'.repeat(50_000))],
    // Longer than a file may be, because the old cost per line was the smallest here.
    ['a long line of repeated `method:"GET"`', () => extractEndpoints('method:"GET" '.repeat(90_000))],
    // Three open repeats of whitespace in a row took cubic time on this.
    ['`cron` before a long run of spaces', () => extractCrons('cron' + ' '.repeat(3_000))],
    ["`cron('` before a long run of digits", () => extractCrons("cron('" + '1'.repeat(100_000))],
    ['`function` before a long run of spaces', () => extractSymbols('function' + ' '.repeat(100_000) + '!')],
    [
      '`function` before spaces, when looking for references',
      () => extractReferences('function' + ' '.repeat(100_000) + '!', 'go'),
    ],
    ['a long line of escaped quotes', () => extractSymbols('\\"'.repeat(100_000))],
    ['an open quote before 44 backslashes', () => extractSymbols('"' + '\\'.repeat(44))],
    ['many slashes before a carriage return', () => extractSymbols('x ' + '/'.repeat(100_000) + '\r')],
  ])('%s', (_name, run) => {
    expect(measureMs(run)).toBeLessThan(LIMIT_MS);
  });
});
