// Reads Claude Code's local session logs and prints the numbers for /workflow-retro. Changes nothing.
//
//   retro.mjs list [text]            recent sessions with agents, optionally only those that mention the text
//   retro.mjs report <session...>    tokens, cost, agents, errors and shared files
//   retro.mjs agent <agent-id>       what one agent was told, and what it reported back
//   retro.mjs messages <session>     what the user wrote in one session
//
// The log format is internal to Claude Code and can change. If a number looks wrong, say so in the report.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, resolve } from 'node:path';

// USD per million tokens, from https://platform.claude.com/docs/en/about-claude/pricing on 2026-12-30.
// The report compares its estimate with Claude Code's own total, so an old price shows up there.
const PRICES = {
  'claude-fable-5-2': { input: 8, output: 40, cacheWrite5m: 10, cacheWrite1h: 16, cacheRead: 0.2 },
  'claude-opus-5-6': { input: 4, output: 20, cacheWrite5m: 5, cacheWrite1h: 8, cacheRead: 0.2 },
  'claude-opus-5-5': { input: 4, output: 20, cacheWrite5m: 5, cacheWrite1h: 8, cacheRead: 0.2 },
  'claude-sonnet-5-6': { input: 2, output: 10, cacheWrite5m: 2.5, cacheWrite1h: 4, cacheRead: 0.1 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheWrite5m: 2.5, cacheWrite1h: 4, cacheRead: 0.1 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheWrite5m: 0.125, cacheWrite1h: 0.2, cacheRead: 0.01 },
};

const SESSIONS_LISTED = 20;
const SHARED_FILES_LISTED = 15;
const MIN_AGENTS_PER_SHARED_FILE = 3;
const MESSAGE_LENGTH = 2500;
const READ_COMMAND = /^(cat|sed -n|head|tail|less|bat)\b/;
const FILE_PATH = /[\w@.()[\]/-]+\.(?:mdx?|tsx?|mjs|cjs|js|json|sql|ya?ml|css|sh)\b/g;

const repoRoot = resolve(import.meta.dirname, '../../../..');
const claudeFolder = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude');
const logsFolder = join(claudeFolder, 'projects', repoRoot.replace(/[^a-zA-Z0-9]/g, '-'));

function readLog(path) {
  return readFileSync(path, 'utf8')
    .split('\n')
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
}

function getContentBlocks(record) {
  const content = record.message?.content;

  if (typeof content === 'string') {
    return [{ type: 'text', text: content }];
  }

  return Array.isArray(content) ? content : [];
}

function getToolCalls(records) {
  return records
    .filter((record) => record.type === 'assistant')
    .flatMap(getContentBlocks)
    .filter((block) => block.type === 'tool_use');
}

function getHumanMessages(records) {
  return records
    .filter((record) => record.type === 'user' && record.origin?.kind === 'human')
    .map((record) => ({
      timestamp: record.timestamp,
      text: getContentBlocks(record)
        .map((block) => block.text ?? '')
        .join(' '),
    }));
}

function getSessionLogPath(sessionId) {
  const path = join(logsFolder, `${sessionId}.jsonl`);

  if (!existsSync(path)) {
    throw new Error(`No log for session ${sessionId} in ${logsFolder}`);
  }

  return path;
}

