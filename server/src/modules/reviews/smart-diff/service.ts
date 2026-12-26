import type { SmartDiff } from '@devdigest/shared';
import { NotFoundError } from '../../../platform/errors.js';
import { buildSmartDiff } from './helpers.js';
import type { SmartDiffReader } from './ports.js';

export interface SmartDiffServiceDeps {
  reader: SmartDiffReader;
}

/** Groups a PR's saved files by role. It never calls a model or GitHub. */
export class SmartDiffService {
  constructor(private deps: SmartDiffServiceDeps) {}

  async getSmartDiff(workspaceId: string, prId: string): Promise<SmartDiff> {
    const pull = await this.deps.reader.getPull(workspaceId, prId);
    if (!pull) {
      throw new NotFoundError('Pull request not found');
    }

    const [files, reviews] = await Promise.all([
      this.deps.reader.getPrFileStats(prId),
      this.deps.reader.listReviewFindingLines(prId),
    ]);

    return buildSmartDiff(files, reviews);
  }
}
