import { Octokit } from 'octokit';
import { z } from 'zod';
import type {
  GitHubClient,
  RepoRef,
  PrMeta,
  PrDetail,
  PrStatus,
  GitHubReviewPayload,
  CreateReviewCommentInput,
  PrReviewComment,
  OpenPrPayload,
  CommitFilesPayload,
  IssueMeta,
  PullTouchingFiles,
  PullsTouchingFiles,
} from '@devdigest/shared';
import { ExternalServiceError } from '../../platform/errors.js';
import { withRetry, withTimeout } from '../../platform/resilience.js';

const TIMEOUT = 30_000;
/** A page view waits for the prior PRs, so this request gets less time than the others. */
const HISTORY_TIMEOUT = 10_000;
const COMMITS_PER_PATH = 10;
const PULLS_PER_COMMIT = 5;

const AssociatedPull = z.object({
  number: z.number().int(),
  title: z.string(),
  mergedAt: z.string().nullable(),
  author: z.object({ login: z.string() }).nullable(),
  baseRepository: z.object({ id: z.string() }).nullable(),
});

/** The commits that changed one path, each with its pull requests. */
const PathHistory = z.object({
  nodes: z.array(
    z
      .object({
        associatedPullRequests: z
          .object({ nodes: z.array(AssociatedPull.nullable()) })
          .nullable(),
      })
      .nullable(),
  ),
});

const TouchingFilesData = z.object({
  repository: z.object({
    id: z.string(),
    pullRequest: z.object({ mergedAt: z.string().nullable() }).nullable(),
    // Null in an empty repository. The target's fields are the aliases, one per path.
    defaultBranchRef: z.object({ target: z.record(z.string(), PathHistory) }).nullable(),
  }),
});

type TouchingFilesRepository = z.infer<typeof TouchingFilesData>['repository'];

/** One history per path, under the alias `f<index>`. The paths themselves go in as variables. */
function buildTouchingFilesQuery(pathCount: number): string {
  const indexes = Array.from({ length: pathCount }, (_, index) => {
    return index;
  });
  const declarations = indexes
    .map((index) => {
      return `$p${index}: String!`;
    })
    .join(', ');
  const histories = indexes
    .map((index) => {
      return `f${index}: history(first: ${COMMITS_PER_PATH}, path: $p${index}) { ...PathHistory }`;
    })
    .join('\n          ');

  return `query PullsTouchingFiles($owner: String!, $name: String!, $number: Int!, ${declarations}) {
  repository(owner: $owner, name: $name) {
    id
    pullRequest(number: $number) { mergedAt }
    defaultBranchRef {
      target {
        ... on Commit {
          ${histories}
        }
      }
    }
  }
}

fragment PathHistory on CommitHistoryConnection {
  nodes {
    associatedPullRequests(first: ${PULLS_PER_COMMIT}) {
      nodes { number title mergedAt author { login } baseRepository { id } }
    }
  }
}`;
}

/**
 * The merged PRs of the answer, each once, with the paths it was found under.
 * In a fork GitHub also returns PRs of the original repository: those are dropped.
 */
function collectMergedPulls(
  repository: TouchingFilesRepository,
  paths: string[],
): PullTouchingFiles[] {
  const pullsByNumber = new Map<number, PullTouchingFiles>();
  const histories = repository.defaultBranchRef?.target;

  if (!histories) {
    return [];
  }

  paths.forEach((path, index) => {
    const history = histories[`f${index}`];

    if (!history) {
      throw createHistoryError(
        'GitHub returned an unknown answer',
        new Error(`The answer has no history for file ${index}`),
      );
    }

    const associated = history.nodes.flatMap((commit) => {
      return commit?.associatedPullRequests?.nodes ?? [];
    });

    for (const pull of associated) {
      if (!pull?.mergedAt || pull.baseRepository?.id !== repository.id) {
        continue;
      }

      const known = pullsByNumber.get(pull.number);

      if (!known) {
        pullsByNumber.set(pull.number, {
          number: pull.number,
          title: pull.title,
          author: pull.author?.login ?? 'unknown',
          merged_at: pull.mergedAt,
          paths: [path],
        });
      } else if (!known.paths.includes(path)) {
        known.paths.push(path);
      }
    }
  });

  return [...pullsByNumber.values()];
}

/** An error with our own text for the client, and the original as `cause` for the log. */
function createHistoryError(message: string, cause: unknown): ExternalServiceError {
  const failure = new ExternalServiceError(message);
  failure.cause = cause;

  return failure;
}

