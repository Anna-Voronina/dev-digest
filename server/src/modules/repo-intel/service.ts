/**
 * RepoIntelService — the `repoIntel.*` facade.
 *
 * Every read degrades to a valid, empty result (see types.ts header) when the
 * layer is switched off or has no data:
 *   - `getBlastRadius`, the repo map and the rank-driven reads use only the
 *     saved index in Postgres.
 *   - `getCallerSignatures` and `getUnresolvedReferences` are diff-scoped and
 *     parse files of the clone.
 *   - `getIndexState` synthesises a degraded row when none was saved, so callers
 *     never throw.
 */
import type { RepoIndexState, RepoRef, ResyncFailureReason } from '@devdigest/shared';
import { z } from 'zod';
import type { Container } from '../../platform/container.js';
import {
  parseImports,
  parseInvocationHeads,
  parseSymbols,
  langForFile,
} from '../../adapters/astgrep/index.js';
import { readContainedFile } from '../../platform/contained-read.js';
import { NotFoundError } from '../../platform/errors.js';
import { extname } from 'node:path';
import { RepoIntelRepository, type IndexerEdgeRow } from './repository.js';
import { buildCallers, listChangedSymbols, mergeFactsByCallerFile } from './helpers.js';
import type {
  BlastCallerRow,
  BlastResult,
  FileRankRow,
  IndexLogger,
  IndexResult,
  IndexState,
  RefRow,
  RepoIntel,
  RepoMapResult,
  SignatureRow,
  SymbolRow,
} from './types.js';
import {
  BFS_DEPTH,
  DEFAULT_REPO_MAP_TOKEN_BUDGET,
  INDEX_JOB_KIND,
  INDEXER_VERSION,
  MAX_CALLERS_PER_SYMBOL,
  RESYNC_JOB_KIND,
  SUPPORTED_EXT,
} from './constants.js';
import { runFullIndex, type IndexPayload } from './pipeline/full.js';
import { runIncremental } from './pipeline/incremental.js';
import { runningIndexBuilds } from './index-builds.js';
import { ResyncFailedError, ResyncTracker } from './resyncs.js';

/**
 * GLOBALS allowlist — common JS/TS builtins + runtime that appear as bare
 * invocations and are NOT phantoms. Tune for PRECISION (false-positive cost
 * > false-negative cost). Anything we miss here can be added
 * later; everything we include here is widely-used baseline.
 *
 * Kept module-scoped (not re-built per call) so the `.has(name)` lookup stays
 * O(1) on the hot path. The list intentionally errs on the inclusive side for
 * standard globals — better to under-flag than to spam reviewers with noise.
 */
const PHANTOM_GLOBALS_ALLOWLIST: ReadonlySet<string> = new Set([
  // Console / process / runtime
  'console', 'process', 'globalThis', 'require', 'module', 'exports',
  '__dirname', '__filename',
  // Math/JSON
  'Math', 'JSON',
  // Core ctors
  'Object', 'Array', 'String', 'Number', 'Boolean', 'Symbol', 'Promise',
  'Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError',
  'Map', 'Set', 'WeakMap', 'WeakSet', 'Date', 'RegExp', 'Proxy', 'Reflect',
  'BigInt',
  // Timers / microtask
  'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval',
  'setImmediate', 'clearImmediate', 'queueMicrotask', 'structuredClone',
  // Web/Fetch standard
  'fetch', 'URL', 'URLSearchParams', 'TextEncoder', 'TextDecoder',
  'AbortController', 'AbortSignal', 'Headers', 'Request', 'Response',
  'FormData', 'Blob', 'File', 'FileReader',
  // Node
  'Buffer',
  // Browser globals
  'window', 'document', 'navigator', 'localStorage', 'sessionStorage',
  'performance', 'crypto', 'location', 'history',
  // Numeric coercion / URI
  'parseInt', 'parseFloat', 'isNaN', 'isFinite',
  'encodeURIComponent', 'decodeURIComponent', 'encodeURI', 'decodeURI',
  // Misc keywords-that-parse-as-identifiers
  'super', 'this', 'arguments', 'undefined', 'NaN', 'Infinity',
  // Test/runtime affordances (vitest/jest globals; harmless to allow)
  'describe', 'it', 'test', 'expect', 'beforeAll', 'beforeEach',
  'afterAll', 'afterEach', 'vi', 'jest',
]);

