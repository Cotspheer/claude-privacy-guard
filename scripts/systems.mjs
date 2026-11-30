// Systems a call can reach, and whether it may: "systems" in the settings sets a mode per system.
//
//   "allow"   the default: the guard does not look
//   "ask"     the person is shown the call and confirms it, each time. Where no question reaches them
//             (permission modes auto, bypass, dontAsk), the call is refused.
//   "deny"    refused
//
// A system is recognised by what a call names:
//   commands  a program in command position of a shell command ("kubectl", "az monitor", "*-az*"), also behind
//             sudo, inside `bash -c "..."`, `docker exec`, `ssh host ...` and a command substitution
//   hosts     a host name in a shell command, a fetch or an MCP tool's input ("*.grafana.net", "localhost:3021")
//   tools     the name of a tool ("mcp__*postgres*")
//   patterns  regular expressions over the same text as hosts (a connection string)
//
// The check reads the call, not what a program does once it runs: a script that opens a connection by itself
// passes. What must hold whatever is tried belongs in the credentials and the network of the computer.

import { SYSTEM_MODES, cannotAsk, loadSettings } from './settings.mjs';

export const BUILT_IN = [
  {
    id: 'kubernetes',
    description: 'Kubernetes clusters',
    commands: ['kubectl', 'helm', 'helmfile', 'k9s', 'kubectx', 'kubens', 'oc', 'stern', 'flux', 'argocd', 'kustomize build', 'skaffold', 'telepresence'],
    tools: ['mcp__*kubernetes*', 'mcp__*k8s*', 'mcp__*kubectl*', 'mcp__*helm*'],
  },
  {
    id: 'azure',
    description: 'Azure (the az command line, Az PowerShell, the management API)',
    commands: ['az', 'azd', 'azcopy', '*-az*', 'connect-mggraph'],
    hosts: ['management.azure.com', 'portal.azure.com', 'graph.microsoft.com', '*.vault.azure.net', '*.blob.core.windows.net', '*.database.windows.net'],
    tools: ['mcp__*azure*'],
  },
  {
    id: 'aws',
    description: 'Amazon Web Services',
    commands: ['aws', 'sam', 'eksctl', 'copilot'],
    hosts: ['console.aws.amazon.com', '*.console.aws.amazon.com'],
    tools: ['mcp__*aws*'],
  },
  {
    id: 'gcloud',
    description: 'Google Cloud',
    commands: ['gcloud', 'gsutil', 'bq'],
    hosts: ['console.cloud.google.com'],
    tools: ['mcp__*gcloud*', 'mcp__*gcp*', 'mcp__*bigquery*'],
  },
  {
    id: 'databases',
    description: 'databases of any kind, by their client programs, connection strings and tools',
    commands: [
      'psql', 'pg_dump', 'pg_dumpall', 'pg_restore', 'pgcli', 'sqlcmd', 'bcp', 'invoke-sqlcmd', 'mysql', 'mysqldump', 'mysqlsh', 'mariadb', 'mariadb-dump', 'mycli',
      'mongosh', 'mongo', 'mongodump', 'mongoexport', 'mongorestore', 'redis-cli', 'valkey-cli', 'sqlite3', 'duckdb', 'clickhouse-client', 'clickhouse client', 'clickhouse-local',
      'cqlsh', 'sqlplus', 'influx', 'usql', 'litecli', 'cockroach sql', 'dotnet ef database', 'dotnet-ef database',
    ],
    hosts: ['*.database.windows.net', '*.postgres.database.azure.com', '*.rds.amazonaws.com', '*.mongodb.net', '*.supabase.co'],
    tools: ['mcp__*postgres*', 'mcp__*mysql*', 'mcp__*sqlite*', 'mcp__*mssql*', 'mcp__*sql-server*', 'mcp__*sqlserver*', 'mcp__*mongo*', 'mcp__*redis*', 'mcp__*clickhouse*', 'mcp__*supabase*', 'mcp__*snowflake*', 'mcp__*database*', 'mcp__*dbhub*'],
    patterns: [
      { pattern: '\\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\\+srv)?|rediss?|sqlserver|mssql|clickhouse|cockroachdb|cassandra|neo4j|couchbase)://', flags: 'i' },
      { pattern: '\\bjdbc:[a-z0-9]{2,20}:', flags: 'i' },
      { pattern: '\\b(?:server|data source|host)\\s*=\\s*[^;"\'\\s]{1,200}\\s*;[^"\'\\n]{0,300}\\b(?:database|initial catalog|user id|uid|password|pwd)\\s*=', flags: 'i' },
      { pattern: '\\b(?:Sql|Npgsql|MySql|Oracle|Odbc|OleDb)Connection\\b' },
    ],
  },
  {
    id: 'monitoring',
    description: 'logs, metrics and traces: Grafana, Loki, Prometheus, Application Insights, Log Analytics, Datadog',
    commands: ['logcli', 'promtool', 'amtool', 'grafana-cli', 'az monitor', 'az webapp log', 'kubectl logs', 'datadog-ci', 'dog', 'sentry-cli'],
    hosts: [
      '*.grafana.net', 'api.applicationinsights.io', 'api.loganalytics.io', 'api.loganalytics.azure.com', '*.applicationinsights.azure.com', '*.monitor.azure.com',
      'api.datadoghq.com', 'api.datadoghq.eu', 'app.datadoghq.com', 'app.datadoghq.eu', 'api.newrelic.com', '*.splunkcloud.com',
    ],
    tools: ['mcp__*grafana*', 'mcp__*loki*', 'mcp__*prometheus*', 'mcp__*datadog*', 'mcp__*sentry*', 'mcp__*newrelic*', 'mcp__*appinsights*', 'mcp__*app-insights*', 'mcp__*azure-monitor*', 'mcp__*pagerduty*'],
    patterns: [{ pattern: '/loki/api/v1/|/api/ds/query\\b|/api/datasources/|/api/v1/query(?:_range)?\\b', flags: 'i' }],
  },
  {
    id: 'remote',
    description: 'other computers, by a remote shell or a file copy',
    commands: ['ssh', 'scp', 'sftp', 'mosh', 'plink', 'pscp', 'telnet', 'winrs', 'enter-pssession', 'new-pssession'],
    patterns: [{ pattern: '\\binvoke-command\\b[^|;\\n]{0,300}-computername\\b', flags: 'i' }],
  },
];