// One answer is logged as several records with the same message ID, so each ID counts once.
function sumUsage(records, countedIds) {
  const total = { calls: 0, tokens: 0, output: 0, cacheRead: 0, largestContext: 0, cost: 0, unknownModels: new Set() };

  for (const { type, message } of records) {
    if (type !== 'assistant' || !message?.usage || countedIds.has(message.id)) {
      continue;
    }

    countedIds.add(message.id);

    const { usage, model } = message;
    const input = usage.input_tokens ?? 0;
    const cacheRead = usage.cache_read_input_tokens ?? 0;
    const cacheWrite = usage.cache_creation_input_tokens ?? 0;
    const cacheWrite1h = usage.cache_creation?.ephemeral_1h_input_tokens ?? 0;
    const output = usage.output_tokens ?? 0;
    const context = input + cacheRead + cacheWrite;

    if (context + output === 0) {
      continue;
    }

    total.calls += 1;
    total.tokens += context + output;
    total.output += output;
    total.cacheRead += cacheRead;
    total.largestContext = Math.max(total.largestContext, context);

    const price = PRICES[model];

    if (!price) {
      total.unknownModels.add(model);
      continue;
    }

    total.cost +=
      (input * price.input +
        output * price.output +
        (cacheWrite - cacheWrite1h) * price.cacheWrite5m +
        cacheWrite1h * price.cacheWrite1h +
        cacheRead * price.cacheRead) /
      1_000_000;
  }

  return total;
}

function describeError(block) {
  const text = Array.isArray(block.content) ? (block.content[0]?.text ?? '') : String(block.content ?? '');

  if (text.includes('a message for you came first')) {
    return null;
  }

  return text.replace(/<\/?tool_use_error>/g, '').replace(/\s+/g, ' ').slice(0, 140);
}

function listErrors(records) {
  return records
    .filter((record) => record.type === 'user')
    .flatMap(getContentBlocks)
    .filter((block) => block.type === 'tool_result' && block.is_error)
    .map(describeError)
    .filter(Boolean);
}

function listOpenedFiles(records) {
  const paths = getToolCalls(records).flatMap(({ name, input }) => {
    if (name === 'Read') {
      return [input.file_path ?? ''];
    }

    if (name !== 'Bash') {
      return [];
    }

    return (input.command ?? '')
      .split(/[;|&\n]+/)
      .map((part) => part.trim())
      .filter((part) => READ_COMMAND.test(part))
      .flatMap((part) => part.match(FILE_PATH) ?? []);
  });

  return paths
    .map((path) => (path.startsWith('/') ? relative(repoRoot, path) : path))
    .filter((path) => path && !path.startsWith('..') && existsSync(join(repoRoot, path)));
}

// Every finished run of an agent sends one notification. It can be logged more than once.
function sumRunTimes(sessionRecords) {
  const runs = new Map();
  const pattern = /<task-id>(\w+)<\/task-id>[\s\S]*?<duration_ms>(\d+)<\/duration_ms>/;

  for (const record of sessionRecords) {
    const match = record.type === 'queue-operation' && String(record.content ?? '').match(pattern);

    if (match) {
      const durations = runs.get(match[1]) ?? new Set();
      runs.set(match[1], durations.add(Number(match[2])));
    }
  }

  return new Map([...runs].map(([agentId, durations]) => [agentId, [...durations].reduce((sum, ms) => sum + ms, 0)]));
}

function listAgentFiles(sessionId) {
  const folder = join(logsFolder, sessionId, 'subagents');

  if (!existsSync(folder)) {
    return [];
  }

  return readdirSync(folder)
    .filter((name) => /^agent-\w+\.jsonl$/.test(name))
    .map((name) => ({ agentId: name.slice('agent-'.length, -'.jsonl'.length), path: join(folder, name) }));
}

function readAgentMeta(path) {
  const metaPath = path.replace(/\.jsonl$/, '.meta.json');

  return existsSync(metaPath) ? JSON.parse(readFileSync(metaPath, 'utf8')) : {};
}

function loadAgent({ agentId, path }, sessionRecords, runTimes, countedIds) {
  const records = readLog(path);
  const meta = readAgentMeta(path);
  const times = records.map((record) => record.message && record.timestamp).filter(Boolean).sort();
  const calls = getToolCalls(records);

  return {
    agentId,
    type: meta.agentType ?? 'unknown',
    task: meta.description ?? '',
    model: (meta.model ?? '').replace('claude-', ''),
    start: times[0] ?? '',
    end: times.at(-1) ?? '',
    minutes: (runTimes.get(agentId) ?? 0) / 60_000,
    followUps: getToolCalls(sessionRecords).filter((call) => call.name === 'SendMessage' && call.input.to === agentId).length,
    toolCalls: calls.length,
    skills: calls.filter((call) => call.name === 'Skill').map((call) => call.input.skill),
    usage: sumUsage(records, countedIds),
    errors: listErrors(records),
    files: listOpenedFiles(records),
  };
}

