import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { LLMProvider } from '@devdigest/shared';

const MAX_LABELS = 3;

const LabelAnswer = z.object({ labels: z.array(z.string()) });

export interface LabelSuggestion {
  id: string;
  labels: string[];
  suggestedAt: string;
}

export async function suggestLabels(
  llm: LLMProvider,
  pullRequest: { title: string; diff: string },
): Promise<LabelSuggestion> {
  const answer = await llm.completeStructured({
    model: 'gpt-4.1',
    schema: LabelAnswer,
    schemaName: 'LabelAnswer',
    messages: [
      { role: 'system', content: 'Suggest labels for this pull request.' },
      { role: 'user', content: `${pullRequest.title}\n\n${pullRequest.diff}` },
    ],
  });
  const normalized = answer.data.labels.map((label) => label.trim().toLowerCase());
  const labels = [...new Set(normalized)].filter((label) => label !== '').slice(0, MAX_LABELS);

  return { id: randomUUID(), labels, suggestedAt: new Date().toISOString() };
}