const SYSTEM_ID = /^[a-z0-9][a-z0-9-]{1,40}$/;
const strings = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === 'string' && item.trim()) : []);

/** A system of the person's own, checked. Throws with the reason when it is not usable. */
export function customSystem(spec) {
  if (!spec || typeof spec !== 'object') throw new Error('a system is an object');
  if (!SYSTEM_ID.test(spec.id ?? '')) throw new Error('"id" is 2 to 41 lower-case letters, digits and hyphens');
  const system = {
    id: spec.id,
    description: typeof spec.description === 'string' ? spec.description : '',
    commands: strings(spec.commands),
    hosts: strings(spec.hosts),
    tools: strings(spec.tools),
    patterns: (Array.isArray(spec.patterns) ? spec.patterns : []).map((entry) => (typeof entry === 'string' ? { pattern: entry } : entry)),
    custom: true,
  };
  for (const entry of system.patterns) {
    if (!entry || typeof entry.pattern !== 'string') throw new Error('each of "patterns" is a regular expression, or { "pattern", "flags" }');
    new RegExp(entry.pattern, entry.flags ?? '');
  }
  for (const host of system.hosts) if (!/^[a-z0-9*.-]+(?::\d{1,5})?$/i.test(host)) throw new Error(`"${host}" is no host name (give it without "https://" and without a path)`);
  if (system.commands.length + system.hosts.length + system.tools.length + system.patterns.length === 0) throw new Error('name at least one of "commands", "hosts", "tools", "patterns"');
  return system;
}

/** Every system the guard knows: the built-in ones and the person's and the organisation's own. */
export function allSystems() {
  const own = [];
  for (const spec of loadSettings().customSystems) {
    try {
      own.push(customSystem(spec));
    } catch {
      // A system that does not hold is left out; `rules.mjs systems` names it.
    }
  }
  const taken = new Set(own.map((system) => system.id));
  return [...BUILT_IN.filter((system) => !taken.has(system.id)), ...own];
}

/** The mode a system is in. */
export function modeOf(id) {
  return loadSettings().systems[id] ?? 'allow';
}

// --- reading a shell command --------------------------------------------------------------------------------

