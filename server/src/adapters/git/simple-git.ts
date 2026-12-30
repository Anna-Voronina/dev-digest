import { simpleGit, type SimpleGit } from 'simple-git';
import { join, resolve, sep } from 'node:path';
import { mkdir, readFile, access, rm, realpath, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import type {
  GitClient,
  RepoRef,
  CloneOptions,
  UnifiedDiff,
  BlameLine,
  GitCommit,
} from '@devdigest/shared';
import { parseUnifiedDiff } from './diff-parser.js';

/**
 * Depth fetched by `sync()`. Deeper than the shallow clone (CLONE_DEPTH=1) so the
 * previously-indexed sha is usually reachable, keeping the resync diff incremental;
 * when it isn't, the indexer falls back to a full reindex.
 */
const RESYNC_FETCH_DEPTH = 50;

/** Only origin whose clones/fetches ever receive the GitHub token. */
const GITHUB_ORIGIN = 'https://github.com/';

/**
 * Environment passed to authenticated git subprocesses. An explicit
 * allow-list rather than `...process.env`: simple-git's unsafe-operations
 * guard rejects the whole call when vars such as `EDITOR`/`PAGER`/
 * `GIT_SSH_COMMAND` are present, and nothing else from the server's
 * environment needs to reach git.
 */
const PASSTHROUGH_ENV = [
  'PATH',
  'HOME',
  'LANG',
  'LC_ALL',
  'TMPDIR',
  'SYSTEMROOT',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'http_proxy',
  'https_proxy',
  'no_proxy',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'GIT_SSL_CAINFO',
] as const;

export interface SimpleGitClientOptions {
  /**
   * Resolves the GitHub token for network operations (clone/fetch). Read on
   * every call so a token saved in Settings applies without a restart.
   */
  getToken?: () => Promise<string | undefined>;
}

/** A repo ref whose owner/name is not a plain directory name. */
export class UnsafeClonePathError extends Error {
  constructor(repo: RepoRef) {
    super(`Refusing a clone path outside the clone directory for '${repo.owner}/${repo.name}'`);
    this.name = 'UnsafeClonePathError';
  }
}

/**
 * Git environment variables this adapter sets on purpose. simple-git 4's
 * environment guard both REJECTS such vars when passed via `.env()` and
 * silently STRIPS them from the inherited `process.env` unless allowed — the
 * latter would quietly drop `GIT_TERMINAL_PROMPT=0` and let a private clone
 * hang on a credential prompt. Everything else stays guarded.
 */
const ALLOWED_GIT_ENV = [
  'GIT_TERMINAL_PROMPT',
  'GCM_INTERACTIVE',
  'GIT_CONFIG_COUNT',
  'GIT_CONFIG_KEY_0',
  'GIT_CONFIG_VALUE_0',
];

/** `-c` keys this adapter passes itself (simple-git 4 warns on, and its next
 *  major blocks, config keys outside its known-safe list). */
const ALLOWED_GIT_CONFIG = ['core.symlinks'];

/** What every git folder has. Without one of them git doesn't take it as a repository. */
const GIT_FOLDER_ENTRIES = ['HEAD', 'objects', 'refs'] as const;

/** The mode under which git's index stores a symlink. */
const SYMLINK_MODE = '120000';

/**
 * simple-git takes a git process that a signal ended as a success, because it has no
 * exit code then. A `reset` that stopped halfway would count as done.
 */
function findGitError(
  error: Buffer | Error | undefined,
  result: { exitCode: number },
): Buffer | Error | undefined {
  if (error || result.exitCode !== null) {
    return error;
  }
  return Buffer.from('git was ended by a signal');
}

/** The only way this adapter builds a simple-git instance. */
function gitAt(baseDir: string): SimpleGit {
  return simpleGit({
    baseDir,
    allowEnvironment: ALLOWED_GIT_ENV,
    allowConfig: ALLOWED_GIT_CONFIG,
    errors: findGitError,
  });
}

async function hasGitFolder(folder: string): Promise<boolean> {
  try {
    for (const entry of GIT_FOLDER_ENTRIES) {
      await stat(join(folder, '.git', entry));
    }
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return false;
    }
    throw error;
  }

  return true;
}

