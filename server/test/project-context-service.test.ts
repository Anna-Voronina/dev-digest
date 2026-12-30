import { describe, it, expect, vi } from 'vitest';
import type { LocalDocument, LocalDocumentReader } from '@devdigest/shared';
import { ProjectContextService } from '../src/modules/project-context/service.js';
import type { AttachmentStore } from '../src/modules/project-context/ports.js';
import type { WorkspaceAttachments } from '../src/modules/project-context/types.js';
import { BadRequestError, ExternalServiceError, NotFoundError } from '../src/platform/errors.js';

const AGENT_ID = '11111111-1111-4111-8111-111111111111';
const SKILL_ID = '22222222-2222-4222-8222-222222222222';
const UNKNOWN_ID = '99999999-9999-4999-8999-999999999999';
const NO_TARGETS = { agent_ids: [], skill_ids: [] };
const LONG_PATH = `docs/${'x'.repeat(2_044)}.md`;

function createDocument(path: string, overrides: Partial<LocalDocument> = {}): LocalDocument {
  return { path, sizeBytes: 40, characters: 40, isBlank: false, ...overrides };
}

const DOCUMENTS = [
  createDocument('docs/a.md'),
  createDocument('docs/b.md'),
  createDocument('docs/big.md', { sizeBytes: 102_401, characters: null }),
  createDocument('docs/blank.md', { sizeBytes: 1, characters: 1, isBlank: true }),
  createDocument(LONG_PATH),
];

interface SetupOptions {
  clonePath?: string | null;
  documents?: LocalDocument[] | null | Error;
  saved?: Partial<{ agent: string[]; skill: string[] }>;
}

/** The service with a fake store, reader and git. The store has one agent and one skill. */
function createService({ clonePath = '/clone', documents = DOCUMENTS, saved = {} }: SetupOptions = {}) {
  const attachments: WorkspaceAttachments = {
    agents: [{ id: AGENT_ID, name: 'Agent', paths: saved.agent ?? [], activeSkillIds: [] }],
    skills: [{ id: SKILL_ID, name: 'skill', paths: saved.skill ?? [] }],
  };
  const store = {
    findRepo: vi.fn<AttachmentStore['findRepo']>(async (workspaceId, repoId) => {
      return workspaceId === 'ws' && repoId === 'repo'
        ? { id: 'repo', owner: 'acme', name: 'api', clonePath }
        : undefined;
    }),
    listAttachments: vi.fn<AttachmentStore['listAttachments']>(async () => attachments),
    replaceAttachments: vi.fn<AttachmentStore['replaceAttachments']>(async () => true),
    changeAttachments: vi.fn<AttachmentStore['changeAttachments']>(async () => true),
  };
  const documentReader = {
    listDocuments: vi.fn<LocalDocumentReader['listDocuments']>(async () => {
      if (documents instanceof Error) {
        throw documents;
      }

      return documents;
    }),
    readDocument: vi.fn<LocalDocumentReader['readDocument']>(async (_root, path) => {
      const found = Array.isArray(documents) ? documents.find((document) => document.path === path) : undefined;

      return found ? { ...found, text: found.characters === null ? null : 'text' } : null;
    }),
  };
  const headReader = { currentHead: vi.fn(async () => 'abc1234') };
  const logger = { warn: vi.fn() };
  const service = new ProjectContextService({ store, documentReader, headReader, searchPattern: 'docs/**/*.md' });

  return { service, store, documentReader, headReader, logger };
}

