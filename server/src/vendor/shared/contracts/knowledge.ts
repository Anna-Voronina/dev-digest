import { z } from 'zod';

/**
 * Conformance, Onboarding, Eval, Memory, Conventions, Skills,
 * Agents and their DTOs.
 */

// ---- Conformance ----
export const ConformanceStatus = z.enum(['implemented', 'missing', 'out_of_scope']);
export type ConformanceStatus = z.infer<typeof ConformanceStatus>;

export const ConformanceItem = z.object({
  requirement: z.string(),
  status: ConformanceStatus,
  evidence_file: z.string().nullish(),
  notes: z.string().nullish(),
});
export type ConformanceItem = z.infer<typeof ConformanceItem>;

export const Conformance = z.object({
  spec_id: z.string(),
  spec_title: z.string(),
  items: z.array(ConformanceItem),
  completeness_pct: z.number().min(0).max(100),
});
export type Conformance = z.infer<typeof Conformance>;

// ---- Onboarding ----
export const OnboardingLink = z.object({
  label: z.string(),
  path: z.string(),
});
export type OnboardingLink = z.infer<typeof OnboardingLink>;

export const OnboardingSection = z.object({
  kind: z.string(),
  title: z.string(),
  body: z.string(), // markdown
  diagram: z.string().nullish(), // mermaid
  links: z.array(OnboardingLink),
});
export type OnboardingSection = z.infer<typeof OnboardingSection>;

export const Onboarding = z.object({
  sections: z.array(OnboardingSection),
});
export type Onboarding = z.infer<typeof Onboarding>;

// ---- Eval ----
export const EvalPerTrace = z.object({
  name: z.string(),
  pass: z.boolean(),
  expected: z.unknown(),
  actual: z.unknown(),
});
export type EvalPerTrace = z.infer<typeof EvalPerTrace>;

export const EvalRun = z.object({
  recall: z.number().min(0).max(1),
  precision: z.number().min(0).max(1),
  citation_accuracy: z.number().min(0).max(1),
  traces_passed: z.number().int(),
  traces_total: z.number().int(),
  duration_ms: z.number().int(),
  cost_usd: z.number().nullable(),
  per_trace: z.array(EvalPerTrace),
});
export type EvalRun = z.infer<typeof EvalRun>;

export const EvalOwnerKind = z.enum(['skill', 'agent']);
export type EvalOwnerKind = z.infer<typeof EvalOwnerKind>;

export const EvalCase = z.object({
  id: z.string(),
  owner_kind: EvalOwnerKind,
  owner_id: z.string(),
  name: z.string(),
  input_diff: z.string(),
  input_files: z.unknown(),
  input_meta: z.unknown(),
  expected_output: z.unknown(),
  notes: z.string().nullish(),
});
export type EvalCase = z.infer<typeof EvalCase>;

// ---- Memory ----
export const MemoryScope = z.enum(['repo', 'global', 'team']);
export type MemoryScope = z.infer<typeof MemoryScope>;

export const MemoryKind = z.enum([
  'decision',
  'convention',
  'preference',
  'fact',
  'learning',
]);
export type MemoryKind = z.infer<typeof MemoryKind>;

export const MemorySource = z.object({
  pr: z.number().int().nullish(),
  context: z.string(),
});
export type MemorySource = z.infer<typeof MemorySource>;

export const MemoryItem = z.object({
  content: z.string(),
  scope: MemoryScope,
  kind: MemoryKind,
  confidence: z.number().min(0).max(1),
  sources: z.array(MemorySource),
});
export type MemoryItem = z.infer<typeof MemoryItem>;

// ---- Skills ----
export const SkillType = z.enum(['rubric', 'convention', 'security', 'custom']);
export type SkillType = z.infer<typeof SkillType>;

export const SkillSource = z.enum(['manual', 'imported_url', 'imported_file', 'extracted', 'community']);
export type SkillSource = z.infer<typeof SkillSource>;

/** Result of the injection check. Only a `clean` skill can be enabled. */
export const InjectionStatus = z.enum(['unchecked', 'clean', 'flagged']);
export type InjectionStatus = z.infer<typeof InjectionStatus>;

/** One reason a skill was flagged. */
export const InjectionFinding = z.object({
  reason: z.string(),
  /** The passage it is about, found in the skill's text; null when there is no exact quote. */
  quote: z.string().nullable(),
});
export type InjectionFinding = z.infer<typeof InjectionFinding>;

/** What the injection check said about a skill's name, description and body. */
export const InjectionCheck = z.object({
  status: InjectionStatus,
  /** Empty unless the status is `flagged`. */
  findings: z.array(InjectionFinding),
});
export type InjectionCheck = z.infer<typeof InjectionCheck>;

export const Skill = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  type: SkillType,
  source: SkillSource,
  body: z.string(),
  enabled: z.boolean(),
  version: z.number().int(),
  evidence_files: z.array(z.string()).nullish(),
  injection_check: InjectionCheck,
});
export type Skill = z.infer<typeof Skill>;

