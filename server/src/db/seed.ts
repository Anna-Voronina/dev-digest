import 'dotenv/config';
import { createDb, type Db } from './client.js';
import * as t from './schema.js';
import { eq, and, inArray } from 'drizzle-orm';
import {
  GENERAL_REVIEWER_PROMPT,
  SECURITY_REVIEWER_PROMPT,
  PERFORMANCE_REVIEWER_PROMPT,
  TEST_QUALITY_REVIEWER_PROMPT,
  API_CONTRACT_REVIEWER_PROMPT,
} from './seed-prompts.js';
import { SEED_AGENT_SKILLS, SEED_SKILLS } from './seed-skills.js';
import { countPatchLines, SEED_DEMO_PRS, type SeedDemoPr } from './seed-demo-prs.js';
import { calculatePrVersionHash } from '../platform/pr-version-hash.js';

/** Default provider/model for the built-in reviewer agents. */
const DEFAULT_PROVIDER = 'openrouter' as const;
const DEFAULT_MODEL = 'deepseek/deepseek-v4-flash';

/**
 * Seed the starter's demo data. Idempotent: re-running upserts the default
 * workspace/user and the demo fixtures.
 *
 * Seeds: default workspace + system user + membership, default settings,
 * demo repo (acme/payments-api), PR #482 with files/commits, an example intent,
 * a sample review with a few findings, PRs #483 and #484 with patches for trying skills, and the
 * five built-in agents (General + Security + Performance + Test Quality + API
 * Contract), all on the default openrouter/deepseek-v4-flash provider+model.
 * The last two come with their skills (./seed-skills.ts).
 *
 * Later milestones populate the other tables (conventions, memory, eval, …) once
 * their features are built — they start empty here.
 */

export const DEFAULT_WORKSPACE_NAME = 'default';
export const SYSTEM_USER_EMAIL = 'you@local';