/** Programs that run the command that follows them. */
const WRAPPERS = new Set(['sudo', 'doas', 'env', 'time', 'timeout', 'nohup', 'nice', 'command', 'exec', 'winpty', 'stdbuf']);
/** Their options that are followed by a value ("sudo -u postgres psql"). */
const WRAPPER_VALUES = { sudo: /^-[ugUhpCDRT]$/, doas: /^-[uC]$/, env: /^-[uCS]$/, nice: /^-n$/, timeout: /^-[sk]$/, stdbuf: /^-[ioe]$/ };
/** Programs that take a command as text or run one elsewhere: every word behind them may be a program. */
const CARRIERS = new Set(['bash', 'sh', 'zsh', 'dash', 'fish', 'pwsh', 'powershell', 'cmd', 'wsl', 'ssh', 'xargs', 'watch', 'find', 'parallel', 'iex', 'invoke-expression', 'start-process', 'start', 'invoke-command']);
const CONTAINERS = new Set(['docker', 'podman', 'nerdctl', 'kubectl', 'oc']);

const programName = (word) =>
  word
    .replace(/^["']|["']$/g, '')
    .replace(/\\/g, '/')
    .split('/')
    .pop()
    .toLowerCase()
    .replace(/\.(?:exe|cmd|bat|ps1|sh)$/, '');

/** The command cut into its commands, each a list of words; what stands in quotes stays one word. */
function segments(command) {
  const found = [];
  let rest = command;
  // A command substitution is a command of its own.
  for (let round = 0; round < 6; round++) {
    const before = rest;
    rest = rest.replace(/\$\(([^()]*)\)|`([^`]*)`/g, (_, dollar, tick) => {
      found.push(...segments(dollar ?? tick ?? ''));
      return ' ';
    });
    if (rest === before) break;
  }
  let words = [];
  let word = '';
  let quote = '';
  let quoted = false;
  const endWord = () => {
    if (word || quoted) words.push({ text: word, quoted });
    word = '';
    quoted = false;
  };
  const endSegment = () => {
    endWord();
    if (words.length) found.push(words);
    words = [];
  };
  for (const char of rest) {
    if (quote) {
      if (char === quote) quote = '';
      else word += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      quoted = true;
    } else if (/\s/.test(char) && char !== '\n') endWord();
    else if ('|;&\n(){}'.includes(char)) endSegment();
    else word += char;
  }
  endSegment();
  return found;
}

/** The programs a shell command runs, each with the words that follow it: [{ name, words }]. */
export function programsIn(command) {
  const programs = [];
  const scan = (words) => {
    let at = 0;
    while (at < words.length) {
      const text = words[at].text;
      if (/^[A-Za-z_]\w*=/.test(text) && !words[at].quoted) at++;
      else if (WRAPPERS.has(programName(text))) {
        const takesValue = WRAPPER_VALUES[programName(text)];
        at++;
        while (at < words.length && /^(?:-|\d+[smhd]?$)/.test(words[at].text)) at += takesValue?.test(words[at].text) ? 2 : 1;
      } else break;
    }
    if (at >= words.length) return;
    const name = programName(words[at].text);
    const after = words.slice(at + 1);
    programs.push({ name, words: after.filter((word) => !word.text.startsWith('-')).map((word) => word.text.toLowerCase()) });
    const carries = CARRIERS.has(name) || (CONTAINERS.has(name) && after.some((word) => word.text === 'exec'));
    if (!carries) return;
    for (let i = 0; i < after.length; i++) {
      // Text in quotes is a command line of its own; a bare word may be the program a carrier starts.
      if (after[i].quoted) for (const inner of segments(after[i].text)) scan(inner);
      else if (!after[i].text.startsWith('-')) programs.push({ name: programName(after[i].text), words: after.slice(i + 1).filter((word) => !word.text.startsWith('-')).map((word) => word.text.toLowerCase()) });
    }
  };
  // The body of a here-document is text for the program that reads it (a file being written, a script for an
  // interpreter), unless a shell reads it.
  const withoutBodies = command.replace(/^([^\n]*)<<-?\s*(["']?)([A-Za-z_]\w*)\2([^\n]*)\n[\s\S]*?\n[ \t]*\3[ \t]*(?=\n|$)/gm, (all, before, _quote, _word, after) =>
    /(?:^|[\s|;&/\\])(?:bash|sh|zsh|dash|ssh|pwsh|powershell|wsl)(?:\.exe)?(?=\s|$)/i.test(before) ? all : `${before} ${after}`,
  );
  for (const words of segments(withoutBodies)) scan(words);
  return programs;
}

const globPattern = (glob, any) => new RegExp(`^${glob.toLowerCase().replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, any).replace(/\?/g, '.')}$`);

/** Whether a command entry ("kubectl", "az monitor", "*-az*") names one of the programs. */
function runs(entry, programs) {
  const [first, ...more] = entry.toLowerCase().trim().split(/\s+/);
  const pattern = globPattern(first, '.*');
  return programs.some((program) => {
    if (!pattern.test(program.name)) return false;
    let from = 0;
    return more.every((word) => {
      const at = program.words.indexOf(word, from);
      from = at + 1;
      return at >= 0;
    });
  });
}

/** A host entry as a pattern over text: "*.grafana.net" with any port, "localhost:3021" with that one. */
function hostPattern(entry) {
  const [host, port] = entry.toLowerCase().split(':');
  const body = host.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[a-z0-9.-]*');
  return new RegExp(`(?<![a-z0-9.-])${body}${port ? `:${port}(?!\\d)` : '(?![a-z0-9-]|\\.[a-z0-9])'}`);
}

const asText = (value) => (typeof value === 'string' ? value : (JSON.stringify(value) ?? ''));

/** The systems a call reaches, whatever their mode: [{ id, by }], `by` saying what gave it away. */
export function systemsIn(tool, input, systems = allSystems()) {
  const shell = tool === 'Bash' || tool === 'PowerShell';
  const command = shell ? asText(input?.command ?? '') : '';
  // Hosts and connection strings count where a call can reach them: a shell command, a fetch, an MCP tool.
  const reaching = shell ? command : tool === 'WebFetch' || String(tool).startsWith('mcp__') ? asText(input ?? '') : '';
  const lower = reaching.toLowerCase();
  const programs = shell ? programsIn(command) : [];
  const found = [];
  for (const system of systems) {
    let by;
    const toolGlob = (system.tools ?? []).find((glob) => globPattern(glob, '.*').test(String(tool).toLowerCase()));
    if (toolGlob) by = `the tool ${tool}`;
    const entry = !by && (system.commands ?? []).find((candidate) => runs(candidate, programs));
    if (entry) by = `the command ${entry}`;
    const host = !by && reaching && (system.hosts ?? []).find((candidate) => hostPattern(candidate).test(lower));
    if (host) by = `the host ${host}`;
    if (!by && reaching && (system.patterns ?? []).some(({ pattern, flags }) => new RegExp(pattern, flags ?? '').test(reaching))) by = system.id === 'databases' ? 'a connection string' : 'one of its patterns';
    if (by) found.push({ id: system.id, description: system.description, by });
  }
  return found;
}

/** What to do with a call that reaches a system: { deny: reason }, { ask: reason } or nothing. */
export function systemDecision(payload) {
  const settings = loadSettings();
  if (Object.values(settings.systems).every((mode) => mode === 'allow')) return undefined;
  const found = systemsIn(payload.tool_name, payload.tool_input)
    .map((system) => ({ ...system, mode: modeOf(system.id) }))
    .filter((system) => system.mode !== 'allow')
    .sort((a, b) => SYSTEM_MODES.indexOf(b.mode) - SYSTEM_MODES.indexOf(a.mode));
  if (found.length === 0) return undefined;
  const named = found.map((system) => `"${system.id}" (${system.by})`).join(', ');
  const strictest = found[0].mode;
  if (strictest === 'deny') {
    return {
      deny:
        `privacy-guard: this ${payload.tool_name} call reaches the system ${named}, which the user closed to Claude. ` +
        'Do not reach it another way (a script, another tool, another spelling). If the task needs it, say so and let the user run the step or change the setting themselves.',
    };
  }
  if (cannotAsk(payload.permission_mode)) {
    return {
      deny:
        `privacy-guard: this ${payload.tool_name} call reaches the system ${named}, and the user confirms every call to it. ` +
        `This session runs in the permission mode "${payload.permission_mode}", where a question does not reach them. ` +
        'Say what you want to run and why, and let the user run it or switch to the default permission mode. Do not reach the system another way.',
    };
  }
  return { ask: `privacy-guard: Claude wants to reach the system ${named}. Allow it only if you asked for work on this system; the approval is for this one call.` };
}
