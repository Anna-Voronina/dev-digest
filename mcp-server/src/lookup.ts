/** Turns what the model knows (names, numbers, ids) into what the API has, before anything is started. */
import type { ApiClient } from './api-client.js';
import type { Agent, Pull, Repo } from './api-schemas.js';
import { PR_NUMBERS_MAX, REPO_NAMES_MAX } from './constants.js';
import { ToolError } from './tool-result.js';

/**
 * By id, or else by name without case. Names aren't unique, and this decides which paid review
 * starts, so a name has to reach exactly one agent.
 */
export async function findAgent(api: ApiClient, idOrName: string, signal?: AbortSignal): Promise<Agent> {
  const agents = await api.listAgents(signal);
  const agentById = agents.find((candidate) => {
    return candidate.id === idOrName;
  });

  if (agentById) {
    return agentById;
  }

  const wantedName = idOrName.toLowerCase();
  const [agent, ...namesakes] = agents.filter((candidate) => {
    return candidate.name.toLowerCase() === wantedName;
  });

  if (!agent) {
    throw new ToolError('DevDigest has no agent with that id or name. Call list_agents to get them.');
  }

  if (namesakes.length > 0) {
    throw new ToolError('Several agents have that name. Call list_agents and use the id of the one you mean.');
  }

  return agent;
}

export async function findRepo(api: ApiClient, repoName: string, signal?: AbortSignal): Promise<Repo> {
  const repos = await api.listRepos(signal);
  const wantedName = repoName.toLowerCase();
  const repo = repos.find((candidate) => {
    return candidate.full_name.toLowerCase() === wantedName;
  });

  if (!repo) {
    throw new ToolError(`DevDigest has no repository with that name. ${describeImportedRepos(repos)}`);
  }

  return repo;
}

/** The API syncs the list from GitHub first, so call this after the cheaper lookups. */
export async function findPull(
  api: ApiClient,
  repo: Repo,
  prNumber: number,
  signal?: AbortSignal,
): Promise<Pull & { id: string }> {
  const pulls = await api.listPulls(repo.id, signal);
  const pull = pulls.find((candidate) => {
    return candidate.number === prNumber;
  });

  if (!pull?.id) {
    throw new ToolError(
      `DevDigest has no pull request #${prNumber} in this repository. Check the number and the GitHub token in DevDigest. DevDigest imports only the 50 most recently updated PRs.${describeKnownPulls(pulls)}`,
    );
  }

  return { ...pull, id: pull.id };
}

/** The highest numbers first. Empty when the repo has no pull requests. */
function describeKnownPulls(pulls: Pull[]): string {
  const numbers = pulls
    .filter((pull) => {
      return Boolean(pull.id);
    })
    .map((pull) => {
      return pull.number;
    })
    .sort((first, second) => {
      return second - first;
    })
    .slice(0, PR_NUMBERS_MAX)
    .map((prNumber) => {
      return `#${prNumber}`;
    });

  return numbers.length > 0 ? ` PRs it has include ${numbers.join(', ')}.` : '';
}

function describeImportedRepos(repos: Repo[]): string {
  if (repos.length === 0) {
    return 'No repositories are imported yet: add it in DevDigest.';
  }

  const names = repos.slice(0, REPO_NAMES_MAX).map((repo) => {
    return repo.full_name;
  });
  const hiddenCount = repos.length - names.length;
  const rest = hiddenCount > 0 ? ` and ${hiddenCount} more` : '';

  return `Imported repositories: ${names.join(', ')}${rest}. To use another one, add it in DevDigest.`;
}
