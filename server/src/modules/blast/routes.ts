import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { BlastRadiusResponse, PrHistoryResponse } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { createBlastService } from './wiring.js';

/**
 * Blast module.
 *   GET /pulls/:id/blast    → BlastRadiusResponse, read from the saved index only
 *   GET /pulls/:id/history  → PrHistoryResponse, one GitHub request
 */
export default async function blastRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const service = createBlastService(app.container);

  app.get(
    '/pulls/:id/blast',
    { schema: { params: IdParams, response: { 200: BlastRadiusResponse } } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);

      return service.getBlastRadius(workspaceId, req.params.id, req.log);
    },
  );

  app.get(
    '/pulls/:id/history',
    {
      schema: { params: IdParams, response: { 200: PrHistoryResponse } },
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);

      return service.getPriorPulls(workspaceId, req.params.id, req.log);
    },
  );
}