describe('ProjectContextService — another workspace', () => {
  it('answers "not found" to every method for an unknown repository', async () => {
    const { service, store, documentReader, logger } = createService();
    const owner = { kind: 'agent', id: AGENT_ID } as const;
    const change = { path: 'docs/a.md', attach: NO_TARGETS, detach: NO_TARGETS };

    for (const call of [
      () => service.listDocuments('other', 'repo', logger),
      () => service.getDocumentText('other', 'repo', 'docs/a.md'),
      () => service.getAttachments('other', 'repo'),
      () => service.setAttachments('other', 'repo', owner, [], logger),
      () => service.changeAttachments('other', 'repo', change, logger),
    ]) {
      await expect(call()).rejects.toThrow(NotFoundError);
    }

    expect(documentReader.listDocuments).not.toHaveBeenCalled();
    expect(documentReader.readDocument).not.toHaveBeenCalled();
    expect(store.listAttachments).not.toHaveBeenCalled();
  });

  it.each(['agent', 'skill'] as const)('answers "not found" for an unknown %s and saves nothing', async (kind) => {
    const { service, store, logger } = createService();
    const targets = kind === 'agent' ? { agent_ids: [UNKNOWN_ID], skill_ids: [] } : { agent_ids: [], skill_ids: [UNKNOWN_ID] };

    await expect(service.setAttachments('ws', 'repo', { kind, id: UNKNOWN_ID }, [], logger)).rejects.toThrow(
      NotFoundError,
    );
    await expect(
      service.changeAttachments('ws', 'repo', { path: 'docs/a.md', attach: targets, detach: NO_TARGETS }, logger),
    ).rejects.toThrow(NotFoundError);
    expect(store.replaceAttachments).not.toHaveBeenCalled();
    expect(store.changeAttachments).not.toHaveBeenCalled();
  });
});

describe('ProjectContextService — saving a list', () => {
  const owner = { kind: 'agent', id: AGENT_ID } as const;

  it.each<[string, string[], string]>([
    ['is not in the repository', ['docs/a.md', 'docs/gone.md'], 'docs/gone.md'],
    ['is too large', ['docs/big.md'], 'docs/big.md'],
    ['is empty', ['docs/blank.md'], 'docs/blank.md'],
    ['has a path over 2,048 bytes', [LONG_PATH], LONG_PATH],
    ['is named twice', ['docs/a.md', 'docs/a.md'], 'docs/a.md'],
  ])('refuses with 400 a new path that %s, names it and saves nothing', async (_name, paths, named) => {
    const { service, store, logger } = createService();

    const failure = await service.setAttachments('ws', 'repo', owner, paths, logger).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(BadRequestError);
    expect((failure as BadRequestError).statusCode).toBe(400);
    expect((failure as BadRequestError).message).toContain(named);
    expect(store.replaceAttachments).not.toHaveBeenCalled();
  });

  it('says that a path is too long, and still lists that document', async () => {
    const { service, logger } = createService();

    await expect(service.setAttachments('ws', 'repo', owner, [LONG_PATH], logger)).rejects.toThrow(
      'its path is too long',
    );
    const list = await service.listDocuments('ws', 'repo', logger);
    expect(list.documents.map((document) => document.path)).toContain(LONG_PATH);
  });

  it('keeps saved paths that are missing or unusable now, in the order given', async () => {
    const saved = ['docs/gone.md', 'docs/big.md', 'docs/blank.md'];
    const { service, store, logger } = createService({ saved: { agent: saved } });
    const paths = ['docs/a.md', ...saved];

    await service.setAttachments('ws', 'repo', owner, paths, logger);

    expect(store.replaceAttachments).toHaveBeenCalledWith('ws', 'repo', owner, paths);
  });

  it('takes a path that was detached elsewhere as newly attached', async () => {
    // Saved for the skill only, so for the agent it is new.
    const { service, store, logger } = createService({ saved: { skill: ['docs/gone.md'] } });

    await expect(service.setAttachments('ws', 'repo', owner, ['docs/gone.md'], logger)).rejects.toThrow(
      BadRequestError,
    );
    expect(store.replaceAttachments).not.toHaveBeenCalled();
  });
});