const resyncPayloadSchema = z.object({ repoId: z.string() });

export class RepoIntelService implements RepoIntel {
  private readonly repo: RepoIntelRepository;
  /** Only the instance that registers the jobs starts and reads re-syncs. */
  private readonly resyncs = new ResyncTracker();

  /** `logger` is only used by the indexing jobs and the re-sync. */
  constructor(
    private container: Container,
    private logger?: IndexLogger,
  ) {
    this.repo = new RepoIntelRepository(container.db);
  }

  // -------------------------------------------------------------------------
  // Indexing — T2.2 worker. The job handlers (registered via
  // registerIndexJobHandlers below) are the ASYNC entry; these methods are
  // SYNC-from-the-handler (they ARE the handler body). HTTP/Repo callers go
  // through `container.jobs.enqueue(INDEX_JOB_KIND, ...)` so the clone job
  // closes promptly and the index runs in the background.
  // -------------------------------------------------------------------------

  /**
   * Run a full index of the repo INLINE (no enqueue). The job handler for
   * INDEX_JOB_KIND delegates to this, and tests / explicit calls can also
   * use it. The CI runner needs the synchronous variant — long-running CI
   * jobs already have their own time budget and don't want a second queue.
   */
  async indexRepo(repoId: string): Promise<IndexResult> {
    return runFullIndex(this.container, this.repo, { repoId }, this.logger);
  }

  /**
   * Run an incremental refresh INLINE. No job calls it: a re-sync runs the pipeline itself.
   * If the persisted state is missing or its `indexerVersion` is stale, this
   * delegates to `runFullIndex` internally.
   */
  async refreshIndex(repoId: string): Promise<IndexResult> {
    return runIncremental(this.container, this.repo, { repoId }, this.logger);
  }

  /**
   * Manual "re-analyze": ask GitHub for the default branch, advance the clone to
   * its tip, save the name, then index. The incremental pass falls back to a full
   * reindex when the diff base is unreachable or the indexer version moved — never
   * a destructive re-clone. A saved index that isn't `full` is rebuilt in full,
   * also without new commits.
   *
   * Returns the result of a `full` or `partial` build and throws
   * `ResyncFailedError` for everything else. Without a clone path it also saves a
   * state row that says so.
   */
  async resyncRepo(repoId: string): Promise<IndexResult> {
    const repo = await this.runResyncStep(repoId, 'index_build_failed', () => {
      return this.repo.getRepoBasics(repoId);
    });

    if (!repo?.clonePath) {
      const result = await this.runResyncStep(repoId, 'index_build_failed', () => {
        return runFullIndex(this.container, this.repo, { repoId }, this.logger);
      });

      return this.checkResyncResult(repoId, result);
    }

    const ref: RepoRef = { owner: repo.owner, name: repo.name };
    const isCloned = await this.runResyncStep(repoId, 'index_build_failed', () => {
      return this.container.git.hasClone(ref);
    });
    if (!isCloned) {
      throw this.failResync(repoId, 'not_cloned', {});
    }

    const branch = await this.runResyncStep(repoId, 'download_failed', async () => {
      const found = await this.container.git.getDefaultBranch(ref);
      await this.container.git.sync(ref, found);

      return found;
    });

    const result = await this.runResyncStep(repoId, 'index_build_failed', async () => {
      await this.repo.saveDefaultBranch(repoId, branch);
      const state = await this.repo.tryGetIndexState(repoId);
      const build = state?.status === 'full' ? runIncremental : runFullIndex;

      return build(this.container, this.repo, { repoId }, this.logger);
    });

    return this.checkResyncResult(repoId, result);
  }

  /** Runs one step of a re-sync. Its error is logged here, and only `reason` goes on. */
  private async runResyncStep<T>(
    repoId: string,
    reason: ResyncFailureReason,
    step: () => Promise<T>,
  ): Promise<T> {
    try {
      return await step();
    } catch (error) {
      throw this.failResync(repoId, reason, { err: error });
    }
  }

  private failResync(
    repoId: string,
    reason: ResyncFailureReason,
    details: object,
  ): ResyncFailedError {
    this.logger?.error({ ...details, repoId, reason }, 'repo-intel: re-sync failed');

    return new ResyncFailedError(reason);
  }

