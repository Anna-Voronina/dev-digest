import { describe, it, expect } from 'vitest';
import {
  countAgentsByPath,
  countDocumentTokens,
  getDocumentType,
} from '../src/modules/project-context/helpers.js';

describe('getDocumentType', () => {
  it.each([
    ['docs/specs/skills.md', 'specs'],
    ['specs/docs/a.md', 'docs'],
    ['server/insights/a.md', 'insights'],
    ['docs/INSIGHTS.md', 'insights'],
    ['INSIGHTS.md', 'insights'],
    ['docs/insights.md', 'docs'],
    ['README.md', 'other'],
    ['src/guides/a.md', 'other'],
  ])('gives %s the type %s', (path, type) => {
    expect(getDocumentType(path)).toBe(type);
  });
});

describe('countDocumentTokens', () => {
  it('divides the characters by 4 and rounds up, and takes the bytes of a file that is not read', () => {
    expect(countDocumentTokens({ sizeBytes: 9_999, characters: 5 })).toBe(2);
    expect(countDocumentTokens({ sizeBytes: 0, characters: 0 })).toBe(0);
    expect(countDocumentTokens({ sizeBytes: 102_401, characters: null })).toBe(25_601);
  });
});

describe('countAgentsByPath', () => {
  it('counts each agent once, however it has the document, and only through active skills', () => {
    const counts = countAgentsByPath({
      agents: [
        { id: 'a1', name: 'All ways', paths: ['docs/a.md'], activeSkillIds: ['s1', 's2'] },
        // A switched-off agent is in the list like any other, so it counts.
        { id: 'a2', name: 'Switched off', paths: ['docs/a.md'], activeSkillIds: [] },
        // `s3` is linked to no agent as an active skill.
        { id: 'a3', name: 'Through a skill', paths: [], activeSkillIds: ['s1'] },
      ],
      skills: [
        { id: 's1', name: 'one', paths: ['docs/a.md', 'docs/b.md'] },
        { id: 's2', name: 'two', paths: ['docs/a.md'] },
        { id: 's3', name: 'inactive', paths: ['docs/c.md'] },
      ],
    });

    expect(counts.get('docs/a.md')).toBe(3);
    expect(counts.get('docs/b.md')).toBe(2);
    expect(counts.get('docs/c.md') ?? 0).toBe(0);
  });
});
