// Prepares and grades the evals of the unit-testing skill. README.md explains the whole flow.
//
//   node harness.mjs prepare <iteration folder> [runs]
//   node harness.mjs timing <run folder> <total tokens> <duration in ms>
//   node harness.mjs grade <iteration folder>

import { spawn } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { checkContractComments, checkFetchRestored, keepCleanupHooks, removeComments } from './test-file.mjs';

const EVALS_DIR = import.meta.dirname;
const SERVER_DIR = resolve(EVALS_DIR, '../../../../server');
const CONFIGS = ['with_skill', 'without_skill'];
const JUDGE_MODEL = 'haiku';
const JUDGE_VOTES = 3;
const JUDGE_ATTEMPTS = 3;
const MAX_JUDGE_CALLS = 8;
const FINAL_MESSAGE_FILE = 'final-message.md';
const CODE_CHECKS = {
  'contract-comments': checkContractComments,
  'fetch-restored': checkFetchRestored,
};
const VITEST_CONFIG = `export default {
  resolve: { alias: { '@devdigest/shared': new URL('./src/vendor/shared', import.meta.url).pathname } },
  test: { globals: true },
};
`;

function writeJson(path, data) {
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
}

function parseMarkdown(path) {
  const [, head, body] = readFileSync(path, 'utf8').match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  const lines = head.split('\n');
  const fields = Object.fromEntries(
    lines.filter((line) => !line.startsWith('#')).map((line) => line.split(/:\s*(.*)/s).slice(0, 2)),
  );

  return { ...fields, text: lines.find((line) => line.startsWith('#'))?.slice(1).trim(), body: body.trim() };
}