/**
 * For a folder that has a `.git`. `.git` as the answer only for the folder's own
 * repository: a folder that looks like a bare one gives `.`, and a parent repository
 * gives its full path.
 */
async function isOwnRepository(folder: string): Promise<boolean> {
  const gitDir = await gitAt(folder).raw(['rev-parse', '--git-dir']);

  return gitDir.trim() === '.git';
}

/**
 * The paths that git stores as symlinks in the clone at `folder`, relative to it. With
 * `core.symlinks=false` such a link is a small regular file, so only the index tells.
 * A folder without a `.git` of its own tracks nothing. Every failure is thrown, so
 * that it never reads as "no symlinks".
 */
export async function listSymlinkPaths(folder: string): Promise<Set<string>> {
  try {
    if (!(await hasGitFolder(folder))) {
      return new Set();
    }

    // Otherwise git would answer for a parent repository.
    if (!(await isOwnRepository(folder))) {
      throw new Error("git doesn't take its .git folder as a repository");
    }

    // The whole index, so no path is ever given to git. `-z` keeps paths as they are.
    const output = await gitAt(folder).raw(['ls-files', '-s', '-z']);

    return parseSymlinkPaths(output);
  } catch (error) {
    throw new Error(
      `Couldn't check the local copy for symlinks: ${(error as Error).message.trim()}`,
      { cause: error },
    );
  }
}

/** Entries of `ls-files -s -z`: `<mode> <object> <stage><TAB><path>`, each ended by a NUL. */
function parseSymlinkPaths(lsFilesOutput: string): Set<string> {
  const paths = new Set<string>();

  for (const entry of lsFilesOutput.split('\0')) {
    if (entry.startsWith(`${SYMLINK_MODE} `)) {
      paths.add(entry.slice(entry.indexOf('\t') + 1));
    }
  }

  return paths;
}

function isPlainSegment(s: string): boolean {
  return (
    s.length > 0 && s !== '.' && s !== '..' && !s.includes('/') && !s.includes('\\') && !s.includes('\0')
  );
}

/**
 * GitClient over simple-git. Repos clone to
 * `<cloneDir>/<owner>/<repo>`. We NEVER execute repo code — only git ops.
 *
 * S1 (security hardening):
 *  - `clonePathFor` proves the path stays inside `cloneDir` before any
 *    `rm`/`clone` — the second line of defence behind `parseRepoUrl`.
 *  - A git command starts in a clone's folder only when that folder is a
 *    repository of its own. Otherwise git would work on a parent repository.
 *  - The GitHub token goes in as an `http.https://github.com/.extraHeader`
 *    through `GIT_CONFIG_*` env for one command at a time. It is never put in
 *    the remote URL, so it never lands in the clone's `.git/config`, and it is
 *    scoped to github.com so a redirect cannot carry it to another host.
 */
export class SimpleGitClient implements GitClient {
  private readonly root: string;

  /** For each clone folder that a `sync` is changing: settles when the last one in line is done. */
  private readonly lastTurns = new Map<string, Promise<void>>();

  constructor(
    cloneDir: string,
    private opts: SimpleGitClientOptions = {},
  ) {
    this.root = resolve(cloneDir);
    // Force non-interactive auth so an unauthenticated/private clone fails in
    // ~1s with a clear error instead of hanging on a credential prompt until the
    // job timeout. Set on process.env (inherited by git subprocesses); kept
    // there by ALLOWED_GIT_ENV, which simple-git 4 would otherwise strip.
    process.env.GIT_TERMINAL_PROMPT ??= '0';
    process.env.GCM_INTERACTIVE ??= 'never';
  }

  clonePathFor(repo: RepoRef): string {
    if (!isPlainSegment(repo.owner) || !isPlainSegment(repo.name)) {
      throw new UnsafeClonePathError(repo);
    }
    const dest = resolve(this.root, repo.owner, repo.name);
    if (!dest.startsWith(this.root + sep)) throw new UnsafeClonePathError(repo);
    return dest;
  }