export async function seed(db: Db): Promise<{ workspaceId: string; userId: string }> {
  // ---- workspace + user (no-auth defaults) ----
  let [ws] = await db
    .select()
    .from(t.workspaces)
    .where(eq(t.workspaces.name, DEFAULT_WORKSPACE_NAME));
  if (!ws) {
    [ws] = await db
      .insert(t.workspaces)
      .values({ name: DEFAULT_WORKSPACE_NAME })
      .returning();
  }
  const workspaceId = ws!.id;

  let [user] = await db.select().from(t.users).where(eq(t.users.email, SYSTEM_USER_EMAIL));
  if (!user) {
    [user] = await db
      .insert(t.users)
      .values({ email: SYSTEM_USER_EMAIL, name: 'You' })
      .returning();
  }
  const userId = user!.id;

  await db
    .insert(t.workspaceMembers)
    .values({ workspaceId, userId, role: 'owner' })
    .onConflictDoNothing();

  // ---- default settings ----
  const defaultSettings: Record<string, unknown> = {
    polling_interval_min: 5,
    theme: 'dark',
    density: 'regular',
    sync_to_folder: true,
  };
  for (const [key, value] of Object.entries(defaultSettings)) {
    await db
      .insert(t.settings)
      .values({ workspaceId, userId, key, value })
      .onConflictDoNothing();
  }

  // ---- demo repo (acme/payments-api) ----
  let [repo] = await db
    .select()
    .from(t.repos)
    .where(and(eq(t.repos.workspaceId, workspaceId), eq(t.repos.fullName, 'acme/payments-api')));
  if (!repo) {
    [repo] = await db
      .insert(t.repos)
      .values({
        workspaceId,
        owner: 'acme',
        name: 'payments-api',
        fullName: 'acme/payments-api',
        defaultBranch: 'main',
        clonePath: null,
        createdBy: userId,
      })
      .returning();
  }
  const repoId = repo!.id;

  // ---- PR #482 (rate limiting) ----
  let [pr] = await db
    .select()
    .from(t.pullRequests)
    .where(and(eq(t.pullRequests.repoId, repoId), eq(t.pullRequests.number, 482)));
  if (!pr) {
    [pr] = await db
      .insert(t.pullRequests)
      .values({
        workspaceId,
        repoId,
        number: 482,
        title: 'Add rate limiting to public API endpoints',
        author: 'marisa.koch',
        branch: 'feat/rate-limit-public',
        base: 'main',
        headSha: 'a1b2c3d4e5f6',
        additions: 247,
        deletions: 38,
        filesCount: 9,
        status: 'needs_review',
        body: 'Add rate limiting to public API endpoints to prevent abuse from unauthenticated clients.',
      })
      .returning();

    // pr_files (subset)
    await db.insert(t.prFiles).values([
      { prId: pr!.id, path: 'src/middleware/ratelimit.ts', additions: 84, deletions: 0 },
      { prId: pr!.id, path: 'src/api/public/webhooks.ts', additions: 31, deletions: 6 },
      { prId: pr!.id, path: 'src/config.ts', additions: 4, deletions: 0 },
      { prId: pr!.id, path: 'src/api/users.ts', additions: 7, deletions: 2 },
    ]);

    // pr_commits
    await db.insert(t.prCommits).values({
      prId: pr!.id,
      sha: 'a1b2c3d4e5f6',
      message: 'Add token-bucket rate limiter',
      author: 'marisa.koch',
    });

    // an example intent, so the PR page shows one before the first run
    await db.insert(t.prIntent).values({
      prId: pr!.id,
      summary: 'Add rate limiting to public API endpoints to prevent abuse from unauthenticated clients.',
      inScope: [
        'Add middleware for rate limiting',
        'Apply to /api/public/* routes',
        'Return 429 with Retry-After header',
      ],
      outOfScope: [
        'Authentication changes',
        'Adding new endpoints',
        'Logging / observability for the limiter',
      ],
      confidence: 'medium',
      sources: [
        { kind: 'title', label: 'title', status: 'used', reason: null },
        { kind: 'description', label: 'description', status: 'used', reason: null },
        { kind: 'files', label: 'files', status: 'used', reason: null },
      ],
      inputHash: calculatePrVersionHash({ title: pr!.title, body: pr!.body, headSha: pr!.headSha }),
      provider: 'seed',
      model: 'seed',
    });

    // a sample review + findings so the PR shows results before the first run
    const [review] = await db
      .insert(t.reviews)
      .values({
        workspaceId,
        prId: pr!.id,
        kind: 'review',
        verdict: 'request_changes',
        summary:
          'Solid middleware approach, but a Stripe secret key is committed in plaintext and the user-list endpoint introduces an N+1 query under the new limiter.',
        score: 61,
        model: 'seed',
      })
      .returning();

    await db.insert(t.findings).values([
      {
        reviewId: review!.id,
        file: 'src/config.ts',
        startLine: 12,
        endLine: 12,
        severity: 'CRITICAL',
        category: 'security',
        title: 'Hardcoded Stripe secret key in commit',
        rationale: 'Line 12 contains a literal `sk_live_` Stripe secret key.',
        suggestion: 'Move to env var and rotate the key immediately.',
        confidence: 0.98,
      },
      {
        reviewId: review!.id,
        file: 'src/api/users.ts',
        startLine: 45,
        endLine: 52,
        severity: 'WARNING',
        category: 'perf',
        title: 'N+1 query in user list endpoint',
        rationale: 'Loop issues one query per user → N+1.',
        suggestion: 'Use a single IN query and group in memory.',
        confidence: 0.86,
      },
    ]);
  }

  // ---- demo PRs with patches (one for API Contract, one for Test Quality) ----
  for (const demoPr of SEED_DEMO_PRS) {
    await seedDemoPr(db, workspaceId, repoId, demoPr);
  }

  // ---- built-in agents ----
  // Prompt bodies live in ./seed-prompts.ts (mirrored in docs/agent-prompts/*.md).
  const seedAgents: Array<typeof t.agents.$inferInsert> = [
    {
      workspaceId,
      name: 'General Reviewer',
      description: 'Reviews a PR diff for bugs, correctness, and clarity.',
      provider: DEFAULT_PROVIDER,
      model: DEFAULT_MODEL,
      systemPrompt: GENERAL_REVIEWER_PROMPT,
      enabled: true,
      version: 1,
      createdBy: userId,
    },
    {
      workspaceId,
      name: 'Security Reviewer',
      description: 'Flags secrets, injection, SSRF and the lethal trifecta before merge.',
      provider: DEFAULT_PROVIDER,
      model: DEFAULT_MODEL,
      systemPrompt: SECURITY_REVIEWER_PROMPT,
      enabled: true,
      version: 1,
      createdBy: userId,
    },
    {
      workspaceId,
      name: 'Performance Reviewer',
      description: 'Catches N+1 queries, missing indexes, and hot-path allocations.',
      provider: DEFAULT_PROVIDER,
      model: DEFAULT_MODEL,
      systemPrompt: PERFORMANCE_REVIEWER_PROMPT,
      enabled: true,
      version: 1,
      createdBy: userId,
    },
    {
      workspaceId,
      name: 'Test Quality Reviewer',
      description: 'Reviews the tests in a PR for gaps that would let a regression through.',
      provider: DEFAULT_PROVIDER,
      model: DEFAULT_MODEL,
      systemPrompt: TEST_QUALITY_REVIEWER_PROMPT,
      enabled: true,
      version: 1,
      createdBy: userId,
    },
    {
      workspaceId,
      name: 'API Contract Reviewer',
      description: 'Flags breaking API changes, response schema drift, missing version bumps and silent removals.',
      provider: DEFAULT_PROVIDER,
      model: DEFAULT_MODEL,
      systemPrompt: API_CONTRACT_REVIEWER_PROMPT,
      enabled: true,
      version: 1,
      createdBy: userId,
    },
  ];
  for (const a of seedAgents) {
    const [existing] = await db
      .select()
      .from(t.agents)
      .where(and(eq(t.agents.workspaceId, workspaceId), eq(t.agents.name, a.name)));
    if (existing) continue;

    // One transaction: a half-seeded agent would count as existing next time and never get its skills.
    await db.transaction(async (transaction) => {
      const [agent] = await transaction.insert(t.agents).values(a).returning();
      await seedAgentSkills(transaction, workspaceId, agent!.id, SEED_AGENT_SKILLS[a.name] ?? []);
    });
  }

  return { workspaceId, userId };
}