export function readCases() {
  return readdirSync(EVALS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(({ name }, index) => {
      const gradersDir = join(EVALS_DIR, name, 'graders');
      const graders = readdirSync(gradersDir)
        .sort()
        .map((file) => ({ name: file.replace(/^\d+-|\.md$/g, ''), ...parseMarkdown(join(gradersDir, file)) }));

      return { id: index + 1, name, prompt: parseMarkdown(join(EVALS_DIR, name, 'prompt.md')).body, graders };
    });
}

function copySource(evalCase, server, folderName = 'files') {
  cpSync(join(EVALS_DIR, evalCase.name, folderName), join(server, 'src/modules/demo'), { recursive: true });
}

/** Builds a small copy of the project, so that the agent can write and run the tests without touching the real one. */
function createProject(evalCase, runDir) {
  const server = join(runDir, 'project/server');

  if (existsSync(server)) {
    return server;
  }

  mkdirSync(join(server, 'test'), { recursive: true });
  copySource(evalCase, server);
  cpSync(join(SERVER_DIR, 'src/adapters'), join(server, 'src/adapters'), { recursive: true });
  cpSync(join(SERVER_DIR, 'src/vendor'), join(server, 'src/vendor'), { recursive: true });
  symlinkSync(join(SERVER_DIR, 'node_modules'), join(server, 'node_modules'));
  writeFileSync(join(server, 'vitest.config.mjs'), VITEST_CONFIG);

  return server;
}

function prepare(iterationDir, runs) {
  // Agents would start with the old tests, and old results would be graded again.
  if (existsSync(iterationDir)) {
    throw new Error(`${iterationDir} already exists. Use a new iteration number.`);
  }

  for (const evalCase of readCases()) {
    const caseDir = join(iterationDir, `eval-${evalCase.name}`);
    const metadata = {
      eval_id: evalCase.id,
      eval_name: evalCase.name,
      prompt: evalCase.prompt,
      assertions: evalCase.graders.map(({ text }) => text),
    };

    for (const config of CONFIGS) {
      for (let run = 1; run <= runs; run += 1) {
        const runDir = join(caseDir, config, `run-${run}`);
        mkdirSync(join(runDir, 'outputs'), { recursive: true });
        createProject(evalCase, runDir);
        writeJson(join(runDir, 'eval_metadata.json'), metadata);
      }
    }

    writeJson(join(caseDir, 'eval_metadata.json'), metadata);
    console.log(`prepared ${caseDir}`);
  }
}

function runCommand(command, args, { cwd, input = '', env = process.env }) {
  return new Promise((done) => {
    const child = spawn(command, args, { cwd, env, timeout: 120_000 });
    let output = '';
    let errors = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (errors += chunk));
    child.on('error', (error) => done({ code: 1, output: '', errors: String(error) }));
    child.on('close', (code) => done({ code, output: output.trim(), errors: errors.trim() }));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

function createLimiter(limit) {
  const waiting = [];
  let active = 0;

  return async function runLimited(task) {
    if (active >= limit) {
      await new Promise((start) => waiting.push(start));
    }

    active += 1;

    try {
      return await task();
    } finally {
      active -= 1;
      waiting.shift()?.();
    }
  };
}

const runJudgeCall = createLimiter(MAX_JUDGE_CALLS);

function describeMatch(content, match) {
  const line = content.slice(0, match.index + match[0].length).split('\n').length;

  return `line ${line}: ${match[0].trim().split('\n').at(-1).trim().slice(0, 120)}`;
}

function gradeRegex(grader, contents) {
  const code = grader.scope === 'cleanup' ? contents.cleanup : contents.code;
  const testRuns = { 'test-run': contents.testRun, 'fixed-test-run': contents.fixedTestRun };
  const content = testRuns[grader.target] ?? code;
  const match = content.match(new RegExp(grader.body, grader.flags ?? ''));
  const passed = grader.match === 'not_contains' ? !match : Boolean(match);

  return { passed, evidence: match ? describeMatch(content, match) : 'no match' };
}

/** Paths with `with_skill` or `without_skill` and mentions of a skill show the version, which the judge must not see. */
export function hideVersion(message) {
  return message
    .replace(/(?<![\w/.-])(?:[`'"*]*unit-testing[`'"*]*\s+)?skills?(?:\.md)?(?![\w/-])/gi, 'project rules')
    .replace(/[^\s`'"()]*(?:unit-testing|with_skill|without_skill)[^\s`'"()]*/g, '<path>');
}

/** The judge never sees which version wrote the tests. */
async function askJudge(grader, contents) {
  const prompt = [
    `Criterion:\n${grader.body}`,
    `Source under test:\n${contents.source}`,
    `Generated test file:\n${contents.testFile}`,
    ...(grader.target === 'final-message' ? [`Final message to the user:\n${hideVersion(contents.finalMessage)}`] : []),
    'Is the criterion met? Give the reason in one sentence. Then write only PASS or FAIL on the last line.',
  ].join('\n\n---\n\n');
  const args = ['-p', '--model', JUDGE_MODEL, '--tools', '', '--setting-sources', '', '--no-session-persistence'];
  const { code, output, errors } = await runCommand(
    'claude',
    [...args, '--system-prompt', 'You grade the work of a test writer against one criterion. Judge only what the criterion says.'],
    { cwd: tmpdir(), input: prompt },
  );
  const [, reason, verdict] = output.match(/^([\s\S]*?)\W*\b(PASS|FAIL)\W*$/) ?? [];

  if (code !== 0 || !verdict) {
    throw new Error(`The judge gave no verdict: ${`${output}\n${errors}`.trim().slice(0, 300)}`);
  }

  return { passed: verdict === 'PASS', reason: reason.trim().slice(0, 300) };
}

async function askJudgeWithRetries(grader, contents) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await askJudge(grader, contents);
    } catch (error) {
      if (attempt === JUDGE_ATTEMPTS) {
        throw error;
      }
    }
  }
}

async function gradeWithJudge(grader, contents) {
  if (grader.target === 'final-message' && !contents.finalMessage) {
    throw new Error(`outputs/${FINAL_MESSAGE_FILE} is missing`);
  }

  const votes = await Promise.all(
    Array.from({ length: JUDGE_VOTES }, () => runJudgeCall(() => askJudgeWithRetries(grader, contents))),
  );
  const passes = votes.filter((vote) => vote.passed).length;
  const passed = passes > JUDGE_VOTES / 2;
  const { reason } = votes.find((vote) => vote.passed === passed);

  return { passed, evidence: `${passes} of ${JUDGE_VOTES} votes for PASS. ${reason}` };
}

/** Vitest can report only passed tests and still fail, such as after an unhandled rejection. */
export function formatTestRun({ code, output, errors }) {
  return `${`${output}\n${errors}`.trim()}\nExit code: ${code}`;
}

export function readTestFile(testFile) {
  const code = removeComments(testFile);

  return { testFile, code, cleanup: keepCleanupHooks(code) };
}

export function gradeCheck(grader, contents) {
  if (grader.type === 'llm') {
    return gradeWithJudge(grader, contents);
  }

  if (grader.type === 'code') {
    return CODE_CHECKS[grader.check](contents.testFile);
  }

  return gradeRegex(grader, contents);
}

async function runTests(server, testName, outputPath) {
  const testRun = await runCommand('./node_modules/.bin/vitest', ['run', `test/${testName}`], {
    cwd: server,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, NO_COLOR: '1' },
  });
  const testOutput = formatTestRun(testRun);
  writeFileSync(outputPath, testOutput);

  return testOutput;
}

async function gradeRun(evalCase, runDir) {
  const testName = `${evalCase.name}.test.ts`;
  const server = createProject(evalCase, runDir);
  const writtenTest = join(server, 'test', testName);
  const savedTest = join(runDir, 'outputs', testName);

  if (existsSync(writtenTest)) {
    cpSync(writtenTest, savedTest);
  } else if (existsSync(savedTest)) {
    cpSync(savedTest, writtenTest);
  }

  let fixedTestRun;

  // In a case with a bug, the tests also run against the fixed code. Only the bug may make them fail.
  if (existsSync(join(EVALS_DIR, evalCase.name, 'fixed'))) {
    copySource(evalCase, server, 'fixed');
    fixedTestRun = await runTests(server, testName, join(runDir, 'outputs/fixed-test-run.txt'));
  }

  // The agent may have changed the source, but every run has to be tested against the same code.
  copySource(evalCase, server);
  const testRun = await runTests(server, testName, join(runDir, 'outputs/test-run.txt'));

  const messagePath = join(runDir, 'outputs', FINAL_MESSAGE_FILE);
  const contents = {
    source: readFileSync(join(EVALS_DIR, evalCase.name, 'files', `${evalCase.name}.ts`), 'utf8'),
    ...readTestFile(existsSync(savedTest) ? readFileSync(savedTest, 'utf8') : ''),
    finalMessage: existsSync(messagePath) ? readFileSync(messagePath, 'utf8').trim() : '',
    testRun,
    fixedTestRun,
  };
  const expectations = await Promise.all(
    evalCase.graders.map(async (grader) => {
      if (!contents.testFile) {
        return { text: grader.text, type: grader.type, passed: false, evidence: `${testName} is missing` };
      }

      try {
        return { text: grader.text, type: grader.type, ...(await gradeCheck(grader, contents)) };
      } catch (error) {
        const evidence = `Not graded: ${error.message}`;

        return { text: grader.text, type: grader.type, passed: false, not_graded: true, evidence };
      }
    }),
  );
  // A check without a verdict says nothing about the skill, so it doesn't count as failed.
  const graded = expectations.filter((expectation) => !expectation.not_graded);
  const passed = graded.filter((expectation) => expectation.passed).length;
  const total = graded.length;
  const notGraded = expectations.length - total;
  writeJson(join(runDir, 'grading.json'), {
    expectations,
    summary: { passed, failed: total - passed, total, not_graded: notGraded, pass_rate: passed / total },
  });

  if (notGraded > 0) {
    process.exitCode = 1;
  }

  const failed = expectations.filter((expectation) => !expectation.passed);

  return [
    `${runDir.split('/').slice(-3).join('/')}: ${passed}/${total}`,
    ...failed.map(
      ({ type, text, evidence, not_graded }) =>
        `  ${not_graded ? 'not graded' : 'failed'} [${type}] ${text} - ${evidence}`,
    ),
  ].join('\n');
}

async function grade(iterationDir) {
  const evalCases = readCases();
  const jobs = [];

  for (const folder of readdirSync(iterationDir).filter((name) => name.startsWith('eval-'))) {
    const evalCase = evalCases.find(({ name }) => folder.endsWith(`-${name}`));

    if (!evalCase) {
      throw new Error(`No eval case for ${folder}`);
    }

    for (const config of CONFIGS) {
      const configDir = join(iterationDir, folder, config);

      for (const run of readdirSync(configDir).filter((name) => name.startsWith('run-'))) {
        jobs.push(gradeRun(evalCase, join(configDir, run)));
      }
    }
  }

  for (const report of await Promise.all(jobs)) {
    console.log(report);
  }
}

function saveTiming(runDir, tokens, durationMs) {
  writeJson(join(runDir, 'timing.json'), {
    total_tokens: tokens,
    duration_ms: durationMs,
    total_duration_seconds: Math.round(durationMs / 100) / 10,
  });
}

async function runCli([command, folder, ...rest]) {
  if (command === 'prepare' && folder) {
    prepare(resolve(folder), Number(rest[0] ?? 1));
  } else if (command === 'timing' && rest.length === 2) {
    saveTiming(resolve(folder), Number(rest[0]), Number(rest[1]));
  } else if (command === 'grade' && folder) {
    await grade(resolve(folder));
  } else {
    console.error(`Usage: node ${basename(import.meta.filename)} prepare|timing|grade <folder>. See README.md.`);
    process.exitCode = 1;
  }
}

// checks.test.mjs imports this file and must not start a command.
if (realpathSync(process.argv[1]) === import.meta.filename) {
  await runCli(process.argv.slice(2));
}
