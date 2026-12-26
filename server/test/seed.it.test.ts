import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, asc, eq } from 'drizzle-orm';
import { dockerAvailable, startPg, type PgFixture } from './helpers/pg.js';
import { seed } from '../src/db/seed.js';
import { SEED_AGENT_SKILLS, SEED_SKILLS } from '../src/db/seed-skills.js';
import { SEED_DEMO_PRS } from '../src/db/seed-demo-prs.js';
import * as t from '../src/db/schema.js';
import { calculatePrVersionHash } from '../src/platform/pr-version-hash.js';

const hasDocker = await dockerAvailable();
const describeWithDocker = hasDocker ? describe : describe.skip;

if (!hasDocker) {
  // eslint-disable-next-line no-console
  console.warn('[seed] Docker not available — skipping integration tests.');
}

describeWithDocker('seed: built-in agents, skills and demo PRs', () => {
  let pg: PgFixture;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
  });

  afterAll(async () => {
    await pg?.stop();
  });

  const listAgentSkills = async (agentName: string) => {
    return pg.handle.db
      .select({
        name: t.skills.name,
        skillId: t.skills.id,
        agentId: t.agents.id,
        isLinkEnabled: t.agentSkills.enabled,
        isSkillEnabled: t.skills.enabled,
        injectionStatus: t.skills.injectionStatus,
      })
      .from(t.agentSkills)
      .innerJoin(t.agents, eq(t.agents.id, t.agentSkills.agentId))
      .innerJoin(t.skills, eq(t.skills.id, t.agentSkills.skillId))
      .where(eq(t.agents.name, agentName))
      .orderBy(asc(t.agentSkills.order));
  };

  it.each(Object.entries(SEED_AGENT_SKILLS))('links %s to its skills in order, switched on', async (agentName, skillNames) => {
    const agentSkills = await listAgentSkills(agentName);

    expect(agentSkills.map((agentSkill) => agentSkill.name)).toEqual(skillNames);

    for (const agentSkill of agentSkills) {
      expect(agentSkill).toMatchObject({ isLinkEnabled: true, isSkillEnabled: true, injectionStatus: 'clean' });
    }
  });

  it('creates the demo PRs with their patches', async () => {
    for (const demoPr of SEED_DEMO_PRS) {
      const files = await pg.handle.db
        .select({ path: t.prFiles.path, patch: t.prFiles.patch })
        .from(t.prFiles)
        .innerJoin(t.pullRequests, eq(t.pullRequests.id, t.prFiles.prId))
        .where(eq(t.pullRequests.number, demoPr.number));

      expect(files).toHaveLength(demoPr.files.length);
      expect(files).toEqual(expect.arrayContaining(demoPr.files));
    }
  });

  it('gives PR #482 a current example intent and does not bring back a deleted one', async () => {
    const [pr] = await pg.handle.db.select().from(t.pullRequests).where(eq(t.pullRequests.number, 482));
    const [intent] = await pg.handle.db.select().from(t.prIntent).where(eq(t.prIntent.prId, pr!.id));

    expect(intent).toMatchObject({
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
      provider: 'seed',
      model: 'seed',
      inputHash: calculatePrVersionHash({ title: pr!.title, body: pr!.body, headSha: pr!.headSha }),
    });

    await pg.handle.db.delete(t.prIntent).where(eq(t.prIntent.prId, pr!.id));
    await seed(pg.handle.db);

    expect(await pg.handle.db.select().from(t.prIntent)).toEqual([]);
  });

  it('adds nothing twice and keeps what the user changed', async () => {
    const [removedSkill, switchedOffSkill] = await listAgentSkills('API Contract Reviewer');
    await pg.handle.db.delete(t.skills).where(eq(t.skills.id, removedSkill!.skillId));
    await pg.handle.db
      .update(t.agentSkills)
      .set({ enabled: false })
      .where(
        and(
          eq(t.agentSkills.agentId, switchedOffSkill!.agentId),
          eq(t.agentSkills.skillId, switchedOffSkill!.skillId),
        ),
      );

    await seed(pg.handle.db);

    const agentSkills = await listAgentSkills('API Contract Reviewer');
    expect(agentSkills.map((agentSkill) => agentSkill.name)).toEqual(
      SEED_AGENT_SKILLS['API Contract Reviewer']!.slice(1),
    );
    expect(agentSkills[0]).toMatchObject({ name: switchedOffSkill!.name, isLinkEnabled: false });
    expect(await pg.handle.db.select().from(t.skills)).toHaveLength(SEED_SKILLS.length - 1);
    expect(await pg.handle.db.select().from(t.agents)).toHaveLength(5);
    expect(await pg.handle.db.select().from(t.pullRequests)).toHaveLength(SEED_DEMO_PRS.length + 1);
  });

  it('reuses a skill that already has the same name when an agent is created again', async () => {
    const before = await listAgentSkills('Test Quality Reviewer');
    await pg.handle.db.delete(t.agents).where(eq(t.agents.name, 'Test Quality Reviewer'));

    await seed(pg.handle.db);

    const after = await listAgentSkills('Test Quality Reviewer');
    expect(after.map((agentSkill) => agentSkill.skillId)).toEqual(before.map((agentSkill) => agentSkill.skillId));
  });
});
