import type { Container } from '../../platform/container.js';
import { BriefRepository } from './repository.js';
import { BriefService } from './service.js';

/** One service holds the running calls, so create it once, for both routes. */
export function createBriefService(container: Container): BriefService {
  return new BriefService({
    store: new BriefRepository(container.db),
    prRefreshes: container.pullRepo,
    featureModels: container.featureModels,
    intents: container.prIntent,
    blast: container.blast,
    documents: container.runDocuments,
    getGitHub: () => {
      return container.github();
    },
    getLlm: (provider) => {
      return container.llm(provider);
    },
  });
}