  private checkResyncResult(repoId: string, result: IndexResult): IndexResult {
    if (result.status === 'full' || result.status === 'partial') return result;

    const reason = result.reason === 'no_clone' ? 'not_cloned' : 'index_build_failed';
    throw this.failResync(repoId, reason, { indexReason: result.reason });
  }

  /**
   * The ID of the re-sync that was started, or of the running one that this
   * request joins. `null` when none could be started.
   */
  async startResync(workspaceId: string, repoId: string): Promise<string | null> {
    await this.assertRepoInWorkspace(workspaceId, repoId);

    try {
      return await this.resyncs.start(repoId, () => {
        return this.container.jobs.enqueue(workspaceId, RESYNC_JOB_KIND, { repoId });
      });
    } catch (error) {
      this.logger?.error({ err: error, repoId }, "repo-intel: re-sync couldn't be started");
      return null;
    }
  }

  /** The index state and the latest re-sync of a repository. */
  async readIndexState(workspaceId: string, repoId: string): Promise<RepoIndexState> {
    await this.assertRepoInWorkspace(workspaceId, repoId);

    // The re-sync first: one that reads as ended then comes with the state after it.
    const resync = this.resyncs.getLatest(repoId);
    const state = await this.getIndexState(repoId);

    return { ...state, updatedAt: state.updatedAt.toISOString(), resync };
  }

  private async assertRepoInWorkspace(workspaceId: string, repoId: string): Promise<void> {
    if (!(await this.repo.checkIsInWorkspace(workspaceId, repoId))) {
      throw new NotFoundError('Repo not found');
    }
  }

  /**
   * Register the INDEX and RESYNC job handlers on the JobRunner.
   * Mirrors `RepoService.registerCloneJobHandler` so the registration is an
   * explicit one-shot at app startup (`repoIntel/routes.ts` invokes this).
   *
   * JobRunner expects `Promise<void>`, so the handlers drop the IndexResult.
   * How a re-sync ended is kept by `ResyncTracker`; the other one shows only in
   * `repo_index_state`.
   */
  registerIndexJobHandlers(): void {
    this.container.jobs.register(INDEX_JOB_KIND, async (payload) => {
      await this.indexRepo((payload as IndexPayload).repoId);
    });
    this.container.jobs.register(RESYNC_JOB_KIND, async (payload, { jobId }) => {
      const { repoId } = resyncPayloadSchema.parse(payload);
      await this.resyncs.run(repoId, jobId, () => {
        return this.resyncRepo(repoId);
      });
    });
  }

  /**
   * ALWAYS works. If `repo_index_state` exists and has a row, returns it.
   * Otherwise synthesises a degraded row so callers can branch on `degraded`
   * without ever hitting a thrown error.
   */
  async getIndexState(repoId: string): Promise<IndexState> {
    const persisted = await this.findShownIndexState(repoId);
    if (persisted) return persisted;
    return {
      repoId,
      status: 'degraded',
      filesIndexed: 0,
      filesSkipped: 0,
      durationMs: 0,
      reason: 'no_data',
      lastIndexedSha: '',
      indexerVersion: INDEXER_VERSION,
      updatedAt: new Date(0),
      degraded: true,
      degradedReason: 'no_data',
    };
  }

  // -------------------------------------------------------------------------
  // Reads.
  // -------------------------------------------------------------------------

  /**
   * The saved index state as readers see it: while a build replaces the index,
   * the one from before it. `null` means that there is none.
   */
  private async findShownIndexState(
    repoId: string,
    opts?: { shouldThrow?: boolean },
  ): Promise<IndexState | null> {
    const kept = runningIndexBuilds.findState(repoId);
    if (kept !== undefined) return kept;

    const saved = await this.repo.tryGetIndexState(repoId, opts);
    // A build may have marked the index between the two looks.
    const keptSince = runningIndexBuilds.findState(repoId);

    return keptSince !== undefined ? keptSince : saved;
  }