  /**
   * Only reads, so it is safe in a folder that belongs to a parent repository.
   * `false` means that the folder or its own repository isn't there. Every other
   * problem is thrown, such as a git that can't start or that refuses the folder.
   */
  async hasClone(repo: RepoRef): Promise<boolean> {
    const dest = this.clonePathFor(repo);

    // Looked up on disk, because git's messages depend on its language. It also keeps
    // git out of a folder that could only be a repository by the look of its files.
    if (!(await hasGitFolder(dest))) {
      return false;
    }

    return isOwnRepository(dest);
  }

  /** The clone's folder, checked: every git command in a clone starts from here. */
  private async findCheckedFolder(repo: RepoRef): Promise<string> {
    if (!(await this.hasClone(repo))) {
      throw new Error(`No git clone of '${repo.owner}/${repo.name}'`);
    }
    return this.clonePathFor(repo);
  }

  private async git(repo: RepoRef): Promise<SimpleGit> {
    return gitAt(await this.findCheckedFolder(repo));
  }

  /**
   * A simple-git instance for commands that talk to the network. With a token,
   * auth goes in through `GIT_CONFIG_COUNT/KEY/VALUE` — guarded by simple-git
   * and allowed only via ALLOWED_GIT_ENV, for config this class builds itself.
   */
  private async netGit(baseDir: string): Promise<SimpleGit> {
    const token = await this.opts.getToken?.();
    if (!token) return gitAt(baseDir);
    const env: Record<string, string> = {};
    for (const key of PASSTHROUGH_ENV) {
      const v = process.env[key];
      if (v !== undefined) env[key] = v;
    }
    const basic = Buffer.from(`x-access-token:${token}`).toString('base64');
    env.GIT_TERMINAL_PROMPT = '0';
    env.GCM_INTERACTIVE = 'never';
    env.GIT_CONFIG_COUNT = '1';
    env.GIT_CONFIG_KEY_0 = `http.${GITHUB_ORIGIN}.extraHeader`;
    env.GIT_CONFIG_VALUE_0 = `Authorization: Basic ${basic}`;
    return gitAt(baseDir).env(env);
  }

  /**
   * Clones made before S1 carry the PAT inside `origin`
   * (`https://x-access-token:<pat>@github.com/...`). Rewrite such a remote to
   * the canonical credential-free URL; auth now comes from `netGit`.
   */
  private async scrubRemote(folder: string, repo: RepoRef): Promise<void> {
    const g = gitAt(folder);
    const current = await g.remote(['get-url', 'origin']).catch(() => undefined);
    if (typeof current === 'string' && /^https:\/\/[^/]*@/.test(current.trim())) {
      await g.remote(['set-url', 'origin', `${GITHUB_ORIGIN}${repo.owner}/${repo.name}.git`]);
    }
  }

  private async exists(path: string): Promise<boolean> {
    try {
      await access(path, constants.F_OK);
      return true;
    } catch {
      return false;
    }
  }

  /** Runs the tasks of one folder one after another, also after one that failed. */
  private async runInTurn<T>(folder: string, task: () => Promise<T>): Promise<T> {
    const result = (this.lastTurns.get(folder) ?? Promise.resolve()).then(task);
    const ignoreOutcome = () => {
      return undefined;
    };
    const turn = result.then(ignoreOutcome, ignoreOutcome);
    this.lastTurns.set(folder, turn);

    try {
      return await result;
    } finally {
      // No one is waiting behind this turn, so nothing is kept for the folder.
      if (this.lastTurns.get(folder) === turn) {
        this.lastTurns.delete(folder);
      }
    }
  }

