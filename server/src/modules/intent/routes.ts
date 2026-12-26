import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { createIntentLogger, getIntentService } from './wiring.js';

/**
 * Intent module.
 *   GET  /pulls/:id/intent  → PrIntentState; never calls GitHub or a model
 *   POST /pulls/:id/intent  → refresh the PR, generate the intent; same shape
 */
export default async function intentRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const service = getIntentService(app.container);

  app.get('/pulls/:id/intent', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(app.container, req);

    return service.getState(workspaceId, req.params.id);
  });

  app.post(
    '/pulls/:id/intent',
    {
      schema: { params: IdParams },
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);

      return service.regenerate(workspaceId, req.params.id, createIntentLogger(req.log));
    },
  );
}
