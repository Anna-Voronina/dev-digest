import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { UpdateConventionInput } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { createConventionsService } from './wiring.js';

/**
 * Conventions module.
 *   GET  /repos/:id/conventions          → ConventionsOverview (candidates and last scan)
 *   POST /repos/:id/conventions/extract  → scan the repo with one model call; same shape
 *   PUT  /conventions/:id                → accept, reject or reword one candidate
 */
export default async function conventionsRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const service = createConventionsService(app.container);

  app.get('/repos/:id/conventions', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(app.container, req);

    return service.listConventions(workspaceId, req.params.id);
  });

  app.post(
    '/repos/:id/conventions/extract',
    {
      schema: { params: IdParams },
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);

      return service.extractConventions(workspaceId, req.params.id, req.log);
    },
  );

  app.put(
    '/conventions/:id',
    { schema: { params: IdParams, body: UpdateConventionInput } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);

      return service.updateConvention(workspaceId, req.params.id, req.body);
    },
  );
}
