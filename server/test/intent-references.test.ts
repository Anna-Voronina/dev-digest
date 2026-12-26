/**
 * parseReferences — what a PR points at. Only parsed numbers, paths and ticket
 * IDs may be read; everything else is listed with a reason or ignored.
 */
import { describe, it, expect } from 'vitest';
import { parseReferences } from '../src/modules/intent/helpers.js';
import { createIntentPr } from './helpers/intent.js';

function parse(body: string, title = 'Add rate limiting') {
  return parseReferences(createIntentPr({ body, title }));
}

function summarize(body: string, title?: string) {
  return parse(body, title).map(({ kind, label, reason }) => {
    return reason ? `${kind} ${label} (${reason})` : `${kind} ${label}`;
  });
}

const COMMIT = 'a'.repeat(40);

describe('parseReferences — forms', () => {
  it.each([
    ['#12', 'issue #12'],
    ['GH-12', 'issue #12'],
    ['acme/payments#12', 'issue #12'],
    ['(see #12).', 'issue #12'],
    ['https://github.com/ACME/payments/issues/12', 'issue #12'],
    ['https://github.com/acme/payments/pull/12?tab=files#top', 'issue #12'],
    ['other/repo#12', 'issue other/repo#12 (other_repo)'],
    ['https://github.com/other/repo/issues/12', 'issue other/repo#12 (other_repo)'],
    ['https://linear.app/acme/issue/eng-12/some-slug', 'ticket ENG-12'],
    ['Closes ENG-12', 'ticket ENG-12'],
    ['fix: ENG-12', 'ticket ENG-12'],
    ['Resolves ENG-12', 'ticket ENG-12'],
    ['Completes ENG-12', 'ticket ENG-12'],
    ['Implements ENG-12', 'ticket ENG-12'],
    ['ref ENG-12', 'ticket ENG-12'],
    ['Part of ENG-12', 'ticket ENG-12'],
    ['Contributes to ENG-12', 'ticket ENG-12'],
    ['Relates to ENG-12', 'ticket ENG-12'],
    ['[the plan](docs/plan.md)', 'document docs/plan.md'],
    ['See ./docs/plan.mdx and /specs/api.rst.', 'document docs/plan.mdx|document specs/api.rst'],
    ['notes.txt guide.adoc readme.markdown', 'document notes.txt|document guide.adoc|document readme.markdown'],
    ['docs/plan.md#goals', 'document docs/plan.md'],
  ])('reads %j', (body, expected) => {
    expect(summarize(body)).toEqual(expected.split('|'));
  });

  it.each(['[ENG-12] Add rate limiting', 'ENG-12: Add rate limiting'])(
    'reads the ticket at the start of the title %j',
    (title) => {
      expect(summarize('', title)).toEqual(['ticket ENG-12']);
    },
  );

  it.each([
    ['head branch', 'feature/rate-limit'],
    ['base branch', 'release/2.0'],
    ['default branch', 'main'],
    ['40-character commit', COMMIT],
    ['another first part', 'v1.2'],
  ])('removes the %s from a file link', (_name, ref) => {
    const body = `https://github.com/acme/payments/blob/${ref}/docs/plan.md`;

    expect(parse(body)).toEqual([
      { kind: 'document', label: 'docs/plan.md', target: 'docs/plan.md', reason: null },
    ]);
  });

  it('lists a file of another repository and any other link without reading them', () => {
    const body = [
      'https://github.com/other/repo/blob/main/docs/x.md',
      'https://user:secret@example.com/spec/page/?token=abc#part',
    ].join('\n');

    expect(summarize(body)).toEqual([
      'document other/repo/docs/x.md (other_repo)',
      'link example.com/spec/page (unsupported)',
    ]);
  });

  it.each([
    '../secret.md',
    'docs/%2e%2e/secret.md',
    'docs\\secret.md',
    'docs%2fsecret.md',
    'docs/a%5Csecret.md',
    'https://github.com/acme/payments/blob/main/../../secret.md',
    'https://github.com/acme/payments/blob/main/docs%2F..%2Fsecret.md',
    'https://github.com/acme/payments/blob/main/docs\\secret.md',
  ])('never reads the path %j', (body) => {
    const references = parse(body);

    expect(references).toHaveLength(1);
    expect(references[0]!.reason).toBe('unsupported');
  });

  it.each([
    ['a bare UTF-8', 'Encode as UTF-8.'],
    ['UTF after a closing word', 'Fixes UTF-8'],
    ['SHA', 'Implements SHA-256'],
    ['ISO', 'ref ISO-8601'],
    ['RFC', 'Implements RFC-7231'],
    ['CVE', 'Fixes CVE-2026'],
    ['a ticket ID without a word before it', 'The ENG-12 thing'],
    ['an HTML comment', '<!-- Closes #12\nsee docs/plan.md -->'],
    ['a fenced code block', '```\nCloses #12 docs/plan.md\n```'],
    ['a tilde code block', '~~~sh\n#12\n~~~'],
    ['a color code', 'color: #333'],
    ['an anchor link', '[go](#12)'],
    ['a markdown image', '![diagram](docs/flow.md) ![x](https://example.com/a.png)'],
    ['an HTML image', '<img src="https://example.com/a.png">'],
    ['an image link', 'https://example.com/shot.PNG'],
    ['an uploaded attachment', 'https://github.com/user-attachments/assets/abc'],
    ['its own number', 'This is #482 and https://github.com/acme/payments/pull/482'],
    ['a source file path', 'Changed src/app.ts'],
  ])('ignores %s', (_name, body) => {
    expect(parse(body)).toEqual([]);
  });

  it('ignores GH as a ticket prefix in the title', () => {
    expect(parse('', 'GH-12: Add rate limiting')).toEqual([]);
  });
});

