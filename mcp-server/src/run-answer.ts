/** Turns a run into the answer the model reads. Pure: it sends no request and logs nothing. */
import { SEVERITIES, type RunFinding, type RunResult, type SeverityType } from './api-schemas.js';
import { DETAILED_FINDINGS_MAX, FINDING_TEXT_MAX, FINDINGS_MAX } from './constants.js';
import { cutText, formatLines, ToolError } from './tool-result.js';

export interface RunAnswerOptions {
  minSeverity?: SeverityType | undefined;
  includeDetails?: boolean;
  /** How many findings to skip, after the filter and the sort. */
  offset?: number | undefined;
  /** Our own sentences only, never text from the API. */
  notes?: string[];
}

export function buildRunningAnswer(runId: string, agentName: string | null, notes: string[]) {
  return {
    run_id: runId,
    status: 'running',
    agent: agentName,
    ...buildNoteField(notes),
  };
}

/** For a run that isn't running. Any end but a saved review is a `ToolError`. */
export function buildRunAnswer(
  run: RunResult,
  { minSeverity, includeDetails = false, offset = 0, notes = [] }: RunAnswerOptions,
) {
  if (run.status === 'failed') {
    throw new ToolError(
      `Review run ${run.run_id} failed. The reason is in DevDigest, in the PR's Agent runs tab.`,
    );
  }

  if (run.status === 'cancelled') {
    throw new ToolError(`Review run ${run.run_id} was cancelled, so there is no result. Ask the user before starting another review.`);
  }

  if (run.status !== 'done') {
    throw new ToolError(`Review run ${run.run_id} has no result. Check the PR's Agent runs tab in DevDigest.`);
  }

  const { review } = run;

  if (!review) {
    throw new ToolError(`The review of run ${run.run_id} was deleted in DevDigest, so there is no result. Ask the user before starting another review.`);
  }

  const keptFindings = filterKeptFindings(review.findings);
  const wantedFindings = selectFindings(keptFindings, minSeverity);
  const limit = includeDetails ? DETAILED_FINDINGS_MAX : FINDINGS_MAX;
  const shownFindings = wantedFindings.slice(offset, offset + limit);
  const pageNotes = buildPageNotes({
    offset,
    shownCount: shownFindings.length,
    totalCount: wantedFindings.length,
    isFiltered: minSeverity !== undefined,
  });

  return {
    run_id: run.run_id,
    status: run.status,
    agent: run.agent_name,
    verdict: review.verdict,
    score: review.score,
    counts: countBySeverity(keptFindings),
    findings: shownFindings.map((finding) => {
      return formatFinding(finding, includeDetails);
    }),
    ...(includeDetails ? { summary: cutOptionalText(review.summary) } : {}),
    ...buildNoteField([...notes, ...pageNotes]),
  };
}

interface FindingsPage {
  offset: number;
  shownCount: number;
  totalCount: number;
  isFiltered: boolean;
}

/** Nothing to say when every finding is shown. Both tools use this, so it names `get_findings`. */
function buildPageNotes({ offset, shownCount, totalCount, isFiltered }: FindingsPage): string[] {
  if (offset === 0 && shownCount === totalCount) {
    return [];
  }

  // `totalCount` counts only what the filter keeps, while the answer's `counts` cover every finding.
  const totalLabel = isFiltered ? 'Total with this min_severity' : 'Total';

  if (shownCount === 0) {
    return [`No findings at offset ${offset}. ${totalLabel}: ${totalCount}.`];
  }

  const nextOffset = offset + shownCount;
  const shownRange = `Showing findings ${offset + 1}-${nextOffset}`;
  const range = isFiltered ? `${shownRange}. ${totalLabel}: ${totalCount}.` : `${shownRange} of ${totalCount}.`;

  if (nextOffset >= totalCount) {
    return [range];
  }

  const sameFilter = isFiltered ? ' and the same min_severity' : '';

  return [range, `For the next ones, call get_findings with this run id, offset ${nextOffset}${sameFilter}.`];
}

export function formatFinding(finding: RunFinding, includeDetails: boolean) {
  return {
    severity: finding.severity,
    category: finding.category,
    file: finding.file,
    lines: formatLines(finding.start_line, finding.end_line),
    title: cutText(finding.title, FINDING_TEXT_MAX),
    ...(includeDetails
      ? {
          explanation: cutText(finding.rationale, FINDING_TEXT_MAX),
          suggestion: cutOptionalText(finding.suggestion),
        }
      : {}),
  };
}

/** A lower rank is more severe. */
function getSeverityRank(severity: SeverityType): number {
  return SEVERITIES.indexOf(severity);
}

/** Leaves out what is less severe than `minSeverity`, and puts the most severe first. */
export function selectFindings(findings: RunFinding[], minSeverity: SeverityType | undefined): RunFinding[] {
  return findings
    .filter((finding) => !minSeverity || getSeverityRank(finding.severity) <= getSeverityRank(minSeverity))
    .sort(compareFindings);
}

/** By severity, then file, then line. */
function compareFindings(first: RunFinding, second: RunFinding): number {
  return (
    getSeverityRank(first.severity) - getSeverityRank(second.severity) ||
    first.file.localeCompare(second.file) ||
    first.start_line - second.start_line
  );
}

/** Leaves out what the user dismissed in DevDigest. */
export function filterKeptFindings<TFinding extends Pick<RunFinding, 'dismissed_at'>>(findings: TFinding[]): TFinding[] {
  return findings.filter((finding) => {
    return finding.dismissed_at === null;
  });
}

export function countBySeverity(findings: Pick<RunFinding, 'severity'>[]) {
  const countOf = (severity: SeverityType): number => {
    return findings.filter((finding) => {
      return finding.severity === severity;
    }).length;
  };

  return { critical: countOf('CRITICAL'), warning: countOf('WARNING'), suggestion: countOf('SUGGESTION') };
}

function cutOptionalText(text: string | null): string | null {
  return text === null ? null : cutText(text, FINDING_TEXT_MAX);
}

export function buildNoteField(notes: string[]): { note?: string } {
  return notes.length > 0 ? { note: notes.join(' ') } : {};
}
