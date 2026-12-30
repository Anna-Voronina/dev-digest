import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  ChangeAttachmentsInput,
  ProjectAttachments,
  ProjectDocuments,
  ProjectDocumentText,
  SetAttachmentsInput,
} from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { createProjectContextService } from './wiring.js';

const DocumentTextQuery = z.object({ path: z.string().min(1) });
const AgentParams = IdParams.extend({ agentId: z.string().uuid() });
const SkillParams = IdParams.extend({ skillId: z.string().uuid() });

/**
 * Project Context module. `:id` is a repository.
 *   GET  /repos/:id/documents                       → ProjectDocuments, from the local copy
 *   GET  /repos/:id/documents/text?path=            → ProjectDocumentText
 *   GET  /repos/:id/attachments                     → ProjectAttachments
 *   PUT  /repos/:id/agents/:agentId/attachments     → replaces the agent's list
 *   PUT  /repos/:id/skills/:skillId/attachments     → replaces the skill's list
 *   POST /repos/:id/attachments/changes             → one document, several agents and skills
 */
export default async function projectContextRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const service = createProjectContextService(app.container);

  app.get(
    '/repos/:id/documents',
    { schema: { params: IdParams, response: { 200: ProjectDocuments } } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);

      return service.listDocuments(workspaceId, req.params.id, req.log);
    },
  );

  app.get(
    '/repos/:id/documents/text',
    {
      schema: {
        params: IdParams,
        querystring: DocumentTextQuery,
        response: { 200: ProjectDocumentText },
      },
    },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);

      return service.getDocumentText(workspaceId, req.params.id, req.query.path);
    },
  );

  app.get(
    '/repos/:id/attachments',
    { schema: { params: IdParams, response: { 200: ProjectAttachments } } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);

      return service.getAttachments(workspaceId, req.params.id);
    },
  );

  app.put(
    '/repos/:id/agents/:agentId/attachments',
    {
      schema: {
        params: AgentParams,
        body: SetAttachmentsInput,
        response: { 200: ProjectAttachments },
      },
    },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      const owner = { kind: 'agent', id: req.params.agentId } as const;

      return service.setAttachments(workspaceId, req.params.id, owner, req.body.paths, req.log);
    },
  );

  app.put(
    '/repos/:id/skills/:skillId/attachments',
    {
      schema: {
        params: SkillParams,
        body: SetAttachmentsInput,
        response: { 200: ProjectAttachments },
      },
    },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      const owner = { kind: 'skill', id: req.params.skillId } as const;

      return service.setAttachments(workspaceId, req.params.id, owner, req.body.paths, req.log);
    },
  );

  app.post(
    '/repos/:id/attachments/changes',
    {
      schema: {
        params: IdParams,
        body: ChangeAttachmentsInput,
        response: { 200: ProjectAttachments },
      },
    },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);

      return service.changeAttachments(workspaceId, req.params.id, req.body, req.log);
    },
  );
}