function loadSession(sessionId, countedIds, countedAgents) {
  const records = readLog(getSessionLogPath(sessionId));
  const runTimes = sumRunTimes(records);
  const agentFiles = listAgentFiles(sessionId).filter(({ agentId }) => !countedAgents.has(agentId));

  agentFiles.forEach(({ agentId }) => countedAgents.add(agentId));

  return {
    sessionId,
    start: records.find((record) => record.timestamp)?.timestamp ?? '',
    usage: sumUsage(records, countedIds),
    compactions: records.filter((record) => record.subtype === 'compact_boundary').length,
    humanMessages: getHumanMessages(records).length,
    errors: listErrors(records),
    claudeCodeCost: records.findLast((record) => record.type === 'cost-state')?.totalCostUSD,
    agents: agentFiles.map((file) => loadAgent(file, records, runTimes, countedIds)),
  };
}

function shortenMessage(text) {
  if (text.length <= MESSAGE_LENGTH) {
    return text;
  }

  return `${text.slice(0, MESSAGE_LENGTH)}\n\n[Cut here: ${text.length - MESSAGE_LENGTH} of ${text.length} characters are missing]`;
}

function formatTokens(count) {
  return count >= 1_000_000 ? `${(count / 1_000_000).toFixed(1)}M` : `${Math.round(count / 1000)}K`;
}

// The share of the input that came from the cache, which costs a fraction of the normal price.
function formatCacheHitRate({ tokens, output, cacheRead }) {
  const input = tokens - output;

  return input > 0 ? `${Math.round((cacheRead / input) * 100)}%` : '?';
}

function formatCost(cost) {
  return cost === undefined ? 'unknown' : `$${cost.toFixed(2)}`;
}

function formatTime(timestamp) {
  return timestamp ? new Date(timestamp).toLocaleString('sv-SE').slice(5, 16) : '?';
}

function printTable(headers, rows) {
  console.log(`| ${headers.join(' | ')} |`);
  console.log(`|${headers.map(() => ' --- |').join('')}`);
  rows.forEach((row) => console.log(`| ${row.map((cell) => String(cell).replaceAll('|', '\\|')).join(' | ')} |`));
}

function sumBy(items, getValue) {
  return items.reduce((sum, item) => sum + getValue(item), 0);
}

function countMostAtOnce(agents) {
  return Math.max(0, ...agents.map(({ start }) => agents.filter((other) => other.start <= start && start < other.end).length));
}

function printSessions(sessions) {
  console.log('## Sessions\n');
  printTable(
    ['Session', 'Start', 'User messages', 'Main chat tokens', 'Largest context', 'Compactions', 'Main chat cost', 'Agents cost', 'Claude Code total'],
    sessions.map(({ sessionId, start, humanMessages, usage, compactions, agents, claudeCodeCost }) => {
      const agentsCost = sumBy(agents, (agent) => agent.usage.cost);

      return [
        sessionId,
        formatTime(start),
        humanMessages,
        formatTokens(usage.tokens),
        formatTokens(usage.largestContext),
        compactions,
        formatCost(usage.cost),
        formatCost(agentsCost),
        formatCost(claudeCodeCost),
      ];
    }),
  );
}