describe('parseReferences — links that are not read', () => {
  it.each([
    ['[spec](docs/spec.pdf)', 'docs/spec.pdf'],
    ['[spec](docs/spec.html)', 'docs/spec.html'],
    ['[spec](docs/spec)', 'docs/spec'],
    ['[spec](./docs/spec "Title")', 'docs/spec'],
    ['[s](app/(group)/spec)', 'app/(group)/spec'],
    ['[x](../a.pdf)', '../a.pdf'],
  ])('lists the target of %j as unsupported', (body, path) => {
    expect(parse(body)).toEqual([
      expect.objectContaining({ kind: 'link', label: expect.stringContaining(path), reason: 'unsupported' }),
    ]);
  });

  it.each([
    'See www.example.com/spec?k=1#a',
    '[s](www.example.com/spec?k=1#a)',
    '[s](bob:pw@www.example.com/spec)',
  ])('lists %j by host and path only', (body) => {
    expect(summarize(body)).toEqual(['link www.example.com/spec (unsupported)']);
  });

  it.each([
    ['name@example.com/path', 'example.com/path'],
    ['name@www.example.com/', 'www.example.com'],
    ['name:pw@example.com/path', 'example.com/path'],
    ['name%3Apw@example.com/path?q=1#f', 'example.com/path'],
    ['name@example.com/readme.md', 'example.com/readme.md'],
    ['@types/x', '@types/x'],
    ['packages/@scope/x', 'packages/@scope/x'],
    ['docs/a@2x/spec', 'docs/a@2x/spec'],
  ])('lists the link target %j as %j, unsupported', (target, label) => {
    expect(summarize(`[s](${target})`)).toEqual([`link ${label} (unsupported)`]);
  });

  it('still reads a document whose path starts with @', () => {
    expect(summarize('[s](@docs/a.md)')).toEqual(['document @docs/a.md']);
  });

  it('does not read a www.github.com address without a scheme as an issue', () => {
    expect(summarize('www.github.com/Acme/Payments/issues/5')).toEqual([
      'link www.github.com/Acme/Payments/issues/5 (unsupported)',
    ]);
  });

  it('puts a dropped link with a closing word first', () => {
    expect(summarize('See #3. Closes [the spec](docs/spec.pdf)')).toEqual([
      'link docs/spec.pdf (unsupported)',
      'issue #3',
    ]);
  });

  it.each([
    ['an anchor', '[g](#goals)'],
    ['a mailto link', '[m](mailto:a@b.com)'],
    ['an email address as a target', '[e](a@b.com)'],
    ['an email address with a mailto scheme written as text', 'mailto:a@b.com'],
    ['a user name before a host in plain text', 'see name@example.com/path'],
    ['an image without an extension', '![i](docs/diagram)'],
    ['a link to an image', '[p](shots/a.png)'],
    ['a badge that links to an image', '[![b](b.png)](c.svg)'],
    ['and/or', 'Use a and/or b'],
    ['a dotted word', 'call foo.bar'],
    ['a version', 'since v1.2'],
    ['a bare path to a file that is not read', 'see docs/spec.pdf'],
    ['code that looks like a link', 'run `h[n](req.body)` here'],
    ['a link in an HTML comment', '<!-- [spec](docs/spec.pdf) -->'],
    ['a link in fenced code', '```\n[spec](docs/spec.pdf)\n```'],
  ])('ignores %s', (_name, body) => {
    expect(parse(body)).toEqual([]);
  });
});

describe('parseReferences — order and limit', () => {
  it('puts references with a closing word first, then keeps the order of the text', () => {
    expect(summarize('See #1, then docs/a.md. Closes #2 and fixes #3. Also #4')).toEqual([
      'issue #2',
      'issue #3',
      'issue #1',
      'document docs/a.md',
      'issue #4',
    ]);
  });

  it('lists a repeated reference once, as closing when any mention closes it', () => {
    expect(summarize('#1 and #2. Closes GH-2')).toEqual(['issue #2', 'issue #1']);
  });

  it('marks everything after the fifth readable reference as over the limit', () => {
    const body = '#1 #2 other/repo#9 #3 #4 #5 #6 Closes #7';

    expect(summarize(body)).toEqual([
      'issue #7',
      'issue #1',
      'issue #2',
      'issue other/repo#9 (other_repo)',
      'issue #3',
      'issue #4',
      'issue #5 (limit)',
      'issue #6 (limit)',
    ]);
  });
});

describe('parseReferences — crafted descriptions of 60,000 characters', () => {
  it.each([
    ['unclosed image openings', '!['],
    ['open brackets', '['],
    ['link separators', ']('],
    ['unclosed comments', '<!--'],
    ['quoted comment markers', '`<!--'],
    ['unclosed img tags', '<img '],
    ['parentheses', ')'],
    ['underscores', '_'],
    ['fence markers', '```\n'],
    ['many issue numbers', '#1234 '],
    ['slashes', 'a/'],
    ['spaces', ' '],
    ['unfinished link targets', '](a'],
    ['unfinished link titles', '](x "'],
    ['backticks', '`'],
  ])('finishes within a second on %s', (_name, unit) => {
    const body = unit.repeat(Math.ceil(60_000 / unit.length)).slice(0, 60_000);
    const startedAt = performance.now();

    parse(body);

    expect(performance.now() - startedAt).toBeLessThan(1_000);
  });
});
