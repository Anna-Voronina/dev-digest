/**
 * The index builds that run now, in memory: the API is one process. While a build
 * replaces an index, readers get the state from before it, so that a normal
 * rebuild never shows as failed. A build that fails after its mark shows as failed
 * at once, also while another one runs. Builds themselves decide from the database.
 */
import type { IndexState } from './types.js';

/** What a running build reports about itself. */
export interface RunningBuild {
  /** Call after the mark is saved: if the build then fails, readers get `markedState`. */
  noteMark(markedState: IndexState): void;
}

export class RunningIndexBuilds {
  private readonly counts = new Map<string, number>();
  private readonly keptStates = new Map<string, IndexState | null>();

  /** Counts the build while it runs. After the last one of a repository ends, also with an error, its kept state is dropped. */
  async run<T>(repoId: string, build: (running: RunningBuild) => Promise<T>): Promise<T> {
    this.counts.set(repoId, (this.counts.get(repoId) ?? 0) + 1);
    let markedState: IndexState | undefined;

    try {
      return await build({
        noteMark: (state) => {
          markedState = state;
        },
      });
    } catch (error) {
      // Its rows are gone or half written, so the state from before no longer holds.
      if (markedState) {
        this.replaceState(repoId, markedState);
      }
      throw error;
    } finally {
      const left = (this.counts.get(repoId) ?? 1) - 1;

      if (left > 0) {
        this.counts.set(repoId, left);
      } else {
        this.counts.delete(repoId);
        this.keptStates.delete(repoId);
      }
    }
  }

  /** Keeps what readers get while a build replaces the index. Only the first call counts, until the last build ends. */
  keepState(repoId: string, state: IndexState | null): void {
    if (!this.keptStates.has(repoId)) {
      this.keptStates.set(repoId, state);
    }
  }

  /** After a build saved its result or failed: readers get the new state although another build still runs. Does nothing without a kept state. */
  replaceState(repoId: string, state: IndexState): void {
    if (this.keptStates.has(repoId)) {
      this.keptStates.set(repoId, state);
    }
  }

  /** The kept state, `null` for "no index before", or `undefined` when nothing is kept. */
  findState(repoId: string): IndexState | null | undefined {
    return this.keptStates.get(repoId);
  }
}

/** The one instance: the pipeline and both service instances share it. */
export const runningIndexBuilds = new RunningIndexBuilds();
