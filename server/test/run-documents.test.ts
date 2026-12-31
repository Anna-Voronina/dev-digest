import { describe, it, expect, vi } from 'vitest';
import type { LocalDocumentReader, LocalDocumentText } from '@devdigest/shared';
import { RunDocumentsService } from '../src/modules/project-context/run-documents.js';
import type { AgentRunAttachments } from '../src/modules/project-context/types.js';

function createDocument(path: string, overrides: Partial<LocalDocumentText> = {}): LocalDocumentText {
  const text = `text of ${path}`;

  return { path, sizeBytes: text.length, characters: text.length, isBlank: false, text, ...overrides };
}

function setup(attachments: AgentRunAttachments, documents: LocalDocumentText[]) {
  const store = {
    listAgentAttachments: vi.fn(async () => attachments),
    listEnabledAgentIds: vi.fn(async () => ['agent']),
  };
  const documentReader = {
    listDocuments: vi.fn<LocalDocumentReader['listDocuments']>(async () => documents),
    readDocument: vi.fn<LocalDocumentReader['readDocument']>(async (_root, path) => {
      return documents.find((document) => document.path === path) ?? null;
    }),
  };
  const service = new RunDocumentsService({ store, documentReader });

  return { service, store, documentReader };
}

describe('RunDocumentsService', () => {
  const attachments: AgentRunAttachments = {
    paths: ['docs/own.md', 'docs/shared.md'],
    skills: [
      { name: 'first', paths: ['docs/skill.md', 'docs/shared.md'] },
      { name: 'second', paths: ['docs/shared.md', 'docs/skill.md', 'docs/last.md'] },
    ],
  };
  const documents = ['docs/own.md', 'docs/shared.md', 'docs/skill.md', 'docs/last.md'].map((path) => {
    return createDocument(path);
  });

  it('takes the own documents first, then those of each skill, each once at its first place, read once', async () => {
    const { service, store, documentReader } = setup(attachments, documents);

    const result = await service.loadRunDocuments('ws', 'agent', { id: 'repo', clonePath: '/clone' });

    expect(store.listAgentAttachments).toHaveBeenCalledWith('ws', 'repo', 'agent');
    expect(
      result.sent.map(({ path, fromAgent, skillNames }) => {
        return { path, fromAgent, skillNames };
      }),
    ).toEqual([
      { path: 'docs/own.md', fromAgent: true, skillNames: [] },
      { path: 'docs/shared.md', fromAgent: true, skillNames: ['first', 'second'] },
      { path: 'docs/skill.md', fromAgent: false, skillNames: ['first', 'second'] },
      { path: 'docs/last.md', fromAgent: false, skillNames: ['second'] },
    ]);
    expect(result.sent[0]).toMatchObject({ text: 'text of docs/own.md', tokens: 5 });
    expect(result.skipped).toEqual([]);
    expect(documentReader.readDocument).toHaveBeenCalledTimes(4);
  });

  it('skips unusable documents with their reason and sends the rest', async () => {
    const { service } = setup(
      { paths: ['docs/gone.md', 'docs/big.md', 'docs/blank.md', 'docs/ok.md'], skills: [] },
      [
        createDocument('docs/big.md', { sizeBytes: 102_401, characters: null, text: null }),
        createDocument('docs/blank.md', { isBlank: true, text: ' \n' }),
        createDocument('docs/ok.md'),
      ],
    );

    const result = await service.loadRunDocuments('ws', 'agent', { id: 'repo', clonePath: '/clone' });

    expect(result.sent.map((document) => document.path)).toEqual(['docs/ok.md']);
    expect(result.skipped).toEqual([
      { path: 'docs/gone.md', reason: 'missing' },
      { path: 'docs/big.md', reason: 'too_large' },
      { path: 'docs/blank.md', reason: 'empty' },
    ]);
  });

  it('without a local copy, takes every document as missing', async () => {
    const { service, documentReader } = setup(attachments, documents);

    const result = await service.loadRunDocuments('ws', 'agent', { id: 'repo', clonePath: null });

    expect(result.sent).toEqual([]);
    expect(result.skipped.map((document) => document.reason)).toEqual(['missing', 'missing', 'missing', 'missing']);
    expect(documentReader.readDocument).not.toHaveBeenCalled();
  });
});

describe('RunDocumentsService.loadEnabledAgentsDocuments (AC-32)', () => {
  const repo = { id: 'repo', clonePath: '/clone' };

  function setupAgents(agents: Record<string, AgentRunAttachments>) {
    const documents = ['docs/a.md', 'docs/b.md', 'docs/shared.md'].map((path) => {
      return createDocument(path);
    });
    const { service, store, documentReader } = setup({ paths: [], skills: [] }, documents);
    store.listEnabledAgentIds.mockResolvedValue(Object.keys(agents));
    store.listAgentAttachments.mockImplementation(async (...args: unknown[]) => {
      return agents[args[2] as string]!;
    });

    return { service, store, documentReader };
  }

  it('reads each document of the enabled agents and their skills once, agent by agent', async () => {
    const { service, documentReader } = setupAgents({
      first: { paths: ['docs/a.md', 'docs/shared.md'], skills: [] },
      second: { paths: [], skills: [{ name: 'skill', paths: ['docs/shared.md', 'docs/b.md', 'docs/gone.md'] }] },
    });

    const result = await service.loadEnabledAgentsDocuments('ws', repo);

    expect(result.sent.map((document) => document.path)).toEqual(['docs/a.md', 'docs/shared.md', 'docs/b.md']);
    expect(result.skipped).toEqual([{ path: 'docs/gone.md', reason: 'missing' }]);
    expect(documentReader.readDocument).toHaveBeenCalledTimes(4);
  });

  it('gives nothing without an enabled agent', async () => {
    const { service, store, documentReader } = setupAgents({});

    const result = await service.loadEnabledAgentsDocuments('ws', repo);

    expect(result).toEqual({ sent: [], skipped: [] });
    expect(store.listEnabledAgentIds).toHaveBeenCalledWith('ws');
    expect(documentReader.readDocument).not.toHaveBeenCalled();
  });
});
