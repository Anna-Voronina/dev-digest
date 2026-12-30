import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { ProjectAttachments, ProjectDocuments } from '@devdigest/shared';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildTestApp } from './helpers/app.js';
import { MockGitClient, MockLLMProvider } from '../src/adapters/mocks.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';

const hasDocker = await dockerAvailable();
const describeIfDocker = hasDocker ? describe : describe.skip;
const UNKNOWN_ID = '99999999-9999-4999-8999-999999999999';

describeIfDocker('Project Context routes (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;
  let app: FastifyInstance;
  let cloneFolder: string;
  let repoId: string;
  let repoSequence = 0;
  const models = {
    openai: new MockLLMProvider('openai'),
    anthropic: new MockLLMProvider('anthropic'),
    openrouter: new MockLLMProvider('openai'),
  };

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [workspace] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = workspace!.id;
  });

  afterAll(async () => {
    await pg?.stop();
  });

  beforeEach(async () => {
    cloneFolder = await mkdtemp(join(tmpdir(), 'devdigest-context-'));
    await writeDocument('docs/a.md', 'Twelve chars');
    await writeDocument('docs/b.md', 'bbbb');
    await writeDocument('specs/c.md', 'cccc');
    await writeDocument('docs/big.md', 'x'.repeat(102_401));
    await writeDocument('docs/blank.md', '\n');
    app = await buildTestApp({ db: pg.handle.db, overrides: { git: new MockGitClient(), llm: models } });
    repoId = await insertRepo(workspaceId, cloneFolder);
  });

  afterEach(async () => {
    await app.close();
    await rm(cloneFolder, { recursive: true, force: true });
  });

  async function writeDocument(path: string, text: string) {
    await mkdir(dirname(join(cloneFolder, path)), { recursive: true });
    await writeFile(join(cloneFolder, path), text);
  }

  async function insertRepo(ownerWorkspaceId: string, clonePath: string | null) {
    const name = `context-${repoSequence++}`;
    const [repo] = await pg.handle.db
      .insert(t.repos)
      .values({ workspaceId: ownerWorkspaceId, owner: 'acme', name, fullName: `acme/${name}`, clonePath })
      .returning();

    return repo!.id;
  }

  async function insertAgent(ownerWorkspaceId: string = workspaceId) {
    const [agent] = await pg.handle.db
      .insert(t.agents)
      .values({
        workspaceId: ownerWorkspaceId,
        name: `Agent ${repoSequence++}`,
        provider: 'openai',
        model: 'gpt-4.1',
        systemPrompt: 'review',
      })
      .returning();

    return agent!.id;
  }

  async function insertSkill(ownerWorkspaceId: string = workspaceId) {
    const [skill] = await pg.handle.db
      .insert(t.skills)
      .values({
        workspaceId: ownerWorkspaceId,
        name: `skill-${repoSequence++}`,
        description: 'd',
        type: 'rubric',
        source: 'manual',
        body: 'body',
        enabled: true,
        injectionStatus: 'clean',
      })
      .returning();

    return skill!.id;
  }

  function saveList(kind: 'agents' | 'skills', ownerId: string, paths: string[], repo: string = repoId) {
    return app.inject({ method: 'PUT', url: `/repos/${repo}/${kind}/${ownerId}/attachments`, payload: { paths } });
  }

  function changeDocument(path: string, attach: object, detach: object = {}, repo: string = repoId) {
    const empty = { agent_ids: [], skill_ids: [] };

    return app.inject({
      method: 'POST',
      url: `/repos/${repo}/attachments/changes`,
      payload: { path, attach: { ...empty, ...attach }, detach: { ...empty, ...detach } },
    });
  }

  async function readPaths(kind: 'agents' | 'skills', ownerId: string, repo: string = repoId) {
    const response = await app.inject({ method: 'GET', url: `/repos/${repo}/attachments` });
    const list = response.json<ProjectAttachments>()[kind].find((candidate) => candidate.id === ownerId);

    return list?.documents.map((document) => document.path);
  }

  it('lists the documents with type, tokens, problem, commit and agent count, without calling a model', async () => {
    const agentId = await insertAgent();
    const skillId = await insertSkill();
    await pg.handle.db.insert(t.agentSkills).values({ agentId, skillId, order: 0, enabled: true });
    await saveList('agents', agentId, ['docs/a.md']);
    await saveList('skills', skillId, ['docs/a.md', 'docs/b.md']);
    // Another repository with the same paths doesn't count here.
    await saveList('agents', await insertAgent(), ['docs/a.md'], await insertRepo(workspaceId, cloneFolder));

    const response = await app.inject({ method: 'GET', url: `/repos/${repoId}/documents` });
    const text = await app.inject({ method: 'GET', url: `/repos/${repoId}/documents/text?path=docs/a.md` });

    const list = response.json<ProjectDocuments>();
    expect(list.is_cloned).toBe(true);
    expect(list.commit).toBe(await new MockGitClient().currentHead({ owner: 'acme', name: 'x' }));
    expect(list.documents).toEqual([
      { path: 'docs/a.md', type: 'docs', size_bytes: 12, tokens: 3, problem: null, agent_count: 1 },
      { path: 'docs/b.md', type: 'docs', size_bytes: 4, tokens: 1, problem: null, agent_count: 1 },
      { path: 'docs/big.md', type: 'docs', size_bytes: 102_401, tokens: 25_601, problem: 'too_large', agent_count: 0 },
      { path: 'docs/blank.md', type: 'docs', size_bytes: 1, tokens: 1, problem: 'empty', agent_count: 0 },
      { path: 'specs/c.md', type: 'specs', size_bytes: 4, tokens: 1, problem: null, agent_count: 0 },
    ]);
    expect(text.json()).toEqual({ path: 'docs/a.md', text: 'Twelve chars' });
    expect(Object.values(models).flatMap((model) => model.calls)).toEqual([]);
  });

  it('keeps one list per repository in the saved order, and the dialog adds a document last', async () => {
    const otherRepoId = await insertRepo(workspaceId, cloneFolder);
    const agentId = await insertAgent();
    const skillId = await insertSkill();
    await saveList('agents', agentId, ['specs/c.md', 'docs/a.md']);
    await saveList('agents', agentId, ['docs/b.md'], otherRepoId);

    // Ids in upper case work on all three saving routes.
    const skillSave = await saveList('skills', skillId.toUpperCase(), ['docs/a.md']);
    const attached = await changeDocument('docs/b.md', {
      agent_ids: [agentId.toUpperCase()],
      skill_ids: [skillId.toUpperCase()],
    });

    expect(skillSave.statusCode).toBe(200);
    expect(attached.statusCode).toBe(200);
    expect(await readPaths('agents', agentId)).toEqual(['specs/c.md', 'docs/a.md', 'docs/b.md']);
    expect(await readPaths('skills', skillId)).toEqual(['docs/a.md', 'docs/b.md']);

    await changeDocument('docs/a.md', {}, { agent_ids: [agentId] });

    expect(await readPaths('agents', agentId)).toEqual(['specs/c.md', 'docs/b.md']);
    expect(await readPaths('skills', skillId)).toEqual(['docs/a.md', 'docs/b.md']);
    expect(await readPaths('agents', agentId, otherRepoId)).toEqual(['docs/b.md']);

    const emptied = await saveList('agents', agentId.toUpperCase(), []);

    expect(emptied.statusCode).toBe(200);
    expect(await readPaths('agents', agentId)).toEqual([]);
  });

  it('changes nothing when a save is refused', async () => {
    const agentId = await insertAgent();
    const skillId = await insertSkill();
    await saveList('agents', agentId, ['docs/a.md']);

    const refusedList = await saveList('agents', agentId, ['docs/b.md', 'docs/big.md']);
    const unknownAgent = await changeDocument(
      'docs/b.md',
      { agent_ids: [agentId, UNKNOWN_ID], skill_ids: [skillId] },
    );
    const refusedDocument = await changeDocument('docs/blank.md', { agent_ids: [agentId], skill_ids: [skillId] });

    expect(refusedList.statusCode).toBe(400);
    expect(refusedList.body).toContain('docs/big.md');
    expect(unknownAgent.statusCode).toBe(404);
    expect(refusedDocument.statusCode).toBe(400);
    expect(refusedDocument.body).toContain('docs/blank.md');
    expect(await readPaths('agents', agentId)).toEqual(['docs/a.md']);
    expect(await readPaths('skills', skillId)).toEqual([]);
  });

  it('lets two saves of the same list at once both succeed, leaving one of the two lists', async () => {
    const agentId = await insertAgent();
    const first = ['docs/a.md', 'docs/b.md'];
    const second = ['docs/b.md', 'specs/c.md', 'docs/a.md'];

    const responses = await Promise.all([saveList('agents', agentId, first), saveList('agents', agentId, second)]);

    expect(responses.map((response) => response.statusCode)).toEqual([200, 200]);
    expect([first, second]).toContainEqual(await readPaths('agents', agentId));
  });

  it('creates no agent or skill version', async () => {
    const agent = (
      await app.inject({
        method: 'POST',
        url: '/agents',
        payload: { name: 'Versioned', provider: 'openai', model: 'gpt-4.1', system_prompt: 'x' },
      })
    ).json<{ id: string; version: number }>();
    const skillId = await insertSkill();
    const readVersions = async () => {
      const [savedAgent] = await pg.handle.db.select().from(t.agents).where(eq(t.agents.id, agent.id));
      const [savedSkill] = await pg.handle.db.select().from(t.skills).where(eq(t.skills.id, skillId));
      const agentVersions = await pg.handle.db
        .select()
        .from(t.agentVersions)
        .where(eq(t.agentVersions.agentId, agent.id));
      const skillVersions = await pg.handle.db
        .select()
        .from(t.skillVersions)
        .where(eq(t.skillVersions.skillId, skillId));

      return [savedAgent!.version, savedSkill!.version, agentVersions.length, skillVersions.length];
    };
    const before = await readVersions();

    await saveList('agents', agent.id, ['docs/a.md']);
    await saveList('skills', skillId, ['docs/a.md']);
    await changeDocument('docs/b.md', { agent_ids: [agent.id], skill_ids: [skillId] });

    expect(await readPaths('agents', agent.id)).toEqual(['docs/a.md', 'docs/b.md']);
    expect(await readVersions()).toEqual(before);
  });

  it('removes the attachments with their agent, skill or repository', async () => {
    const agentId = await insertAgent();
    const keptAgentId = await insertAgent();
    const skillId = await insertSkill();
    await changeDocument('docs/a.md', { agent_ids: [agentId, keptAgentId], skill_ids: [skillId] });
    const readRows = async () => {
      const agentRows = await pg.handle.db.select().from(t.agentDocuments).where(eq(t.agentDocuments.repoId, repoId));
      const skillRows = await pg.handle.db.select().from(t.skillDocuments).where(eq(t.skillDocuments.repoId, repoId));

      return [...agentRows.map((row) => row.agentId), ...skillRows.map((row) => row.skillId)].sort();
    };
    expect(await readRows()).toEqual([agentId, keptAgentId, skillId].sort());

    await app.inject({ method: 'DELETE', url: `/agents/${agentId}` });
    await app.inject({ method: 'DELETE', url: `/skills/${skillId}` });

    expect(await readRows()).toEqual([keptAgentId]);

    const removed = await app.inject({ method: 'DELETE', url: `/repos/${repoId}` });

    expect(removed.statusCode).toBeLessThan(300);
    expect(await readRows()).toEqual([]);
  });

  it('answers 404 for a repository, agent or skill of another workspace, and 422 for a bad id', async () => {
    const [otherWorkspace] = await pg.handle.db
      .insert(t.workspaces)
      .values({ name: `other-${repoSequence++}` })
      .returning();
    const otherRepoId = await insertRepo(otherWorkspace!.id, cloneFolder);
    const otherAgentId = await insertAgent(otherWorkspace!.id);
    const otherSkillId = await insertSkill(otherWorkspace!.id);
    const agentId = await insertAgent();

    const responses = await Promise.all([
      app.inject({ method: 'GET', url: `/repos/${otherRepoId}/documents` }),
      app.inject({ method: 'GET', url: `/repos/${otherRepoId}/documents/text?path=docs/a.md` }),
      app.inject({ method: 'GET', url: `/repos/${otherRepoId}/attachments` }),
      saveList('agents', agentId, [], otherRepoId),
      saveList('skills', otherSkillId, [], otherRepoId),
      changeDocument('docs/a.md', { agent_ids: [agentId] }, {}, otherRepoId),
      saveList('agents', otherAgentId, ['docs/a.md']),
      saveList('skills', otherSkillId, ['docs/a.md']),
      changeDocument('docs/a.md', { agent_ids: [otherAgentId] }),
      changeDocument('docs/a.md', { skill_ids: [otherSkillId] }),
    ]);

    expect(responses.map((response) => response.statusCode)).toEqual(responses.map(() => 404));
    expect(responses.map((response) => response.body).join('')).not.toContain('Twelve chars');
    const rows = await pg.handle.db
      .select()
      .from(t.agentDocuments)
      .where(eq(t.agentDocuments.agentId, otherAgentId));
    expect(rows).toEqual([]);
    const own = await app.inject({ method: 'GET', url: `/repos/${repoId}/attachments` });
    expect(own.body).not.toContain(otherAgentId);
    expect(own.body).not.toContain(otherSkillId);

    const badId = await app.inject({ method: 'GET', url: '/repos/not-a-uuid/documents' });
    expect(badId.statusCode).toBe(422);
  });

  it('says a repository without a local copy is not cloned', async () => {
    const uncloned = await insertRepo(workspaceId, null);

    const response = await app.inject({ method: 'GET', url: `/repos/${uncloned}/documents` });

    expect(response.json()).toMatchObject({ is_cloned: false, commit: null, documents: [] });
  });

  it("answers 502 without git's message when git cannot read the local copy", async () => {
    // A `.git` folder that looks complete, but that git doesn't take as a repository.
    await mkdir(join(cloneFolder, '.git', 'objects'), { recursive: true });
    await mkdir(join(cloneFolder, '.git', 'refs'));
    await writeFile(join(cloneFolder, '.git', 'HEAD'), 'broken');

    const response = await app.inject({ method: 'GET', url: `/repos/${repoId}/documents` });

    expect(response.statusCode).toBe(502);
    expect(response.json().error.message).toBe(
      "Git couldn't read the local copy of this repository, so its documents can't be listed. The API log says why.",
    );
    expect(response.json().error.details).toBeUndefined();
    expect(response.body).not.toMatch(/symlinks|\.git folder|fatal/);
  });
});
