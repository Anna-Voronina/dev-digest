// Run: node --test .claude/hooks/researcher-bash-guard.test.mjs
// The commands below are only passed to the guard as text. None of them is executed.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, test } from 'node:test';

const GUARD_PATH = resolve(import.meta.dirname, 'researcher-bash-guard.mjs');
const PROJECT_ROOT = resolve(import.meta.dirname, '../..');

const ALLOWED_COMMANDS = {
  'searching the project': [
    "grep -rn --exclude='.env*' 'withRetry' server/src | head -20",
    "grep -rln --include='*.ts' --include='*.tsx' 'useQuery' client/src 2>/dev/null | sort -u",
    "grep -n 'process.env' server/src/platform/config.ts",
    "cd server && grep -rn --exclude='.env*' 'reviewPullRequest' ../reviewer-core/src",
    "find . -name '*.md' -not -path '*/node_modules/*'",
    "rg -n 'withRetry' server/src",
  ],
  'reading git history and GitHub': [
    "git log -S'withRetry' --oneline -- server | head -5",
    'git blame -L 1,20 README.md',
    'git show HEAD:server/package.json',
    'git branch -a --contains HEAD',
    'gh pr view 5 --comments',
  ],
  'naming secret files without reading them': [
    'cat server/.env.example',
    "find . -name '.env*'",
    'ls -la server/.env',
    "grep -rn --exclude='.env*' '\\.env' docs",
  ],
};

const BLOCKED_COMMANDS = {
  'changing files': [
    'rm README.md',
    'echo text > README.md',
    'ls | tee README.md',
    "sed -i '' s/a/b/ README.md",
    'find . -delete',
    "find . -exec rm '{}' ';'",
    'sort -o README.md README.md',
    'uniq README.md copy.md',
    'git log --output=README.md',
  ],
  'changing git or GitHub': [
    'git commit -m message',
    'git checkout main',
    'git branch new-branch',
    'git branch --contains HEAD new-branch',
    'git tag -d v1',
    'gh pr merge 5',
    'gh api repos/owner/name -X DELETE',
  ],
  'hiding a second command': [
    'ls; rm README.md',
    'ls\nrm README.md',
    'ls & rm README.md',
    'echo $(rm README.md)',
    'echo "`rm README.md`"',
    "ls # it's\nrm README.md # '",
    "bash -c 'rm README.md'",
    'ls | xargs rm',
    "git -c alias.log='!rm README.md' log",
    'git grep -Osh text',
    'rg --pre sh text',
  ],
  'reading secret files': [
    'cat server/.env',
    'cat server/.ENV',
    'cat server/.env.production',
    'cat server/.e*',
    'cd server && cat .env',
    'cat ~/.devdigest/secrets.json',
    "grep '' server/.env",
    'git diff --no-index /dev/null server/.env',
  ],
  'searching folders that contain secrets': [
    'grep KEY server',
    'grep -rn KEY server',
    "grep -r --include='*' KEY server",
    "grep -r --include='*.ts' -g.env KEY server",
    'rg --hidden KEY server',
    'diff -r server client',
  ],
  'searching outside the project': [
    "grep -r --exclude='.env*' KEY ~",
    "grep -r --exclude='.env*' KEY /",
    "grep -r --include='*.json' KEY ../..",
    "grep -r --include='*.json' KEY server/../../..",
    "cd .. && grep -r --include='*.json' KEY",
    "cd missing-folder; grep -r --include='*.json' KEY ..",
    'rg KEY ..',
  ],
};

function runGuard(input) {
  return spawnSync('node', [GUARD_PATH], { input, encoding: 'utf8' });
}

function checkCommand(command, cwd = PROJECT_ROOT) {
  return runGuard(JSON.stringify({ cwd, tool_input: { command } }));
}

for (const [reason, commands] of Object.entries(ALLOWED_COMMANDS)) {
  describe(`allows ${reason}`, () => {
    for (const command of commands) {
      test(command, () => {
        const result = checkCommand(command);

        assert.equal(result.status, 0, result.stderr);
      });
    }
  });
}

for (const [reason, commands] of Object.entries(BLOCKED_COMMANDS)) {
  describe(`blocks ${reason}`, () => {
    for (const command of commands) {
      test(command, () => {
        const result = checkCommand(command);

        assert.equal(result.status, 2);
        assert.match(result.stderr, /^Blocked by the researcher's read-only guard: (?!guard failed)/);
      });
    }
  });
}

test('checks relative paths from the folder the command runs in', () => {
  const command = "grep -r --exclude='.env*' KEY ..";

  assert.equal(checkCommand(command, resolve(PROJECT_ROOT, 'server')).status, 0);
  assert.equal(checkCommand(command, PROJECT_ROOT).status, 2);
});

describe('blocks when it cannot read the hook input', () => {
  for (const input of ['', 'not json', 'null', '{}']) {
    test(JSON.stringify(input), () => {
      assert.equal(runGuard(input).status, 2);
    });
  }
});