function printAgents(agents) {
  console.log('\n## Agents, in the order they started\n');
  printTable(
    ['#', 'Start', 'Agent', 'Task', 'Model', 'Follow-ups', 'Tool calls', 'Errors', 'Minutes', 'Tokens', 'Cache hits', 'Largest context', 'Output', 'Cost', 'ID'],
    agents.map((agent, index) => [
      index + 1,
      formatTime(agent.start),
      agent.type,
      agent.task,
      agent.model,
      agent.followUps,
      agent.toolCalls,
      agent.errors.length,
      agent.minutes ? agent.minutes.toFixed(1) : '?',
      formatTokens(agent.usage.tokens),
      formatCacheHitRate(agent.usage),
      formatTokens(agent.usage.largestContext),
      formatTokens(agent.usage.output),
      formatCost(agent.usage.cost),
      agent.agentId,
    ]),
  );
  console.log(`\nMost agents at once: ${countMostAtOnce(agents)} (from first to last activity, so waits between follow-ups count too)`);
}

function printAgentTypes(agents) {
  console.log('\n## By agent type\n');
  printTable(
    ['Agent', 'Launches', 'Follow-ups', 'Errors', 'Tokens', 'Cost'],
    [...Map.groupBy(agents, (agent) => agent.type)]
      .map(([type, group]) => ({ type, group, cost: sumBy(group, (agent) => agent.usage.cost) }))
      .sort((left, right) => right.cost - left.cost)
      .map(({ type, group, cost }) => [
        type,
        group.length,
        sumBy(group, (agent) => agent.followUps),
        sumBy(group, (agent) => agent.errors.length),
        formatTokens(sumBy(group, (agent) => agent.usage.tokens)),
        formatCost(cost),
      ]),
  );
}

function printErrors(sessions, agents) {
  console.log('\n## Failed tool calls\n');

  const sources = [
    ...sessions.map(({ sessionId, errors }) => ({ name: `main chat ${sessionId.slice(0, 8)}`, errors })),
    ...agents.map(({ type, task, errors }) => ({ name: `${type}, ${task}`, errors })),
  ].filter(({ errors }) => errors.length > 0);

  if (sources.length === 0) {
    console.log('None');
  }

  for (const { name, errors } of sources) {
    console.log(`- ${name}: ${errors.length}`);
    [...new Set(errors)].slice(0, 5).forEach((error) => console.log(`  - ${error}`));
  }
}

function printSharedFiles(agents) {
  const readers = new Map();

  for (const { agentId, files } of agents) {
    for (const file of files) {
      const reader = readers.get(file) ?? { agentIds: new Set(), times: 0 };
      reader.agentIds.add(agentId);
      reader.times += 1;
      readers.set(file, reader);
    }
  }

  const sharedFiles = [...readers]
    .filter(([, { agentIds }]) => agentIds.size >= MIN_AGENTS_PER_SHARED_FILE)
    .map(([file, { agentIds, times }]) => [file, agentIds.size, times, `${Math.round(statSync(join(repoRoot, file)).size / 1024)} KB`])
    .sort((left, right) => right[1] - left[1] || right[2] - left[2]);

  console.log(`\n## Files opened by ${MIN_AGENTS_PER_SHARED_FILE} or more agents: ${sharedFiles.length}\n`);
  console.log('Found in Read calls and simple shell commands, so the real numbers can be higher.\n');
  printTable(['File', 'Agents', 'Times opened', 'Size now'], sharedFiles.slice(0, SHARED_FILES_LISTED));
}

function printSkills(agents) {
  const skillCounts = Map.groupBy(agents.flatMap((agent) => agent.skills), (skill) => skill);

  if (skillCounts.size > 0) {
    console.log(`\nSkills the agents loaded themselves: ${[...skillCounts].map(([skill, uses]) => `${skill} (${uses.length})`).join(', ')}`);
  }
}

