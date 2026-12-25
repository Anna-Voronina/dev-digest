// PreToolUse hook for the `researcher` agent: allows only known read-only shell commands and keeps them away from secrets.
// Exit 0 = allow (normal permission rules still apply), exit 2 = block, stderr = reason.
// Tests: node --test .claude/hooks/researcher-bash-guard.test.mjs
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

const PROJECT_ROOT = realpathSync.native(resolve(import.meta.dirname, '../..'));

const SIMPLE_COMMANDS = new Set([
  'basename', 'cat', 'cd', 'cut', 'diff', 'dirname', 'echo', 'head', 'ls', 'nl', 'pwd', 'stat', 'tail', 'tr', 'wc',
]);

const SEARCH_COMMANDS = new Set(['grep', 'egrep', 'fgrep', 'rg']);

// Search options that run other programs, load a config file or open an interactive UI.
const BLOCKED_SEARCH_OPTIONS = ['--pre', '--hostname-bin', '--filter', '--pager', '--view', '--query', '--config', '--save-config'];

// `-rm` is an alias of `-delete` in bfs, which Claude Code uses as `find` on macOS.
const BLOCKED_FIND_ACTION = /^-(exec|ok|delete|rm|fprint|fls)/;

const GIT_READ_COMMANDS = new Set([
  'blame', 'cat-file', 'describe', 'diff', 'grep', 'log', 'ls-files', 'ls-tree', 'merge-base', 'name-rev',
  'rev-list', 'rev-parse', 'shortlog', 'show', 'status',
]);

// `git branch <name>` and `git tag <name>` create refs, so only these listing flags are allowed.
const GIT_LIST_FLAG = /^(-a|-r|-v|-vv|-l|-n\d*|--all|--remotes|--list|--show-current|--(no-)?(merged|contains)(=.+)?|--sort=.+)$/;

// These flags switch git to listing and can take the commit as the next word: `git branch --contains <commit>`.
const GIT_LIST_FLAG_WITH_COMMIT = /^--(no-)?(merged|contains)$/;

const GH_READ_ACTIONS = {
  issue: new Set(['list', 'status', 'view']),
  pr: new Set(['checks', 'diff', 'list', 'status', 'view']),
  release: new Set(['list', 'view']),
  repo: new Set(['view']),
  run: new Set(['list', 'view']),
  search: new Set(['code', 'commits', 'issues', 'prs', 'repos']),
};

// These commands show names or metadata, never file contents, so they may mention secret files.
const COMMANDS_WITHOUT_CONTENT = new Set(['basename', 'cd', 'dirname', 'echo', 'find', 'gh', 'ls', 'pwd', 'stat']);