/**
 * The saved token without the prefix that Octokit removes before it adds its own, and
 * without spaces around it: the part of the token that a header value quotes.
 */
function stripTokenPrefix(token: string): string {
  return token
    .trimStart()
    .replace(/^(token|bearer) +/i, '')
    .trim();
}

/** Our own text and at most the status: Octokit's messages quote GitHub. */
function toHistoryError(error: unknown, token: string): ExternalServiceError {
  const { status, response } = error as { status?: unknown; response?: unknown };
  const secret = stripTokenPrefix(token);

  // The message of a refused header value quotes it, so a broken token would reach the log.
  // The header is trimmed before it is checked, so the token is looked for trimmed too.
  if (error instanceof Error && secret) {
    error.message = error.message.replaceAll(secret, '[REDACTED]');
  }

  // Without a response GitHub never answered, although Octokit then sets status 500.
  if (!response) {
    return createHistoryError("GitHub didn't answer the request", error);
  }

  // An answer with GraphQL errors, such as a used up request limit, has no `status`.
  if (typeof status !== 'number') {
    return createHistoryError('GitHub returned an error', error);
  }

  return createHistoryError(`GitHub couldn't answer the request (status ${status})`, error);
}

function mapStatus(state: string, merged: boolean | undefined): PrStatus {
  if (merged) return 'merged';
  if (state === 'closed') return 'closed';
  return 'open';
}

/**
 * GitHubClient over Octokit REST — thin. PAT auth (fine-grained).
 * Reads PR list/detail/files/commits/issue/text files and the merged PRs of some
 * paths (GraphQL); posts reviews; opens PRs.
 */
export class OctokitGitHubClient implements GitHubClient {
  private octokit: Octokit;

  constructor(private readonly token: string) {
    this.octokit = new Octokit({ auth: token });
  }

  async listPullRequests(repo: RepoRef): Promise<PrMeta[]> {
    return withRetry(() =>
      withTimeout(
        (async () => {
          // Fetch open + recently merged/closed (most-recently-updated first) so
          // the list shows which PRs are merged vs still open — not just open.
          const res = await this.octokit.rest.pulls.list({
            owner: repo.owner,
            repo: repo.name,
            state: 'all',
            sort: 'updated',
            direction: 'desc',
            per_page: 50,
          });
          return res.data.map((pr) => ({
            number: pr.number,
            title: pr.title,
            author: pr.user?.login ?? 'unknown',
            branch: pr.head.ref,
            base: pr.base.ref,
            head_sha: pr.head.sha,
            additions: 0,
            deletions: 0,
            files_count: 0, // not present on the list payload; populated by getPullRequest
            status: mapStatus(pr.state, Boolean(pr.merged_at)) as PrStatus,
            opened_at: pr.created_at,
            updated_at: pr.updated_at,
          }));
        })(),
        TIMEOUT,
      ),
    );
  }

  async getPullRequest(repo: RepoRef, n: number): Promise<PrDetail> {
    return withRetry(() =>
      withTimeout(
        (async () => {
          const { data: pr } = await this.octokit.rest.pulls.get({
            owner: repo.owner,
            repo: repo.name,
            pull_number: n,
          });
          const { data: files } = await this.octokit.rest.pulls.listFiles({
            owner: repo.owner,
            repo: repo.name,
            pull_number: n,
            per_page: 100,
          });
          const { data: commits } = await this.octokit.rest.pulls.listCommits({
            owner: repo.owner,
            repo: repo.name,
            pull_number: n,
            per_page: 100,
          });
          const linkedIssue = await this.resolveLinkedIssue(repo, pr.body ?? '');
          return {
            number: pr.number,
            title: pr.title,
            author: pr.user?.login ?? 'unknown',
            branch: pr.head.ref,
            base: pr.base.ref,
            head_sha: pr.head.sha,
            additions: pr.additions,
            deletions: pr.deletions,
            files_count: pr.changed_files,
            status: mapStatus(pr.state, Boolean(pr.merged_at)) as PrStatus,
            opened_at: pr.created_at,
            updated_at: pr.updated_at,
            body: pr.body,
            files: files.map((f) => ({
              path: f.filename,
              additions: f.additions,
              deletions: f.deletions,
              patch: f.patch,
            })),
            commits: commits.map((c) => ({
              sha: c.sha,
              message: c.commit.message,
              author: c.commit.author?.name ?? c.author?.login ?? 'unknown',
              committed_at: c.commit.author?.date,
            })),
            linked_issue: linkedIssue,
          };
        })(),
        TIMEOUT,
      ),
    );
  }

