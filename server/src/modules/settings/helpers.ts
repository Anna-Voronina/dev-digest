import {
  FEATURE_MODELS,
  FeatureModelChoice,
  type FeatureModelId,
  type Settings,
} from '@devdigest/shared';

const DEFAULT_FEATURE_MODELS = Object.fromEntries(
  FEATURE_MODELS.map((feature) => {
    return [feature.id, { provider: feature.defaultProvider, model: feature.defaultModel }];
  }),
) as Record<FeatureModelId, FeatureModelChoice>;

/** A persisted settings key/value row (non-secret prefs). */
export interface SettingsRow {
  key: string;
  value: unknown;
}

/** Collapse key/value setting rows into a flat `Settings` object. */
export function rowsToSettings(rows: SettingsRow[]): Settings {
  const out: Record<string, unknown> = {};
  for (const r of rows) out[r.key] = r.value;
  return out as Settings;
}

/** The registry default (provider+model) for a feature. */
export function defaultFeatureModel(featureId: FeatureModelId): FeatureModelChoice {
  return DEFAULT_FEATURE_MODELS[featureId];
}

/** The workspace's saved choice for a feature, or undefined when unset or invalid. */
export function readFeatureModelOverride(
  settings: Settings,
  featureId: FeatureModelId,
): FeatureModelChoice | undefined {
  const choices = (settings as { feature_models?: Record<string, unknown> }).feature_models;
  const parsed = FeatureModelChoice.safeParse(choices?.[featureId]);

  return parsed.success ? parsed.data : undefined;
}