  async clone(repo: RepoRef, url: string, opts?: CloneOptions): Promise<{ path: string }> {
    const dest = this.clonePathFor(repo);
    await mkdir(join(this.root, repo.owner), { recursive: true });
    // The same check as in `hasClone`. It throws when it can't look, so nothing is deleted.
    if (await hasGitFolder(dest)) {
      // already cloned → fetch latest
      const folder = await this.findCheckedFolder(repo);
      await this.scrubRemote(folder, repo);
      await (await this.netGit(folder)).fetch();
      return { path: dest };
    }
    // A prior clone may have timed out mid-write, leaving a partial dir without
    // a complete git folder — git clone refuses a non-empty dest, so clear it first.
    if (await this.exists(dest)) await rm(dest, { recursive: true, force: true });
    // `core.symlinks=false`: a symlink committed to the (untrusted) repo is
    // checked out as a small text file holding its target, not a live link
    // out of the clone (S6). Reads are containment-checked regardless, since
    // clones made before this change still have real symlinks.
    const args: string[] = ['clone', '-c', 'core.symlinks=false'];
    if (opts?.depth) args.push('--depth', String(opts.depth));
    if (opts?.branch) args.push('--branch', opts.branch);
    // `--end-of-options`: the URL and destination can never be read as flags.
    args.push('--end-of-options', url, dest);
    await (await this.netGit(this.root)).raw(args);
    return { path: dest };
  }

  async fetchPullHead(repo: RepoRef, n: number): Promise<void> {
    // Fetch the PR head ref into a local ref (GitHub exposes pull/<n>/head).
    const folder = await this.findCheckedFolder(repo);
    await this.scrubRemote(folder, repo);
    await (await this.netGit(folder)).fetch(['origin', `pull/${n}/head:pr-${n}`]);
  }

  async getDefaultBranch(repo: RepoRef): Promise<string> {
    const folder = await this.findCheckedFolder(repo);
    await this.scrubRemote(folder, repo);
    const output = await (await this.netGit(folder)).raw(['ls-remote', '--symref', 'origin', 'HEAD']);
    const branch = findDefaultBranch(output);
    // A name that starts with `-` could be read as an option.
    if (!branch || branch.startsWith('-')) {
      throw new Error(`No default branch was found for '${repo.owner}/${repo.name}'`);
    }
    return branch;
  }

  async sync(repo: RepoRef, branch: string): Promise<{ head: string }> {
    // Resync the read-only mirror to upstream. A fetch only moves the tracking
    // ref, so we `reset --hard` to the downloaded commit to advance local HEAD +
    // worktree — safe here because we never commit to or run code from the clone.
    // Fetch a bounded depth (> the shallow CLONE_DEPTH) so the prior indexed sha
    // is usually reachable for an incremental diff; the indexer falls back to a
    // full reindex when it isn't.
    const folder = await this.findCheckedFolder(repo);
    await this.scrubRemote(folder, repo);
    const g = gitAt(folder);

    // Both sides in full: a shallow clone tracks only the branch it was cloned with.
    const trackingRef = `refs/remotes/origin/${branch}`;
    await (await this.netGit(folder)).fetch([
      'origin',
      `+refs/heads/${branch}:${trackingRef}`,
      '--depth',
      String(RESYNC_FETCH_DEPTH),
    ]);
    // Read before waiting: another `sync` can move the tracking ref in the meantime.
    const downloadedHead = (await g.revparse([trackingRef])).trim();

    // One at a time per clone: a `clean` would delete the files that another reset is
    // writing. The fetch stays outside the turn, so nothing waits for a hanging download,
    // but the fetch of another `sync` that overlaps it can fail on `.git/shallow.lock`.
    return this.runInTurn(folder, async () => {
      // Again: the clone can be gone by now, and git would then work on a parent repository.
      await this.findCheckedFolder(repo);

      // So that the plain fetch in `clone` doesn't ask for a renamed branch.
      await g.remote(['set-branches', 'origin', branch]);
      const previousHead = await g.revparse(['HEAD']).then(
        (sha) => {
          return sha.trim();
        },
        () => {
          return undefined;
        },
      );

      try {
        await g.reset(['--hard', downloadedHead]);
        await removeUntrackedFiles(g);
      } catch (error) {
        // A reset can stop halfway, for example on a full disk.
        if (previousHead) {
          await restoreCommit(g, previousHead);
        }
        throw error;
      }

      return { head: (await g.revparse(['HEAD'])).trim() };
    });
  }