// Limits shared by the create/update/import forms and the server routes.
export const SKILL_NAME_MAX = 100;
export const SKILL_DESCRIPTION_MAX = 500;
export const SKILL_BODY_MAX = 50_000;
export const SKILL_VERSION_NOTE_MAX = 200;

/** A skill in the list, with the number of agents it is linked to (counted, not stored). */
export const SkillSummary = Skill.extend({
  agent_count: z.number().int(),
});
export type SkillSummary = z.infer<typeof SkillSummary>;

/** POST /skills — a skill created by hand or confirmed after an import. */
export const CreateSkillInput = z.object({
  name: z.string().trim().min(1).max(SKILL_NAME_MAX),
  description: z.string().trim().min(1).max(SKILL_DESCRIPTION_MAX),
  type: SkillType,
  body: z.string().min(1).max(SKILL_BODY_MAX),
  source: z.enum(['manual', 'imported_url', 'imported_file', 'extracted']).optional(),
  enabled: z.boolean().optional(),
  /** Repo files the skill was extracted from. Set on create only. */
  evidence_files: z.array(z.string().min(1).max(500)).max(100).optional(),
});
export type CreateSkillInput = z.infer<typeof CreateSkillInput>;

/** PUT /skills/:id — any subset of the editable fields, with the same rules as create. */
export const UpdateSkillInput = CreateSkillInput.omit({ source: true, evidence_files: true })
  .partial()
  .extend({
    /** What changed in the body. Ignored when the body stays the same. */
    version_note: z.string().trim().max(SKILL_VERSION_NOTE_MAX).optional(),
  });
export type UpdateSkillInput = z.infer<typeof UpdateSkillInput>;

/** GET /skills/:id/versions — one version of a skill's body, the current one included. */
export const SkillVersionSummary = z.object({
  version: z.number().int(),
  /** What the author said changed; null when they left it empty. */
  note: z.string().nullable(),
  /** Lines changed since the version before it; null for the first one, or when too much changed to count. */
  line_changes: z
    .object({ additions: z.number().int(), deletions: z.number().int() })
    .nullable(),
  /** When this version was saved. */
  created_at: z.string(),
  is_current: z.boolean(),
  /** The body equals the current one, so restoring it would change nothing. */
  matches_current: z.boolean(),
});
export type SkillVersionSummary = z.infer<typeof SkillVersionSummary>;

/** GET /skills/:id/versions/:version — the body of one version. */
export const SkillVersion = z.object({
  version: z.number().int(),
  body: z.string(),
});
export type SkillVersion = z.infer<typeof SkillVersion>;

/** POST /skills/import/preview — a .md or .zip file, base64-encoded. Nothing is saved. */
export const SkillImportRequest = z.object({
  filename: z.string().min(1).max(255),
  content_base64: z.string().min(1),
});
export type SkillImportRequest = z.infer<typeof SkillImportRequest>;

/** POST /skills/import/url-preview — a link to a Markdown file. Nothing is saved. */
export const SkillUrlImportRequest = z.object({
  url: z.string().trim().min(1).max(2000),
});
export type SkillUrlImportRequest = z.infer<typeof SkillUrlImportRequest>;

/** What the import found. The user reviews (and may edit) it, then saves via POST /skills. */
export const SkillImportPreview = z.object({
  name: z.string(),
  description: z.string(),
  type: SkillType,
  body: z.string(),
  /** Archive entries that were not read: scripts, binaries, extra files. Never run or stored. */
  skipped_files: z.array(z.string()),
  warnings: z.array(z.string()),
  injection_check: InjectionCheck,
});
export type SkillImportPreview = z.infer<typeof SkillImportPreview>;

export const CommunitySkill = z.object({
  name: z.string(),
  repo: z.string(),
  stars: z.number().int(),
  lang: z.string(),
  desc: z.string(),
});
export type CommunitySkill = z.infer<typeof CommunitySkill>;

// ---- Conventions ----
export const CONVENTION_RULE_MAX = 300;

/** The user's decision. A re-scan replaces only pending candidates. */
export const ConventionStatus = z.enum(['pending', 'accepted', 'rejected']);
export type ConventionStatus = z.infer<typeof ConventionStatus>;

export const ConventionCandidate = z.object({
  id: z.string(),
  rule: z.string(),
  /** Short topic label, e.g. "error handling". */
  category: z.string(),
  evidence_path: z.string(),
  evidence_snippet: z.string(),
  /** 1-based lines of the snippet in the file, found by the server at scan time. */
  evidence_start_line: z.number().int().positive(),
  evidence_end_line: z.number().int().positive(),
  /** Commit the evidence was read from, for a GitHub link to those lines; null when unknown. */
  evidence_commit_sha: z
    .string()
    .regex(/^[0-9a-f]{7,40}$/)
    .nullable(),
  confidence: z.number().min(0).max(1),
  status: ConventionStatus,
});
export type ConventionCandidate = z.infer<typeof ConventionCandidate>;

