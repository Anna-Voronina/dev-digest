import type {
  BlastRadiusResponse,
  DocumentProblem,
  FeatureModelChoice,
  FeatureModelId,
  PrDetail,
  PrIntentState,
} from '@devdigest/shared';
import type { BriefPr, SavedBrief } from './types.js';

/** Storage for briefs, and the PR they are made from. Every method is scoped by workspace. */
export interface BriefStore {
  findPr(workspaceId: string, prId: string): Promise<BriefPr | undefined>;

  /** Undefined also when the saved value can't be read. */
  findBrief(workspaceId: string, prId: string): Promise<SavedBrief | undefined>;

  /** Insert the PR's brief or replace it. Does nothing when the PR is gone. */
  saveBrief(workspaceId: string, prId: string, brief: SavedBrief): Promise<void>;
}

/** Replaces the saved PR with what GitHub returned. The `pulls` module owns those tables. */
export interface PrRefreshStore {
  saveRefresh(workspaceId: string, prId: string, detail: PrDetail): Promise<void>;
}

/** The provider and model a workspace uses for a feature. */
export interface FeatureModelReader {
  resolve(workspaceId: string, featureId: FeatureModelId): Promise<FeatureModelChoice>;
}

/** Reads the saved intent. It generates none. */
export interface IntentReader {
  getState(workspaceId: string, prId: string): Promise<PrIntentState>;
}

/** Reads the Blast Radius map from the saved index. */
export interface BlastReader {
  getBlastRadius(
    workspaceId: string,
    prId: string,
    logger: { info(details: object, message: string): void },
  ): Promise<BlastRadiusResponse>;
}

/** Reads the documents attached to the switched-on agents, from the local copy. */
export interface DocumentsReader {
  loadEnabledAgentsDocuments(
    workspaceId: string,
    repo: { id: string; clonePath: string | null },
  ): Promise<{
    sent: { path: string; text: string }[];
    skipped: { path: string; reason: DocumentProblem }[];
  }>;
}

/** The API log. No call gets an error object or a text of a fact or of the answer. */
export interface BriefLogger {
  info(details: object, message: string): void;
  warn(details: object, message: string): void;
}
