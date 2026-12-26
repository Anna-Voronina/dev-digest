import type {
  FeatureModelChoice,
  FeatureModelId,
  IssueTracker,
  PrDetail,
} from '@devdigest/shared';
import type { IntentPr, SavedIntent } from './types.js';

/** Storage for PR intents, and the PR they are made from. Every method is scoped by workspace. */
export interface IntentStore {
  findPr(workspaceId: string, prId: string): Promise<IntentPr | undefined>;

  findIntent(workspaceId: string, prId: string): Promise<SavedIntent | undefined>;

  /** Insert the PR's intent or replace it. */
  saveIntent(workspaceId: string, intent: SavedIntent): Promise<void>;
}

/** Replaces the saved PR with what GitHub returned. The `pulls` module owns those tables. */
export interface PrRefreshStore {
  saveRefresh(workspaceId: string, prId: string, detail: PrDetail): Promise<void>;
}

/** The provider and model a workspace uses for a feature. */
export interface FeatureModelReader {
  resolve(workspaceId: string, featureId: FeatureModelId): Promise<FeatureModelChoice>;
}

/** Reads one ticket of the connected issue tracker. */
export type TicketReader = Pick<IssueTracker, 'getTicket'>;

/** Where progress is reported: a run's live log, or the API log. */
export interface IntentLogger {
  info(message: string, data?: unknown): void;
  tool(message: string, data?: unknown): void;
  result(message: string, data?: unknown): void;
}