function printReport(sessionIds) {
  const countedIds = new Set();
  const countedAgents = new Set();
  const sessions = sessionIds
    .map((sessionId) => loadSession(sessionId, countedIds, countedAgents))
    .sort((left, right) => left.start.localeCompare(right.start));
  const agents = sessions.flatMap((session) => session.agents).sort((left, right) => left.start.localeCompare(right.start));
  const everything = [...sessions, ...agents];
  const unknownModels = new Set(everything.flatMap((item) => [...item.usage.unknownModels]));

  console.log(`Total: ${formatTokens(sumBy(everything, (item) => item.usage.tokens))} tokens, about ${formatCost(sumBy(everything, (item) => item.usage.cost))}, ${agents.length} agents\n`);

  if (unknownModels.size > 0) {
    console.log(`No price for ${[...unknownModels].join(', ')}: the cost is too low. Add it to PRICES.\n`);
  }

  printSessions(sessions);
  printAgents(agents);
  printAgentTypes(agents);
  printErrors(sessions, agents);
  printSharedFiles(agents);
  printSkills(agents);
}

function printSessionList(text) {
  const sessions = readdirSync(logsFolder)
    .filter((name) => name.endsWith('.jsonl'))
    .map((name) => name.slice(0, -'.jsonl'.length))
    .map((sessionId) => ({ sessionId, agentFiles: listAgentFiles(sessionId) }))
    .filter(({ agentFiles }) => agentFiles.length > 0)
    .map(({ sessionId, agentFiles }) => ({ sessionId, agentFiles, records: readLog(join(logsFolder, `${sessionId}.jsonl`)) }))
    .filter(({ records }) => {
      const userTexts = getHumanMessages(records).map((message) => message.text);
      const prompts = getToolCalls(records)
        .filter((call) => call.name === 'Agent')
        .map((call) => call.input.prompt ?? '');

      return !text || [...userTexts, ...prompts].some((message) => message.includes(text));
    })
    .map(({ sessionId, agentFiles, records }) => {
      const title = records.findLast((record) => record.type === 'ai-title')?.aiTitle ?? '';
      const start = records.find((record) => record.timestamp)?.timestamp ?? '';

      return { sessionId, start, agentCount: agentFiles.length, title };
    })
    .sort((left, right) => right.start.localeCompare(left.start));

  printTable(
    ['Session', 'Start', 'Agents', 'Title'],
    sessions.slice(0, SESSIONS_LISTED).map(({ sessionId, start, agentCount, title }) => [sessionId, formatTime(start), agentCount, title]),
  );
}

function printAgentMessages(agentId) {
  const file = readdirSync(logsFolder)
    .filter((name) => !name.endsWith('.jsonl'))
    .flatMap(listAgentFiles)
    .find((candidate) => candidate.agentId === agentId);

  if (!file) {
    throw new Error(`No agent ${agentId} in ${logsFolder}`);
  }

  const records = readLog(file.path);

  for (const record of records) {
    if (record.type === 'user' && typeof record.message?.content === 'string' && !record.message.content.startsWith('<system-reminder>')) {
      console.log(`\n### Told, ${formatTime(record.timestamp)}\n\n${shortenMessage(record.message.content)}`);
    }

    for (const call of getToolCalls([record]).filter(({ name }) => name === 'SubagentHandback')) {
      console.log(`\n### Reported, ${formatTime(record.timestamp)}\n\n${shortenMessage(String(call.input.message))}`);
    }
  }

  const lastText = records.filter((record) => record.type === 'assistant').flatMap(getContentBlocks).findLast((block) => block.type === 'text');

  if (lastText) {
    console.log(`\n### Last text\n\n${shortenMessage(lastText.text)}`);
  }
}

function printUserMessages(sessionId) {
  for (const { timestamp, text } of getHumanMessages(readLog(getSessionLogPath(sessionId)))) {
    console.log(`\n### User, ${formatTime(timestamp)}\n\n${shortenMessage(text)}`);
  }
}

const [command, ...args] = process.argv.slice(2);

try {
  if (command === 'list') {
    printSessionList(args.join(' '));
  } else if (command === 'report' && args.length > 0) {
    printReport([...new Set(args)]);
  } else if (command === 'agent' && args.length === 1) {
    printAgentMessages(args[0]);
  } else if (command === 'messages' && args.length === 1) {
    printUserMessages(args[0]);
  } else {
    throw new Error('Usage: retro.mjs list [text] | report <session...> | agent <agent-id> | messages <session>');
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