// `.env` and its variants except `.env.example`, the app's key store, and globs that could expand to them.
// Case-insensitive because the default macOS file system is.
const SECRET_FILE = /(^|[/=:])(\.env(?!\.example$)(\.[\w.-]+)?|secrets\.json)$/i;
const SECRET_FOLDER = /\.devdigest(\/(?!workspace\/)|$)/i;
const SECRET_GLOB = /(^|[/=:])\.(e(nv?)?)?[*?[]/i;

const FILE_WITH_EXTENSION = /[^/.][^/]*\.[a-z0-9]+$/i;
const EXCLUDES_ENV_FILES = /^--exclude=\*?\.env\*$/;
const INCLUDES_ONLY_EXTENSIONS = /^--include=\*\.(?!env)([a-z0-9]+|\{[a-z0-9,]+\})$/i;

const HARMLESS_REDIRECT = /2>\s*(?:\/dev\/null|&1)(?=\s|[|;]|$)/y;

class BlockedCommandError extends Error {}

function block(reason) {
  throw new BlockedCommandError(reason);
}

// Splits a command line into simple commands (arrays of words) and blocks syntax that could hide another command.
function parseCommands(commandLine) {
  const commands = [];
  let words = [];
  let word = null;
  let position = 0;

  const finishWord = () => {
    if (word !== null) {
      words.push(word);
      word = null;
    }
  };

  const finishCommand = () => {
    finishWord();

    if (words.length > 0) {
      commands.push(words);
      words = [];
    }
  };

  while (position < commandLine.length) {
    const char = commandLine[position];
    const nextChar = commandLine[position + 1];

    if (word === null) {
      HARMLESS_REDIRECT.lastIndex = position;
      const redirect = HARMLESS_REDIRECT.exec(commandLine);

      if (redirect) {
        position += redirect[0].length;
        continue;
      }

      if (char === '#') {
        block('shell comments are not allowed');
      }
    }

    if (char === "'") {
      const end = commandLine.indexOf("'", position + 1);

      if (end === -1) {
        block('unclosed quote');
      }

      word = (word ?? '') + commandLine.slice(position + 1, end);
      position = end + 1;
    } else if (char === '"') {
      const quoted = readDoubleQuoted(commandLine, position + 1);
      word = (word ?? '') + quoted.text;
      position = quoted.end;
    } else if (char === '\\') {
      if (nextChar === undefined) {
        block('trailing backslash');
      }

      if (nextChar !== '\n') {
        word = (word ?? '') + nextChar;
      }

      position += 2;
    } else if (char === ' ' || char === '\t') {
      finishWord();
      position += 1;
    } else if (char === '\n' || char === ';' || char === '|') {
      finishCommand();
      position += 1;
    } else if (char === '&' && nextChar === '&') {
      finishCommand();
      position += 2;
    } else if ('&<>(){}$`'.includes(char)) {
      block(`unquoted "${char}" is not allowed (no redirects, substitutions, subshells or background jobs)`);
    } else {
      word = (word ?? '') + char;
      position += 1;
    }
  }

  finishCommand();

  return commands;
}

function readDoubleQuoted(commandLine, start) {
  let text = '';
  let position = start;

  while (position < commandLine.length) {
    const char = commandLine[position];
    const nextChar = commandLine[position + 1];

    if (char === '"') {
      return { text, end: position + 1 };
    }

    if (char === '`' || (char === '$' && !'" |)'.includes(nextChar ?? ''))) {
      block('substitutions inside double quotes are not allowed; use single quotes for literal text');
    }

    if (char === '\\' && nextChar !== undefined && '$`"\\\n'.includes(nextChar)) {
      text += nextChar === '\n' ? '' : nextChar;
      position += 2;
    } else {
      text += char;
      position += 1;
    }
  }

  return block('unclosed quote');
}

// Many tools accept shortened long options (`--out` for `--output`), so prefixes are blocked too.
function blockLongOptions(name, args, blockedOptions) {
  for (const arg of args) {
    const option = arg.split('=')[0];
    const isLongOption = option.length > 2 && option.startsWith('--');

    const matchesBlockedOption = blockedOptions.some((blockedOption) => {
      return blockedOption.startsWith(option);
    });

    if (isLongOption && matchesBlockedOption) {
      block(`${name} ${option} is not allowed`);
    }
  }
}

function blockMatchingArgs(name, args, pattern) {
  const match = args.find((arg) => {
    return pattern.test(arg);
  });

  if (match !== undefined) {
    block(`${name} ${match} is not allowed`);
  }
}

function isSecretPath(word) {
  return [SECRET_FILE, SECRET_FOLDER, SECRET_GLOB].some((secretPattern) => {
    return secretPattern.test(word);
  });
}

function blockSecretPaths(name, words) {
  const secretPath = words.find((word) => {
    return isSecretPath(word) && !word.startsWith('--exclude');
  });

  if (secretPath !== undefined) {
    block(`${name} ${secretPath} could show secrets; if this is a search pattern, escape the dot`);
  }
}

// Follows the shell's rules for `~`, and resolves links when the path exists.
function resolvePath(path, currentFolder) {
  const expandedPath = path === '~' || path.startsWith('~/') ? join(homedir(), path.slice(1)) : path;
  const absolutePath = resolve(currentFolder, expandedPath);

  return existsSync(absolutePath) ? realpathSync.native(absolutePath) : absolutePath;
}

function isInsideProject(absolutePath) {
  const pathFromRoot = relative(PROJECT_ROOT, absolutePath);

  return pathFromRoot !== '..' && !pathFromRoot.startsWith(`..${sep}`) && !isAbsolute(pathFromRoot);
}

// Folder searches outside the project could read other secrets, such as `~/.devdigest/secrets.json`.
function blockTargetsOutsideProject(name, targets, currentFolder) {
  const searchedPaths = targets.length > 0 ? targets : ['.'];

  const outsidePath = searchedPaths.find((path) => {
    return !isInsideProject(resolvePath(path, currentFolder));
  });

  if (outsidePath !== undefined) {
    block(`${name} can search folders only inside the project, not ${outsidePath}`);
  }
}

// Returns the folder that the next commands run in.
function changeFolder(args, currentFolder) {
  const [folder = '~', ...otherArgs] = args;

  if (otherArgs.length > 0 || folder.startsWith('-')) {
    block('cd is allowed only with one folder');
  }

  const nextFolder = resolvePath(folder, currentFolder);

  // If `cd` failed, the next commands would run in a different folder than the one checked here.
  if (!existsSync(nextFolder)) {
    block(`cd ${folder} is not allowed because the folder does not exist`);
  }

  return nextFolder;
}

// Turns `--exclude <glob>` into `--exclude=<glob>` and `-g<glob>` into `-g=<glob>`, so all forms are checked the same way.
function joinFilterValues(args) {
  const joined = [];

  for (const arg of args) {
    if (['--exclude', '--include', '--glob', '-g'].includes(joined.at(-1))) {
      joined.push(`${joined.pop()}=${arg}`);
    } else if (/^-g[^=]/.test(arg)) {
      joined.push(`-g=${arg.slice(2)}`);
    } else {
      joined.push(arg);
    }
  }

  return joined;
}

// Returns what a search reads: every word that is not an option, a number or the pattern.
function getSearchTargets(args) {
  const words = args.filter((arg) => {
    return !arg.startsWith('-') && !/^\d+$/.test(arg);
  });

  const hasPatternOption = args.some((arg) => {
    return /^(-[a-zA-Z]*[ef]|--reg|--file)/.test(arg);
  });

  return hasPatternOption ? words : words.slice(1);
}

function checkSearchSecrets(name, rawArgs, currentFolder) {
  const args = joinFilterValues(rawArgs);
  const targets = getSearchTargets(args);
  const options = args.filter((arg) => {
    return arg.startsWith('-');
  });

  blockSecretPaths(name, [...options, ...targets]);

  if (name === 'rg') {
    blockTargetsOutsideProject(name, targets, currentFolder);

    // rg skips hidden files such as `.env` unless it is told not to.
    const readsHiddenFiles = options.some((option) => {
      return /^(--hid|--unr|-[a-zA-Z]*[u.])/.test(option);
    });

    const skipsEnvFiles = options.some((option) => {
      return /^(-g|--glob)=!\*?\.env\*$/.test(option);
    });

    if (readsHiddenFiles && !skipsEnvFiles) {
      block("rg with hidden files needs -g '!.env*'");
    }

    return;
  }

  // On macOS, Claude Code runs grep as ugrep, which reads the files of a folder even without `-r`.
  const isRecursive = options.some((option) => {
    return /^(-[a-zA-Z]*[rR]|-\d|-d|--rec|--deref|--dir|--depth)/.test(option);
  });

  const folderTargets = targets.filter((target) => {
    return isRecursive || !FILE_WITH_EXTENSION.test(target);
  });

  if (!isRecursive && folderTargets.length === 0) {
    return;
  }

  blockTargetsOutsideProject(name, folderTargets, currentFolder);

  const includes = options.filter((option) => {
    return option.startsWith('--include');
  });

  const hasOnlySafeIncludes = includes.length > 0 && includes.every((include) => {
    return INCLUDES_ONLY_EXTENSIONS.test(include);
  });

  const excludesEnvFiles = options.some((option) => {
    return EXCLUDES_ENV_FILES.test(option);
  });

  if (!hasOnlySafeIncludes && !excludesEnvFiles) {
    block(`${name} on a folder needs --exclude='.env*' or --include='*.<extension>'`);
  }
}

function checkGit(args) {
  let rest = args;

  while (rest[0] === '--no-pager' || rest[0] === '-C') {
    rest = rest.slice(rest[0] === '-C' ? 2 : 1);
  }

  const [subcommand, ...options] = rest;

  if (subcommand === 'branch' || subcommand === 'tag') {
    const isListing = options.every((option, index) => {
      const isCommitOfPreviousFlag = !option.startsWith('-') && GIT_LIST_FLAG_WITH_COMMIT.test(options[index - 1] ?? '');

      return isCommitOfPreviousFlag || GIT_LIST_FLAG.test(option);
    });

    if (!isListing) {
      block(`git ${subcommand} is allowed only for listing`);
    }

    return;
  }

  if (subcommand === 'remote') {
    const isListing = options.every((option) => {
      return option === '-v';
    });

    if (!isListing) {
      block('git remote is allowed only for listing');
    }

    return;
  }

  if (!GIT_READ_COMMANDS.has(subcommand)) {
    block(`git ${subcommand ?? ''} is not on the read-only list`);
  }

  blockLongOptions('git', options, ['--output', '--ext-diff', '--open-files-in-pager', '--no-index', '--untracked']);

  if (subcommand === 'grep') {
    blockMatchingArgs('git grep', options, /^-[a-zA-Z]*O/);
  }
}

function checkGh([group, action, ...options]) {
  const allowedActions = Object.hasOwn(GH_READ_ACTIONS, group ?? '') ? GH_READ_ACTIONS[group] : undefined;

  if (!allowedActions?.has(action)) {
    block(`gh ${group ?? ''} ${action ?? ''} is not on the read-only list`);
  }

  blockLongOptions('gh', options, ['--web']);
  blockMatchingArgs('gh', options, /^-w$/);
}

function checkCommand([name, ...args], currentFolder) {
  if (!COMMANDS_WITHOUT_CONTENT.has(name) && !SEARCH_COMMANDS.has(name)) {
    blockSecretPaths(name, args);
  }

  if (name === 'diff') {
    // A recursive diff prints every file in both folders, including `.env`.
    blockLongOptions(name, args, ['--recursive']);
    blockMatchingArgs(name, args, /^-[a-zA-Z]*r/);
  }

  if (SIMPLE_COMMANDS.has(name)) {
    return;
  }

  if (SEARCH_COMMANDS.has(name)) {
    blockLongOptions(name, args, BLOCKED_SEARCH_OPTIONS);
    blockMatchingArgs(name, args, /^(---|-[a-zA-Z]*Q)/);
    checkSearchSecrets(name, args, currentFolder);
  } else if (name === 'find') {
    blockMatchingArgs(name, args, BLOCKED_FIND_ACTION);
  } else if (name === 'sort') {
    blockLongOptions(name, args, ['--output', '--compress-program']);
    blockMatchingArgs(name, args, /^-[a-zA-Z]*o/);
  } else if (name === 'uniq') {
    // The second positional argument of uniq is an output file.
    blockMatchingArgs(name, args, /^[^-]/);
  } else if (name === 'git') {
    checkGit(args);
  } else if (name === 'gh') {
    checkGh(args);
  } else {
    block(`${name} is not on the read-only list`);
  }
}

try {
  const hookInput = JSON.parse(readFileSync(0, 'utf8'));
  const commandLine = hookInput.tool_input?.command;

  if (typeof commandLine !== 'string') {
    block('no command to check');
  }

  let currentFolder = hookInput.cwd ?? PROJECT_ROOT;

  for (const words of parseCommands(commandLine)) {
    checkCommand(words, currentFolder);

    if (words[0] === 'cd') {
      currentFolder = changeFolder(words.slice(1), currentFolder);
    }
  }
} catch (error) {
  const reason = error instanceof BlockedCommandError ? error.message : `guard failed: ${error.message}`;
  console.error(`Blocked by the researcher's read-only guard: ${reason}.`);
  process.exitCode = 2;
}