  /**
   * The blast radius of the changed files, read from the saved index. Nothing is
   * parsed and the clone isn't read: without a usable index the map is empty and
   * `reason` says why. A database error is thrown, so it doesn't read as "not
   * indexed". An index of an older indexer version still gives its map, marked
   * as partial.
   *
   * Callers are PRECISE: only references whose `decl_file` resolved to a changed
   * file count. That favours precision over recall — an ambiguous
   * (NULL decl_file) reference is not asserted as a caller.
   */
  async getBlastRadius(repoId: string, changedFiles: string[]): Promise<BlastResult> {
    const state = await this.findShownIndexState(repoId, { shouldThrow: true });
    const empty: BlastResult = {
      changedSymbols: [],
      callers: [],
      impactedEndpoints: [],
      factsByFile: {},
      indexStatus: state?.status ?? null,
      indexedSha: state?.lastIndexedSha || null,
      notIndexedFiles: [],
      degraded: true,
    };

    if (!this.container.config.repoIntelEnabled) {
      return { ...empty, reason: 'flag_off' };
    }

    if (!state || state.status === 'degraded' || state.status === 'failed') {
      return { ...empty, reason: state?.degradedReason ?? 'no_data' };
    }

    const declaredRows = await this.repo.getSymbolRows(repoId, changedFiles);
    const symbols = listChangedSymbols(declaredRows);
    const names = [
      ...new Set(
        symbols.map((symbol) => {
          return symbol.name;
        }),
      ),
    ];

    const references = await this.repo.getResolvedCallers(repoId, changedFiles, names);
    const referringFiles = [
      ...new Set(
        references.map((reference) => {
          return reference.fromPath;
        }),
      ),
    ];
    const referringSymbols = await this.repo.getSymbolRows(repoId, referringFiles);
    const { callers, countCallers } = buildCallers(references, referringSymbols);

    const factsByFile = await this.readFactsByCallerFile(repoId, callers);
    const impactedEndpoints = new Set(
      Object.values(factsByFile).flatMap((facts) => {
        return facts.endpoints;
      }),
    );
    // An older version saved other endpoints and missed callers.
    const isIncomplete = state.status === 'partial' || state.indexerVersion !== INDEXER_VERSION;

    return {
      ...empty,
      changedSymbols: symbols.map((symbol) => {
        return { ...symbol, callerCount: countCallers(symbol.file, symbol.name) };
      }),
      callers,
      impactedEndpoints: [...impactedEndpoints],
      factsByFile,
      notIndexedFiles: await this.listNotIndexedFiles(repoId, changedFiles),
      degraded: isIncomplete,
      reason: isIncomplete ? (state.degradedReason ?? 'index_partial') : undefined,
    };
  }

  /**
   * Endpoints and cron jobs of each caller file and of the files that import it,
   * up to `BFS_DEPTH` steps. Test callers don't start a search.
   */
  private async readFactsByCallerFile(
    repoId: string,
    callers: BlastCallerRow[],
  ): Promise<BlastResult['factsByFile']> {
    const callerFiles = [
      ...new Set(
        callers
          .filter((caller) => {
            return !caller.isTest;
          })
          .map((caller) => {
            return caller.file;
          }),
      ),
    ];
    const reached = new Set(callerFiles);
    let edges: IndexerEdgeRow[] = [];
    let frontier = callerFiles;

    // A caller's own file is step 1.
    for (let step = 1; step < BFS_DEPTH && frontier.length > 0; step += 1) {
      const found = await this.repo.getImporters(repoId, frontier);
      edges = edges.concat(found);
      frontier = [
        ...new Set(
          found.map((edge) => {
            return edge.fromFile;
          }),
        ),
      ].filter((file) => {
        return !reached.has(file);
      });

      for (const file of frontier) {
        reached.add(file);
      }
    }

    const facts = await this.repo.getFileFacts(repoId, [...reached]);

    return mergeFactsByCallerFile(callerFiles, edges, facts);
  }

  /** Changed source files without a rank row: every indexed file has one. */
  private async listNotIndexedFiles(repoId: string, changedFiles: string[]): Promise<string[]> {
    const sourceFiles = changedFiles.filter((file) => {
      return (SUPPORTED_EXT as readonly string[]).includes(extname(file).toLowerCase());
    });
    const ranked = await this.repo.getFileRankFor(repoId, sourceFiles);
    const indexed = new Set(
      ranked.map((row) => {
        return row.path;
      }),
    );

    return sourceFiles.filter((file) => {
      return !indexed.has(file);
    });
  }