  async currentHead(repo: RepoRef): Promise<string> {
    return (await (await this.git(repo)).revparse(['HEAD'])).trim();
  }

  async diff(repo: RepoRef, base: string, head: string): Promise<UnifiedDiff> {
    const raw = await (await this.git(repo)).diff([`${base}...${head}`]);
    return parseUnifiedDiff(raw);
  }

  /**
   * `git diff --name-only base..head` — used by the incremental indexer to
   * pick the file set that changed since `last_indexed_sha`. Two-dot is
   * intentional (commits reachable from `head` but not `base`), unlike the
   * three-dot symmetric form `diff()` uses for review diffs.
   *
   * A renamed file is listed with its old and its new path (`--no-renames`), so
   * the old path's rows are cleared. `-z` keeps paths as they are: without it git
   * quotes names such as `ü.ts`, which then match no file.
   */
  async diffNameOnly(repo: RepoRef, base: string, head: string): Promise<string[]> {
    if (base === head) return [];
    const raw = await (await this.git(repo)).raw([
      'diff',
      '--name-only',
      '--no-renames',
      '-z',
      `${base}..${head}`,
    ]);

    return raw.split('\0').filter((path) => {
      return path.length > 0;
    });
  }

  async blame(repo: RepoRef, path: string): Promise<BlameLine[]> {
    const raw = await (await this.git(repo)).raw(['blame', '--line-porcelain', '--', path]);
    return parseBlamePorcelain(raw);
  }

  async log(repo: RepoRef, path?: string): Promise<GitCommit[]> {
    const log = await (await this.git(repo)).log(path ? { file: path } : undefined);
    return log.all.map((c) => ({
      sha: c.hash,
      message: c.message,
      author: c.author_name,
      date: c.date,
    }));
  }

  async readFile(repo: RepoRef, path: string): Promise<string> {
    // S6 — the clone is untrusted: prove the real path (after symlinks) is
    // still inside it before reading.
    const root = await realpath(this.clonePathFor(repo));
    const target = await realpath(resolve(root, path));
    if (!target.startsWith(root + sep)) {
      throw new Error(`Path escapes the repository checkout: ${path}`);
    }
    return readFile(target, 'utf8');
  }
}

/**
 * Leaves only the files of the checked-out commit in the working tree: the indexer
 * reads all of them. `-x` removes what the repository's `.gitignore` names too, and
 * the second `-f` a folder that is a repository itself. Only for a checked clone.
 */
async function removeUntrackedFiles(g: SimpleGit): Promise<void> {
  await g.raw(['clean', '-ffdx']);
}

/** Puts an earlier commit back as far as it can, so it never replaces the first error. */
async function restoreCommit(g: SimpleGit, sha: string): Promise<void> {
  await g.reset(['--hard', sha]).catch(() => {
    return undefined;
  });
  await removeUntrackedFiles(g).catch(() => {
    return undefined;
  });
}

/** The branch in the `ref: refs/heads/<branch><TAB>HEAD` line of `ls-remote --symref`. */
function findDefaultBranch(lsRemoteOutput: string): string | undefined {
  for (const line of lsRemoteOutput.split('\n')) {
    const match = /^ref: refs\/heads\/([^\t]+)\tHEAD$/.exec(line);
    if (match) {
      return match[1];
    }
  }
  return undefined;
}

function parseBlamePorcelain(raw: string): BlameLine[] {
  const out: BlameLine[] = [];
  const lines = raw.split('\n');
  let sha = '';
  let author = '';
  let date = '';
  let summary = '';
  let lineNo = 0;
  for (const line of lines) {
    const header = line.match(/^([0-9a-f]{40})\s+\d+\s+(\d+)/);
    if (header) {
      sha = header[1]!;
      lineNo = Number(header[2]);
    } else if (line.startsWith('author ')) author = line.slice(7);
    else if (line.startsWith('author-time '))
      date = new Date(Number(line.slice(12)) * 1000).toISOString();
    else if (line.startsWith('summary ')) summary = line.slice(8);
    else if (line.startsWith('\t')) {
      out.push({ line: lineNo, sha, author, date, summary });
    }
  }
  return out;
}
