/**
 * repo-intel HTTP module.
 *
 *   GET  /repos/:id/index-state  → RepoIndexState (degraded on missing data) and the
 *                                  latest re-sync; 404 for an unknown repository.
 *   POST /repos/:id/resync       → 202 with the ID of the re-sync, which runs as a
 *                                  RESYNC_JOB_KIND job; 404 as above.
 *
 * Job-handler registration lives here: this plugin runs once at app boot and
 * calls `RepoIntelService.registerIndexJobHandlers()` so the INDEX jobs that
 * `repos/service.ts` enqueues after a clone have a handler to run against. Mirrors the `RepoService.registerCloneJobHandler()` shape.
 */
import type { FastifyInstance } from 'fastify';
import type { RepoIndexState, ResyncAccepted } from '@devdigest/shared';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { RepoIntelService } from './service.js';

export default async function repoIntelRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const { container } = app;
  // Register the job handlers exactly once at module load. Both routes use this
  // service too, because it keeps the re-syncs. The lazy `container.repoIntel`
  // getter constructs its own service for read calls; both share the database
  // and the running index builds.
  const service = new RepoIntelService(container, app.log);
  service.registerIndexJobHandlers();

  app.get(
    '/repos/:id/index-state',
    { schema: { params: IdParams } },
    async (req): Promise<RepoIndexState> => {
      const { workspaceId } = await getContext(container, req);
      return service.readIndexState(workspaceId, req.params.id);
    },
  );

  app.post(
    '/repos/:id/resync',
    { schema: { params: IdParams } },
    async (req, reply): Promise<ResyncAccepted> => {
      const { workspaceId } = await getContext(container, req);
      const jobId = await service.startResync(workspaceId, req.params.id);
      // 202 also when it couldn't be started: an answer without an ID says so.
      reply.code(202);
      return jobId
        ? { status: 'accepted', jobId }
        : { status: 'accepted', degraded: true, reason: 'no_handler' };
    },
  );
}
