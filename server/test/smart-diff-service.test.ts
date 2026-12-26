import { describe, it, expect, vi } from 'vitest';
import { SmartDiffService } from '../src/modules/reviews/smart-diff/service.js';
import type { SmartDiffReader } from '../src/modules/reviews/smart-diff/ports.js';
import { NotFoundError } from '../src/platform/errors.js';

function createReader(pull: { id: string } | undefined) {
  return {
    getPull: vi.fn<SmartDiffReader['getPull']>(async () => {
      return pull;
    }),
    getPrFileStats: vi.fn<SmartDiffReader['getPrFileStats']>(async () => {
      return [];
    }),
    listReviewFindingLines: vi.fn<SmartDiffReader['listReviewFindingLines']>(async () => {
      return [];
    }),
  };
}

describe('SmartDiffService', () => {
  it('returns five empty groups for a PR without saved files', async () => {
    const reader = createReader({ id: 'pr-1' });

    const diff = await new SmartDiffService({ reader }).getSmartDiff('ws-1', 'pr-1');

    expect(reader.getPull).toHaveBeenCalledWith('ws-1', 'pr-1');
    expect(reader.getPrFileStats).toHaveBeenCalledWith('pr-1');
    expect(diff.groups).toHaveLength(5);
    expect(
      diff.groups.flatMap((group) => {
        return group.files;
      }),
    ).toEqual([]);
  });

  it('throws NotFoundError for a PR the workspace does not have, and reads nothing else', async () => {
    const reader = createReader(undefined);

    await expect(new SmartDiffService({ reader }).getSmartDiff('ws-1', 'pr-1')).rejects.toThrow(
      NotFoundError,
    );
    expect(reader.getPrFileStats).not.toHaveBeenCalled();
    expect(reader.listReviewFindingLines).not.toHaveBeenCalled();
  });
});
