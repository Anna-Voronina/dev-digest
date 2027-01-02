import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { createBriefService } from './wiring.js';

/**
 * Brief module.
 *   GET  /pulls/:id/brief  → PrBriefState; never calls GitHub or a model
 *   POST /pulls/:id/brief  → refresh the PR, generate the brief; same shape
 */
export default async function briefRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const service = createBriefService(app.container);

  app.get('/pulls/:id/brief', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(app.container, req);

    return service.getState(workspaceId, req.params.id);
  });

  app.post(
    '/pulls/:id/brief',
    {
      schema: { params: IdParams },
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);

      return service.generate(workspaceId, req.params.id, req.log);
    },
  );
}