  /**
   * Serve the cached repo-map for the repo's last-indexed SHA. The map is only
   * rendered by the pipeline at `DEFAULT_REPO_MAP_TOKEN_BUDGET`; other budgets
   * (or an unindexed / partial-without-rank repo) miss and degrade cleanly.
   */
  async getRepoMap(repoId: string, tokenBudget?: number): Promise<RepoMapResult> {
    const degraded: RepoMapResult = {
      text: '',
      tokens: 0,
      cached: false,
      degraded: true,
      reason: 'no_data',
    };
    if (!this.container.config.repoIntelEnabled) {
      return { ...degraded, reason: 'flag_off' };
    }
    const state = await this.findShownIndexState(repoId);
    if (!state || !state.lastIndexedSha) return degraded;
    const budget = tokenBudget ?? DEFAULT_REPO_MAP_TOKEN_BUDGET;
    const hit = await this.repo.getRepoMapCache(repoId, state.lastIndexedSha, budget);
    if (!hit) return degraded;
    return { text: hit.mapText, tokens: hit.tokenCount, cached: true };
  }

  /** Percentile per path from `file_rank` (smart-diff / run-executor "top-N%"). */
  async getFileRank(repoId: string, paths: string[]): Promise<FileRankRow[]> {
    if (!this.container.config.repoIntelEnabled) return [];
    if (paths.length === 0) return [];
    return this.repo.getFileRankFor(repoId, paths);
  }

  /** Persistent symbol read-model (T2 columns) for the given files. */
  async getSymbolsInFiles(repoId: string, paths: string[]): Promise<SymbolRow[]> {
    if (!this.container.config.repoIntelEnabled) return [];
    if (paths.length === 0) return [];
    const rows = await this.repo.getSymbolRows(repoId, paths);
    return rows.map((r) => ({
      file: r.path,
      name: r.name,
      kind: r.kind,
      exported: r.exported,
      startLine: r.line ?? 0,
      endLine: r.endLine ?? r.line ?? 0,
      signature: r.signature,
    }));
  }

  /**
   * T1.3 — diff-scoped, best-effort callers-in-prompt fuel.
   *
   * For each symbol declared in a changed file (astgrep parseSymbols), find
   * cross-file callers via the EXISTING ripgrep-backed `container.codeIndex.
   * references()` (the same path blast already trusts), then label each caller
   * with its enclosing symbol + signature (astgrep parseSymbols of the caller
   * file). rank=0 until T3 wires file_rank.
   *
   * Skips type/interface symbols (no call sites). Returns at most `limit` rows,
   * deduped by (file, symbol, viaSymbol). Degraded gate: flag off, missing
   * clone, or empty input → `[]`.
   */
  async getCallerSignatures(
    repoId: string,
    changedFiles: string[],
    limit: number = MAX_CALLERS_PER_SYMBOL,
  ): Promise<SignatureRow[]> {
    if (!this.container.config.repoIntelEnabled) return [];
    if (changedFiles.length === 0) return [];

    const repo = await this.repo.getRepoBasics(repoId);
    if (!repo || !repo.clonePath) return [];

    // 1. Symbols declared in changed files. Filter to symbols that can BE
    //    called (function / method / class). Type/interface aliases have no
    //    call sites, so chasing references for them just wastes work.
    const declaredSymbols = new Map<string, { file: string; kind: string }>();
    for (const file of changedFiles) {
      if (!langForFile(file)) continue;
      const source = await readClone(repo.clonePath, file);
      if (source == null) continue;
      try {
        for (const s of parseSymbols(file, source)) {
          if (s.kind !== 'function' && s.kind !== 'method' && s.kind !== 'class') continue;
          // Dual-emit (Class.method + method): only store the bare name; the
          // qualified form would double-count callers.
          if (s.name.includes('.')) continue;
          if (!declaredSymbols.has(s.name)) {
            declaredSymbols.set(s.name, { file, kind: s.kind });
          }
        }
      } catch {
        // skip unparseable files — diff-scoped, never throw
      }
    }
    if (declaredSymbols.size === 0) return [];

    const ref: RepoRef = { owner: repo.owner, name: repo.name };
    const out: SignatureRow[] = [];
    const seen = new Set<string>();
    // Cache caller-file astgrep parses so we don't re-parse the same file per
    // referenced symbol.
    const callerSymbolsByFile = new Map<string, ReturnType<typeof parseSymbols>>();

    for (const [symbolName, decl] of declaredSymbols) {
      if (out.length >= limit) break;
      let refs;
      try {
        refs = await this.container.codeIndex.references(ref, symbolName);
      } catch {
        continue;
      }
      for (const r of refs) {
        if (out.length >= limit) break;
        if (r.fromPath === decl.file) continue; // skip self-references

        // Parse the caller file once; reuse for further symbols in this loop.
        let callerSyms = callerSymbolsByFile.get(r.fromPath);
        if (callerSyms === undefined) {
          if (!langForFile(r.fromPath)) {
            callerSymbolsByFile.set(r.fromPath, []);
            callerSyms = [];
          } else {
            const callerSrc = await readClone(repo.clonePath, r.fromPath);
            if (callerSrc == null) {
              callerSymbolsByFile.set(r.fromPath, []);
              callerSyms = [];
            } else {
              try {
                callerSyms = parseSymbols(r.fromPath, callerSrc);
              } catch {
                callerSyms = [];
              }
              callerSymbolsByFile.set(r.fromPath, callerSyms);
            }
          }
        }

        // Pick the enclosing top-level symbol (largest line ≤ ref.line, no
        // qualified names — match blast/helpers.ts callerName behavior).
        const enclosing = (callerSyms ?? [])
          .filter((s) => s.line <= r.line && !s.name.includes('.'))
          .sort((a, b) => b.line - a.line)[0];
        if (!enclosing) continue; // no enclosing symbol → no signature to emit
        const signature = enclosing.signature;
        if (!signature) continue;

        const dedupKey = `${r.fromPath}|${enclosing.name}|${symbolName}`;
        if (seen.has(dedupKey)) continue;
        seen.add(dedupKey);

        out.push({
          file: r.fromPath,
          symbol: enclosing.name,
          signature,
          rank: 0, // enriched from file_rank below (T3)
        });
      }
    }

    // T3: enrich each caller with its file's rank percentile so the prompt can
    // lead with the most important callers. No-op when no index exists yet.
    if (out.length > 0) {
      const files = [...new Set(out.map((o) => o.file))];
      const ranks = await this.repo.getFileRankFor(repoId, files);
      if (ranks.length > 0) {
        const byFile = new Map(ranks.map((r) => [r.path, r.percentile]));
        for (const o of out) o.rank = byFile.get(o.file) ?? 0;
        out.sort((a, b) => b.rank - a.rank);
      }
    }

    return out;
  }