type SeedTransaction = Parameters<Parameters<Db['transaction']>[0]>[0];

/**
 * Links a newly created agent to its skills, creating the missing ones. Runs only
 * for a new agent: `dev.sh` seeds on every start, so anything else would bring
 * back skills and links the user removed.
 */
async function seedAgentSkills(
  transaction: SeedTransaction,
  workspaceId: string,
  agentId: string,
  skillNames: string[],
): Promise<void> {
  if (skillNames.length === 0) return;

  const existingSkills = await transaction
    .select({ id: t.skills.id, name: t.skills.name })
    .from(t.skills)
    .where(and(eq(t.skills.workspaceId, workspaceId), inArray(t.skills.name, skillNames)));

  for (const [order, skillName] of skillNames.entries()) {
    let skillId = existingSkills.find((skill) => skill.name === skillName)?.id;

    if (!skillId) {
      const seedSkill = SEED_SKILLS.find((skill) => skill.name === skillName);

      if (!seedSkill) throw new Error(`Seed skill "${skillName}" is not defined`);

      const [created] = await transaction
        .insert(t.skills)
        .values({ ...seedSkill, workspaceId, source: 'manual', enabled: true, injectionStatus: 'clean' })
        .returning({ id: t.skills.id });
      skillId = created!.id;
    }

    await transaction.insert(t.agentSkills).values({ agentId, skillId, order });
  }
}

async function seedDemoPr(db: Db, workspaceId: string, repoId: string, demoPr: SeedDemoPr): Promise<void> {
  const [existing] = await db
    .select({ id: t.pullRequests.id })
    .from(t.pullRequests)
    .where(and(eq(t.pullRequests.repoId, repoId), eq(t.pullRequests.number, demoPr.number)));

  if (existing) return;

  const files = demoPr.files.map((file) => {
    return { ...file, ...countPatchLines(file.patch) };
  });

  await db.transaction(async (transaction) => {
    const [pr] = await transaction
      .insert(t.pullRequests)
      .values({
        workspaceId,
        repoId,
        number: demoPr.number,
        title: demoPr.title,
        author: demoPr.author,
        branch: demoPr.branch,
        base: 'main',
        headSha: demoPr.headSha,
        additions: files.reduce((total, file) => total + file.additions, 0),
        deletions: files.reduce((total, file) => total + file.deletions, 0),
        filesCount: files.length,
        status: 'needs_review',
        body: demoPr.body,
      })
      .returning();

    await transaction.insert(t.prFiles).values(
      files.map((file) => {
        return { ...file, prId: pr!.id };
      }),
    );
    await transaction.insert(t.prCommits).values({
      prId: pr!.id,
      sha: demoPr.headSha,
      message: demoPr.commitMessage,
      author: demoPr.author,
    });
  });
}

// CLI entrypoint
if (import.meta.url === `file://${process.argv[1]}`) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL is required');
    process.exit(1);
  }
  const handle = createDb(url);
  seed(handle.db)
    .then(async (r) => {
      console.log('✓ seeded', r);
      await handle.close();
      process.exit(0);
    })
    .catch(async (err) => {
      console.error('✗ seed failed:', err);
      await handle.close();
      process.exit(1);
    });
}
