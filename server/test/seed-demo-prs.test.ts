import { describe, expect, it } from 'vitest';
import { parseUnifiedDiff } from '../src/adapters/git/diff-parser.js';
import { countPatchLines, SEED_DEMO_PRS } from '../src/db/seed-demo-prs.js';

const demoFiles = SEED_DEMO_PRS.flatMap((demoPr) => {
  return demoPr.files.map((file) => {
    return { ...file, label: `#${demoPr.number} ${file.path}` };
  });
});

describe('demo PR patches', () => {
  it.each(demoFiles)('$label is a valid patch', ({ path, patch }) => {
    const raw = `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n${patch}`;
    const [file] = parseUnifiedDiff(raw).files;
    const { additions, deletions } = countPatchLines(patch);

    expect(file).toMatchObject({ path, additions, deletions });
    expect(file!.hunks.length).toBeGreaterThan(0);

    let oldLines = 0;

    for (const hunk of file!.hunks) {
      // A finding is kept only when its line is in a hunk, so the header must match the text.
      expect(hunk.newLineNumbers).toHaveLength(hunk.newLines);
      oldLines += hunk.oldLines;
    }

    const contextLines = patch.split('\n').filter((line) => {
      return line === '' || line.startsWith(' ');
    }).length;
    expect(oldLines).toBe(contextLines + deletions);
  });
});