  /** linked issue via regex on PR body (#123 / closes #123). */
  private async resolveLinkedIssue(repo: RepoRef, body: string): Promise<IssueMeta | undefined> {
    // The first `#123`, with or without "closes". Nothing before the `#` in the
    // pattern: the description is a stranger's, and `\s*` there is quadratic.
    const m = body.match(/#(\d+)/);
    if (!m?.[1]) return undefined;
    try {
      return await this.getIssue(repo, Number(m[1]));
    } catch {
      return undefined;
    }
  }

  async postReview(
    repo: RepoRef,
    n: number,
    review: GitHubReviewPayload,
  ): Promise<{ id: string }> {
    return withRetry(() =>
      withTimeout(
        (async () => {
          const res = await this.octokit.rest.pulls.createReview({
            owner: repo.owner,
            repo: repo.name,
            pull_number: n,
            body: review.body,
            event: review.event,
            comments: review.comments?.map((c) => ({
              path: c.path,
              line: c.line,
              body: c.body,
            })),
          });
          return { id: String(res.data.id) };
        })(),
        TIMEOUT,
      ),
    );
  }

  /** Shape an Octokit review-comment payload into our DTO. */
  private mapReviewComment(c: {
    id: number;
    path: string;
    line?: number | null;
    original_line?: number | null;
    side?: string | null;
    body: string;
    user: { login: string } | null;
    created_at: string;
    html_url: string;
    in_reply_to_id?: number;
  }): PrReviewComment {
    return {
      id: c.id,
      path: c.path,
      line: c.line ?? null,
      original_line: c.original_line ?? null,
      side: c.side === 'LEFT' ? 'LEFT' : 'RIGHT',
      body: c.body,
      user: c.user?.login ?? 'unknown',
      created_at: c.created_at,
      html_url: c.html_url,
      in_reply_to_id: c.in_reply_to_id ?? null,
      // GitHub drops `line` when the comment can no longer be placed on the diff.
      is_outdated: c.line == null,
    };
  }

  async listReviewComments(repo: RepoRef, n: number): Promise<PrReviewComment[]> {
    return withRetry(() =>
      withTimeout(
        (async () => {
          const res = await this.octokit.rest.pulls.listReviewComments({
            owner: repo.owner,
            repo: repo.name,
            pull_number: n,
            per_page: 100,
          });
          return res.data.map((c) => this.mapReviewComment(c));
        })(),
        TIMEOUT,
      ),
    );
  }

  async createReviewComment(
    repo: RepoRef,
    n: number,
    input: CreateReviewCommentInput,
  ): Promise<PrReviewComment> {
    return withRetry(() =>
      withTimeout(
        (async () => {
          if (input.inReplyTo != null) {
            const res = await this.octokit.rest.pulls.createReplyForReviewComment({
              owner: repo.owner,
              repo: repo.name,
              pull_number: n,
              comment_id: input.inReplyTo,
              body: input.body,
            });
            return this.mapReviewComment(res.data);
          }
          const res = await this.octokit.rest.pulls.createReviewComment({
            owner: repo.owner,
            repo: repo.name,
            pull_number: n,
            commit_id: input.commitId,
            path: input.path,
            line: input.line,
            side: input.side ?? 'RIGHT',
            body: input.body,
          });
          return this.mapReviewComment(res.data);
        })(),
        TIMEOUT,
      ),
    );
  }

  async openPullRequest(repo: RepoRef, payload: OpenPrPayload): Promise<{ url: string }> {
    return withRetry(() =>
      withTimeout(
        (async () => {
          const res = await this.octokit.rest.pulls.create({
            owner: repo.owner,
            repo: repo.name,
            title: payload.title,
            head: payload.head,
            base: payload.base,
            body: payload.body,
          });
          return { url: res.data.html_url };
        })(),
        TIMEOUT,
      ),
    );
  }

  async commitFiles(
    repo: RepoRef,
    payload: CommitFilesPayload,
  ): Promise<{ branch: string }> {
    return withRetry(() =>
      withTimeout(
        (async () => {
          const owner = repo.owner;
          const name = repo.name;
          const g = this.octokit.rest.git;

          // Parent commit: the target branch if it already exists, else the base.
          let parentSha: string;
          let branchExists = false;
          try {
            const ref = await g.getRef({ owner, repo: name, ref: `heads/${payload.branch}` });
            parentSha = ref.data.object.sha;
            branchExists = true;
          } catch {
            const baseRef = await g.getRef({ owner, repo: name, ref: `heads/${payload.base}` });
            parentSha = baseRef.data.object.sha;
          }

          // New tree layered on the parent's tree (so unrelated files are kept).
          const parentCommit = await g.getCommit({ owner, repo: name, commit_sha: parentSha });
          const tree = await g.createTree({
            owner,
            repo: name,
            base_tree: parentCommit.data.tree.sha,
            tree: payload.files.map((f) => ({
              path: f.path,
              mode: '100644',
              type: 'blob',
              content: f.contents,
            })),
          });

          const commit = await g.createCommit({
            owner,
            repo: name,
            message: payload.message,
            tree: tree.data.sha,
            parents: [parentSha],
          });

          if (branchExists) {
            await g.updateRef({
              owner,
              repo: name,
              ref: `heads/${payload.branch}`,
              sha: commit.data.sha,
              force: true,
            });
          } else {
            await g.createRef({
              owner,
              repo: name,
              ref: `refs/heads/${payload.branch}`,
              sha: commit.data.sha,
            });
          }
          return { branch: payload.branch };
        })(),
        TIMEOUT,
      ),
    );
  }

  async findOpenPr(repo: RepoRef, branch: string): Promise<{ url: string } | null> {
    return withRetry(() =>
      withTimeout(
        (async () => {
          const res = await this.octokit.rest.pulls.list({
            owner: repo.owner,
            repo: repo.name,
            state: 'open',
            head: `${repo.owner}:${branch}`,
            per_page: 1,
          });
          const pr = res.data[0];
          return pr ? { url: pr.html_url } : null;
        })(),
        TIMEOUT,
      ),
    );
  }

  async getIssue(repo: RepoRef, n: number): Promise<IssueMeta> {
    const res = await withRetry(() =>
      withTimeout(
        this.octokit.rest.issues.get({ owner: repo.owner, repo: repo.name, issue_number: n }),
        TIMEOUT,
      ),
    );
    return {
      number: res.data.number,
      title: res.data.title,
      body: res.data.body,
      state: res.data.state,
    };
  }

  async readTextFile(repo: RepoRef, path: string, ref: string): Promise<string | null> {
    try {
      const { data } = await withRetry(() =>
        withTimeout(
          this.octokit.rest.repos.getContent({ owner: repo.owner, repo: repo.name, path, ref }),
          TIMEOUT,
        ),
      );

      // A directory comes back as a list; symlinks and submodules have their own type.
      if (Array.isArray(data) || data.type !== 'file') {
        return null;
      }

      // Too big for this endpoint: GitHub sends the file with encoding "none".
      if (data.encoding !== 'base64') {
        return null;
      }

      return Buffer.from(data.content, 'base64').toString('utf8');
    } catch (error) {
      if ((error as { status?: number }).status === 404) {
        return null;
      }

      throw error;
    }
  }

  async findPullsTouchingFiles(
    repo: RepoRef,
    prNumber: number,
    paths: string[],
  ): Promise<PullsTouchingFiles> {
    if (paths.length === 0) {
      return { currentMergedAt: null, pulls: [] };
    }

    const pathVariables = Object.fromEntries(
      paths.map((path, index) => {
        return [`p${index}`, path];
      }),
    );
    const variables = { owner: repo.owner, name: repo.name, number: prNumber, ...pathVariables };
    const query = buildTouchingFilesQuery(paths.length);
    let answer: unknown;

    try {
      answer = await withRetry(
        () => {
          return withTimeout(
            // The one retry is ours, so Octokit's own retries are switched off.
            this.octokit.graphql<unknown>(query, { ...variables, request: { retries: 0 } }),
            HISTORY_TIMEOUT,
          );
        },
        { retries: 1 },
      );
    } catch (error) {
      throw toHistoryError(error, this.token);
    }

    const data = TouchingFilesData.safeParse(answer);

    if (!data.success) {
      throw createHistoryError('GitHub returned an unknown answer', data.error);
    }

    const { repository } = data.data;

    return {
      currentMergedAt: repository.pullRequest?.mergedAt ?? null,
      pulls: collectMergedPulls(repository, paths),
    };
  }

  async currentLogin(): Promise<string> {
    const res = await withRetry(() =>
      withTimeout(this.octokit.rest.users.getAuthenticated(), TIMEOUT),
    );
    return res.data.login;
  }
}
