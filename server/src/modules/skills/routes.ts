import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { CreateSkillInput, SkillImportRequest, UpdateSkillInput } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { IMPORT_ROUTE_BODY_LIMIT } from './constants.js';
import { createSkillsService } from './wiring.js';

const VersionParams = IdParams.extend({
  version: z.coerce.number().int().positive(),
});

/**
 * Skills module.
 *   GET    /skills                 → SkillSummary[] (with agent_count), by name
 *   GET    /skills/:id             → Skill
 *   POST   /skills                 → create (201)
 *   PUT    /skills/:id             → update; a body change bumps the version
 *   DELETE /skills/:id             → delete; agent links cascade
 *   GET    /skills/:id/versions    → SkillVersionSummary[], newest first, current included
 *   GET    /skills/:id/versions/:version → SkillVersion (the body)
 *   POST   /skills/:id/versions/:version/restore → save that body as a new version
 *   POST   /skills/import/preview  → read a .md/.zip upload; saves nothing
 */
export default async function skillsRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const service = createSkillsService(app.container);

  app.get('/skills', async (req) => {
    const { workspaceId } = await getContext(app.container, req);

    return service.listSkills(workspaceId);
  });

  app.get('/skills/:id', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(app.container, req);

    return service.getSkill(workspaceId, req.params.id);
  });

  app.post('/skills', { schema: { body: CreateSkillInput } }, async (req, reply) => {
    const { workspaceId } = await getContext(app.container, req);
    const skill = await service.createSkill(workspaceId, req.body);

    reply.status(201);

    return skill;
  });

  app.put(
    '/skills/:id',
    { schema: { params: IdParams, body: UpdateSkillInput } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);

      return service.updateSkill(workspaceId, req.params.id, req.body);
    },
  );

  app.delete('/skills/:id', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(app.container, req);
    await service.deleteSkill(workspaceId, req.params.id);

    return { ok: true };
  });

  app.get('/skills/:id/versions', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(app.container, req);

    return service.listVersions(workspaceId, req.params.id);
  });

  app.get('/skills/:id/versions/:version', { schema: { params: VersionParams } }, async (req) => {
    const { workspaceId } = await getContext(app.container, req);

    return service.getVersion(workspaceId, req.params.id, req.params.version);
  });

  app.post(
    '/skills/:id/versions/:version/restore',
    { schema: { params: VersionParams } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);

      return service.restoreVersion(workspaceId, req.params.id, req.params.version);
    },
  );

  app.post(
    '/skills/import/preview',
    {
      schema: { body: SkillImportRequest },
      bodyLimit: IMPORT_ROUTE_BODY_LIMIT,
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
    },
    async (req) => {
      // Resolves the workspace like every route, although the preview saves nothing.
      await getContext(app.container, req);

      return service.previewImport(req.body);
    },
  );
}