  /**
   * T1.3 — diff-scoped phantom-API gate fuel.
   *
   * For each changed file: collect bare invocation heads (astgrep
   * parseInvocationHeads). A head is PHANTOM iff it is NOT declared in this
   * file, NOT imported in this file, NOT a JS/TS keyword, and NOT a known
   * runtime/builtin global. `declFile` is intentionally `null` in T1 — Tier 1
   * is ephemeral (no persistent decl_file column; that lands in T2).
   *
   * Degraded gate: flag off, missing clone, or no parseable files → `[]`.
   * NEVER throws — per-file parse errors are swallowed.
   */
  async getUnresolvedReferences(repoId: string, files: string[]): Promise<RefRow[]> {
    if (!this.container.config.repoIntelEnabled) return [];
    if (files.length === 0) return [];

    const repo = await this.repo.getRepoBasics(repoId);
    if (!repo || !repo.clonePath) return [];

    const out: RefRow[] = [];

    for (const file of files) {
      const ext = extname(file).toLowerCase();
      if (!(SUPPORTED_EXT as readonly string[]).includes(ext)) continue;

      const source = await readClone(repo.clonePath, file);
      if (source == null) continue;

      let declared: ReturnType<typeof parseSymbols>;
      let imports: ReturnType<typeof parseImports>;
      let heads: ReturnType<typeof parseInvocationHeads>;
      try {
        declared = parseSymbols(file, source);
        imports = parseImports(file, source);
        heads = parseInvocationHeads(file, source);
      } catch {
        // Tree-sitter is lenient but a napi-level failure shouldn't blow up
        // the whole gate. Skip the file (= "no phantoms here" — conservative).
        continue;
      }

      // Build the "declared-or-imported" name set. parseSymbols already emits
      // both qualified (`Class.method`) and bare (`method`) forms, so a method
      // declared anywhere in the file is resolvable as the bare invocation.
      const knownNames = new Set<string>();
      for (const s of declared) knownNames.add(s.name);
      for (const i of imports) knownNames.add(i.name);

      for (const head of heads) {
        if (knownNames.has(head.name)) continue;
        if (PHANTOM_GLOBALS_ALLOWLIST.has(head.name)) continue;
        out.push({
          refFile: file,
          refLine: head.line,
          symbolName: head.name,
          declFile: null, // T1: ephemeral
        });
      }
    }

    return out;
  }