describe('ProjectContextService — the dialog', () => {
  it.each<[string, { agent_ids: string[]; skill_ids: string[] }, { agent_ids: string[]; skill_ids: string[] }]>([
    ['twice in one list', { agent_ids: [AGENT_ID, AGENT_ID], skill_ids: [] }, NO_TARGETS],
    ['in both lists', { agent_ids: [AGENT_ID], skill_ids: [] }, { agent_ids: [AGENT_ID], skill_ids: [] }],
    ['in two cases', { agent_ids: [], skill_ids: [SKILL_ID, SKILL_ID.toUpperCase()] }, NO_TARGETS],
  ])('refuses with 400 an id named %s', async (_name, attach, detach) => {
    const { service, store, logger } = createService();

    await expect(
      service.changeAttachments('ws', 'repo', { path: 'docs/a.md', attach, detach }, logger),
    ).rejects.toThrow(BadRequestError);
    expect(store.changeAttachments).not.toHaveBeenCalled();
  });

  it('checks the document only when a target does not have it yet', async () => {
    const targets = { agent_ids: [AGENT_ID], skill_ids: [SKILL_ID] };
    const held = createService({ saved: { agent: ['docs/gone.md'], skill: ['docs/gone.md'] } });
    const halfHeld = createService({ saved: { agent: ['docs/gone.md'] } });
    const change = { path: 'docs/gone.md', attach: targets, detach: NO_TARGETS };

    await held.service.changeAttachments('ws', 'repo', change, held.logger);
    await expect(halfHeld.service.changeAttachments('ws', 'repo', change, halfHeld.logger)).rejects.toThrow(
      'docs/gone.md',
    );

    expect(held.store.changeAttachments).toHaveBeenCalledTimes(1);
    expect(halfHeld.store.changeAttachments).not.toHaveBeenCalled();
  });

  it('detaches a document that is too large without checking it', async () => {
    const { service, store, logger } = createService({ saved: { agent: ['docs/big.md'] } });

    await service.changeAttachments(
      'ws',
      'repo',
      { path: 'docs/big.md', attach: NO_TARGETS, detach: { agent_ids: [AGENT_ID], skill_ids: [] } },
      logger,
    );

    expect(store.changeAttachments).toHaveBeenCalledTimes(1);
  });
});

describe('ProjectContextService — the local copy', () => {
  it.each<[string, SetupOptions]>([
    ['has no clone path', { clonePath: null }],
    ['has a clone folder that is gone', { documents: null }],
  ])('says "not cloned" when the repository %s', async (_name, options) => {
    const { service, logger } = createService(options);

    await expect(service.listDocuments('ws', 'repo', logger)).resolves.toMatchObject({
      is_cloned: false,
      commit: null,
      documents: [],
      search_pattern: 'docs/**/*.md',
    });
  });

  it('still lists the documents when the commit cannot be read, and logs it once', async () => {
    const { service, headReader, logger } = createService();
    headReader.currentHead.mockRejectedValue(new Error('no HEAD'));

    const list = await service.listDocuments('ws', 'repo', logger);

    expect(list.commit).toBeNull();
    expect(list.is_cloned).toBe(true);
    expect(list.documents).toHaveLength(DOCUMENTS.length);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('gives no text for a file that is too large', async () => {
    const { service } = createService();

    await expect(service.getDocumentText('ws', 'repo', 'docs/big.md')).resolves.toEqual({
      path: 'docs/big.md',
      text: null,
    });
    await expect(service.getDocumentText('ws', 'repo', 'docs/gone.md')).rejects.toThrow(NotFoundError);
  });

  it.each(['list', 'save', 'dialog'] as const)(
    'logs a failed symlink check once with the error, and passes it on (%s)',
    async (action) => {
      const failure = new ExternalServiceError('Our own text.');
      const { service, store, logger } = createService({ documents: failure });
      const run = {
        list: () => service.listDocuments('ws', 'repo', logger),
        save: () => service.setAttachments('ws', 'repo', { kind: 'agent', id: AGENT_ID }, ['docs/a.md'], logger),
        dialog: () => {
          const attach = { agent_ids: [AGENT_ID], skill_ids: [] };

          return service.changeAttachments('ws', 'repo', { path: 'docs/a.md', attach, detach: NO_TARGETS }, logger);
        },
      }[action];

      await expect(run()).rejects.toBe(failure);
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn.mock.calls[0]![0]).toMatchObject({ err: failure });
      expect(store.replaceAttachments).not.toHaveBeenCalled();
      expect(store.changeAttachments).not.toHaveBeenCalled();
    },
  );
});