export const ConventionScan = z.object({
  /** Source files sent to the model (config files not counted). */
  sample_count: z.number().int(),
  scanned_at: z.string(),
});
export type ConventionScan = z.infer<typeof ConventionScan>;

/** GET /repos/:id/conventions and POST /repos/:id/conventions/extract. */
export const ConventionsOverview = z.object({
  /** Highest confidence first. */
  candidates: z.array(ConventionCandidate),
  /** The last scan, or null when the repo was never scanned. */
  last_scan: ConventionScan.nullable(),
});
export type ConventionsOverview = z.infer<typeof ConventionsOverview>;

/** PUT /conventions/:id — edit the rule, decide on it, or both. */
export const UpdateConventionInput = z
  .object({
    rule: z.string().trim().min(1).max(CONVENTION_RULE_MAX).optional(),
    status: ConventionStatus.optional(),
  })
  .refine((input) => input.rule !== undefined || input.status !== undefined, {
    message: 'Provide rule, status or both',
  });
export type UpdateConventionInput = z.infer<typeof UpdateConventionInput>;

// ---- Agents ----
// 'openrouter' routes through the OpenAI-compatible API (OpenAIProvider with a
// custom baseURL) — used by the CI runner for cheap models (DeepSeek/GLM/MiniMax).
export const Provider = z.enum(['openai', 'anthropic', 'openrouter']);
export type Provider = z.infer<typeof Provider>;

// Review execution strategy (matches @devdigest/reviewer-core's ReviewStrategy):
//  - single-pass: send the WHOLE diff in ONE model call (default)
//  - map-reduce:  one model call PER changed file (for very large diffs)
//  - auto:        single-pass, switching to map-reduce when the diff is large
export const ReviewStrategy = z.enum(['single-pass', 'map-reduce', 'auto']);
export type ReviewStrategy = z.infer<typeof ReviewStrategy>;

// CI gate policy — when a review should BLOCK (REQUEST_CHANGES + fail the check)
// vs just comment. Deterministic from finding severities, NOT the model's verdict:
//  - never:    never block, always comment (advisory only)
//  - critical: block iff >=1 CRITICAL finding (default)
//  - warning:  block iff >=1 WARNING or CRITICAL finding
//  - any:      block iff >=1 finding of any severity
export const CiFailOn = z.enum(['never', 'critical', 'warning', 'any']);
export type CiFailOn = z.infer<typeof CiFailOn>;

export const Agent = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  provider: Provider,
  model: z.string(),
  system_prompt: z.string(),
  output_schema: z.unknown().nullish(),
  enabled: z.boolean(),
  version: z.number().int(),
  strategy: ReviewStrategy.default('single-pass'),
  ci_fail_on: CiFailOn.default('critical'),
  // Inject repo-intel context (repo skeleton + callers + rank note) into this
  // agent's review prompt. Default on; gated again by the global flag.
  repo_intel: z.boolean().default(true),
  /** Number of linked skills (counted from agent_skills). Only on GET /agents. */
  skill_count: z.number().int().optional(),
});
export type Agent = z.infer<typeof Agent>;

export const AgentSkillLink = z.object({
  agent_id: z.string(),
  skill_id: z.string(),
  order: z.number().int(),
  /** Per-agent switch. The skill reaches the prompt only if this AND Skill.enabled are true. */
  enabled: z.boolean(),
});
export type AgentSkillLink = z.infer<typeof AgentSkillLink>;

/** GET /agents/:id/skills — one assigned skill, in prompt order. */
export const AgentSkill = z.object({
  order: z.number().int(),
  enabled: z.boolean(),
  skill: Skill,
});
export type AgentSkill = z.infer<typeof AgentSkill>;

/** PUT /agents/:id/skills — the full ordered list; array index = prompt order. */
export const SetAgentSkillsInput = z.object({
  skills: z.array(
    z.object({
      skill_id: z.string().uuid(),
      enabled: z.boolean(),
    }),
  ),
});
export type SetAgentSkillsInput = z.infer<typeof SetAgentSkillsInput>;

// The immutable config snapshot captured in `agent_versions` whenever an agent's
// config changes (everything but `enabled`). Mirrors the shape written by the
// agents repository — provider/model/prompt/output_schema/strategy/gate/repo_intel
// plus the ordered skill ids linked at snapshot time. Used for reproducibility
// (eval replays a past version) and for surfacing an agent's edit history.
export const AgentVersionConfig = z.object({
  provider: Provider,
  model: z.string(),
  system_prompt: z.string(),
  output_schema: z.unknown().nullish(),
  strategy: ReviewStrategy,
  ci_fail_on: CiFailOn,
  repo_intel: z.boolean(),
  skills: z.array(z.string()),
});
export type AgentVersionConfig = z.infer<typeof AgentVersionConfig>;

export const AgentVersion = z.object({
  agent_id: z.string(),
  version: z.number().int(),
  config: AgentVersionConfig,
  created_at: z.string(),
});
export type AgentVersion = z.infer<typeof AgentVersion>;