  /** Top-N files by rank, minus tests/configs/migrations — conventions sample. */
  async getConventionSamples(repoId: string, n: number): Promise<string[]> {
    return this.getTopFilesByRank(repoId, n);
  }

  /**
   * Top-N file paths by rank DESC, dropping tests/configs/migrations and any
   * caller-supplied `exclude` substrings. Over-fetches by 10× before filtering
   * so the post-filter still yields N where possible.
   */
  async getTopFilesByRank(
    repoId: string,
    n: number,
    opts?: { exclude?: string[] },
  ): Promise<string[]> {
    if (!this.container.config.repoIntelEnabled) return [];
    if (n <= 0) return [];
    const exclude = opts?.exclude ?? [];
    const rows = await this.repo.getRankedPaths(repoId, Math.max(n * 10, 100));
    const out: string[] = [];
    for (const r of rows) {
      if (isJunkPath(r.path)) continue;
      if (exclude.some((e) => r.path.includes(e))) continue;
      out.push(r.path);
      if (out.length >= n) break;
    }
    return out;
  }

  /**
   * Dependency chains from the highest-ranked files (onboarding reading-path).
   * For each of the top roots, greedily follow the highest-ranked import target
   * up to BFS_DEPTH hops. Pure read over `file_edges` + `file_rank`.
   */
  async getCriticalPaths(repoId: string): Promise<string[][]> {
    if (!this.container.config.repoIntelEnabled) return [];
    const edges = await this.repo.getEdges(repoId);
    if (edges.length === 0) return [];

    const ranked = await this.repo.getRankedPaths(repoId, 100_000);
    const rankOf = new Map(ranked.map((r) => [r.path, r.rank]));

    // Adjacency importer → imported.
    const adj = new Map<string, string[]>();
    for (const e of edges) {
      const arr = adj.get(e.fromFile);
      if (arr) arr.push(e.toFile);
      else adj.set(e.fromFile, [e.toFile]);
    }

    const roots = ranked.slice(0, CRITICAL_PATH_ROOTS).map((r) => r.path);
    const paths: string[][] = [];
    const seenPaths = new Set<string>();
    for (const root of roots) {
      const chain = [root];
      const inChain = new Set(chain);
      let cur = root;
      for (let depth = 0; depth < BFS_DEPTH; depth += 1) {
        const next = (adj.get(cur) ?? [])
          .filter((t) => !inChain.has(t))
          .sort((a, b) => (rankOf.get(b) ?? 0) - (rankOf.get(a) ?? 0))[0];
        if (!next) break;
        chain.push(next);
        inChain.add(next);
        cur = next;
      }
      if (chain.length < 2) continue;
      const key = chain.join('>');
      if (seenPaths.has(key)) continue;
      seenPaths.add(key);
      paths.push(chain);
    }
    return paths;
  }
}

/** How many top-ranked files seed `getCriticalPaths` dependency chains. */
const CRITICAL_PATH_ROOTS = 5;

/**
 * Path kinds excluded from rank-driven file samples (conventions/onboarding):
 * tests, configs, declaration files, migrations, generated dirs. Substring
 * match on the repo-relative path (kept deliberately simple + deterministic).
 */
const JUNK_PATH_PATTERNS = [
  '.test.',
  '.spec.',
  '.d.ts',
  '__tests__/',
  '__mocks__/',
  '/test/',
  '/tests/',
  '/migrations/',
  '/__fixtures__/',
  '.config.',
  'vitest.',
  'jest.',
  'eslint',
  'prettier',
] as const;

function isJunkPath(path: string): boolean {
  const lower = path.toLowerCase();
  return JUNK_PATH_PATTERNS.some((p) => lower.includes(p));
}

async function readClone(clonePath: string, file: string): Promise<string | null> {
  // S6 — containment-checked: a committed symlink can't read outside the clone.
  return readContainedFile(clonePath, file);
}
