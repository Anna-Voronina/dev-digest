import { eq } from 'drizzle-orm';
import type { FeatureModelChoice, FeatureModelId } from '@devdigest/shared';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import { defaultFeatureModel, readFeatureModelOverride, rowsToSettings } from './helpers.js';

/**
 * Which provider and model each system LLM feature uses, from the workspace's
 * settings. Other modules reach it as `container.featureModels`.
 */
export class FeatureModelRepository {
  constructor(private db: Db) {}

  /** The workspace's own choice, or undefined when unset or invalid. */
  async getOverride(
    workspaceId: string,
    featureId: FeatureModelId,
  ): Promise<FeatureModelChoice | undefined> {
    const rows = await this.db
      .select({ key: t.settings.key, value: t.settings.value })
      .from(t.settings)
      .where(eq(t.settings.workspaceId, workspaceId));

    return readFeatureModelOverride(rowsToSettings(rows), featureId);
  }

  /** The workspace's choice, else the registry default. */
  async resolve(workspaceId: string, featureId: FeatureModelId): Promise<FeatureModelChoice> {
    const override = await this.getOverride(workspaceId, featureId);

    return override ?? defaultFeatureModel(featureId);
  }
}
