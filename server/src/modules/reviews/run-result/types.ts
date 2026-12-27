/** A run as far as it can be told while it is still going. */
export interface RunState {
  run_id: string;
  /** null when the agent was deleted. */
  agent_name: string | null;
  /** running | done | failed | cancelled */
  status: string | null;
}

export interface RunFinding {
  severity: string;
  category: string;
  title: string;
  file: string;
  start_line: number;
  end_line: number;
  rationale: string;
  suggestion: string | null;
  /** ISO date. */
  dismissed_at: string | null;
}

/** The saved review of a run, with all its findings, dismissed ones included. */
export interface RunReview {
  verdict: string | null;
  summary: string | null;
  score: number | null;
  findings: RunFinding[];
}

export interface RunResult extends RunState {
  /** null unless the run is done, and when the review was deleted. */
  review: RunReview | null;
}
