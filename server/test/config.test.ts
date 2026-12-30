import { describe, it, expect } from 'vitest';
import { loadConfig } from '../src/platform/config.js';

const DEFAULT_PATTERN = '**/{specs,docs,insights}/**/*.md **/INSIGHTS.md';

function readPattern(env: Record<string, string>): string {
  return loadConfig({ NODE_ENV: 'test', DATABASE_URL: 'postgres://none:none@127.0.0.1:1/none', ...env }).documentPattern;
}

describe('PROJECT_DOCS_PATTERN', () => {
  it.each<[string, Record<string, string>]>([
    ['no variable', {}],
    ['an empty one', { PROJECT_DOCS_PATTERN: '' }],
    ['one of spaces only', { PROJECT_DOCS_PATTERN: '   ' }],
  ])('gives the default pattern with %s', (_name, env) => {
    expect(readPattern(env)).toBe(DEFAULT_PATTERN);
  });

  it('replaces the default when it is set', () => {
    expect(readPattern({ PROJECT_DOCS_PATTERN: 'guides/**/*.md !guides/old/**' })).toBe(
      'guides/**/*.md !guides/old/**',
    );
  });
});
