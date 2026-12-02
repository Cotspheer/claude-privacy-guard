// Tests of the files and folders closed to Claude, and of the systems a call may or may not reach.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { globToRegExp } from './paths.mjs';
import { BUILT_IN, programsIn, systemsIn } from './systems.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, '..', 'skills', 'rules', 'rules.mjs');

/** A profile of its own with a project folder, and a way to run the skill's script and the hooks in it. */
function profile(settings, org) {
  const dir = mkdtempSync(join(tmpdir(), 'privacy-guard-systems-'));
  const project = join(dir, 'project');
  mkdirSync(join(project, 'secrets', 'deep'), { recursive: true });
  mkdirSync(join(project, 'src'), { recursive: true });
  writeFileSync(join(project, 'secrets', 'deep', 'plan.txt'), 'x');
  writeFileSync(join(project, 'src', 'app.js'), 'x');
  writeFileSync(join(project, 'vault.kdbx'), 'x');
  const file = join(dir, 'privacy-guard.json');
  if (settings) writeFileSync(file, JSON.stringify(settings));
  const env = { ...process.env, PRIVACY_GUARD_SETTINGS_FILE: file, CLAUDE_CONFIG_DIR: dir };
  delete env.PRIVACY_GUARD_ORG_SETTINGS;
  if (org) {
    env.PRIVACY_GUARD_ORG_SETTINGS = join(dir, 'org.json');
    writeFileSync(env.PRIVACY_GUARD_ORG_SETTINGS, JSON.stringify(org));
  }
  const run = (...args) => {
    const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env });
    return { ok: result.status === 0, out: result.stdout + result.stderr };
  };
  const hook = (name, payload) => {
    const out = spawnSync(process.execPath, [join(here, name)], { input: JSON.stringify({ cwd: project, ...payload }), encoding: 'utf8', env }).stdout;
    return out ? JSON.parse(out).hookSpecificOutput : undefined;
  };
  const guard = (tool, input, mode) => {
    const out = hook('email-guard.mjs', { tool_name: tool, tool_input: input, permission_mode: mode });
    return { decision: out?.permissionDecision, reason: out?.permissionDecisionReason ?? '' };
  };
  return { dir, project, run, hook, guard, stored: () => JSON.parse(readFileSync(file, 'utf8')) };
}

test('the feedback tool is refused until the person opens it, and an organisation can keep it closed', () => {
  const closed = profile();
  assert.equal(closed.guard('SendFeedback', { title: 'x', description: 'y' }).decision, 'deny');
  assert.equal(closed.guard('SendMessage', { to: 'x', message: 'y' }).decision, undefined);
  assert.match(closed.run('status').out, /Feedback tool \(SendFeedback\): closed/);
  assert.match(closed.run('status').out, /feedback drafts ON\. To switch off there: .*"feedbackDrafts": "off"/);
  writeFileSync(join(closed.dir, 'settings.json'), JSON.stringify({ env: { DISABLE_FEEDBACK_COMMAND: '1' }, feedbackDrafts: 'off' }));
  assert.match(closed.run('status').out, /\/feedback command off, feedback drafts off$/m);
  // Opening it is the person's to confirm.
  assert.equal(closed.guard('Bash', { command: 'node skills/rules/rules.mjs feedback allow' }).decision, 'ask');
  assert.equal(closed.guard('Bash', { command: 'node skills/rules/rules.mjs feedback allow' }, 'auto').decision, 'deny');
  assert.equal(closed.guard('Bash', { command: 'node skills/rules/rules.mjs feedback deny' }).decision, undefined);
  assert.ok(closed.run('feedback', 'allow').ok);
  assert.equal(closed.stored().feedbackTool, 'allow');
  assert.equal(closed.guard('SendFeedback', { title: 'x' }).decision, undefined);
  assert.ok(closed.run('feedback', 'deny').ok);
  assert.equal(closed.guard('SendFeedback', { title: 'x' }).decision, 'deny');

  const org = profile({ feedbackTool: 'allow' }, { feedbackTool: 'deny' });
  assert.equal(org.guard('SendFeedback', { title: 'x' }).decision, 'deny');
  assert.ok(!org.run('feedback', 'allow').ok);
});

test('a rule is paused for a step and is on again by itself', () => {
  const jwt = [['ey', 'JhbGciOiJIUzI1NiJ9'].join(''), ['ey', 'JzdWIiOiIxMjM0NTY3ODkwIn0'].join(''), 'c2lnbmF0dXJlLXZhbHVl'].join('.');
  const at = profile();
  const shown = () => at.hook('mask-output.mjs', { tool_name: 'Bash', tool_input: { command: 'get-token' }, tool_response: { stdout: `token ${jwt}`, stderr: '' } });
  // Hidden, and the message says how to go on: the command with the script's path and the rule's id.
  const hidden = shown();
  assert.ok(!hidden.updatedToolOutput.stdout.includes(jwt));
  assert.match(hidden.additionalContext, /rules\.mjs" pause [a-z0-9- ]*json-web-token[a-z0-9- ]* --minutes 15/);
  // A pause is the person's to confirm, its end is not.
  assert.equal(at.guard('Bash', { command: 'node skills/rules/rules.mjs pause json-web-token --minutes 15' }).decision, 'ask');
  assert.equal(at.guard('Bash', { command: 'node skills/rules/rules.mjs pause json-web-token' }, 'auto').decision, 'deny');
  assert.equal(at.guard('Bash', { command: 'node skills/rules/rules.mjs resume json-web-token' }).decision, undefined);

  const ids = /pause ([a-z0-9- ]+) --minutes/.exec(hidden.additionalContext)[1].split(' ');
  const paused = at.run('pause', ...ids, '--minutes', '5');
  assert.ok(paused.ok, paused.out);
  assert.match(paused.out, /Paused until .*\(5 min\)/);
  assert.equal(shown(), undefined);
  assert.match(at.run('status').out, /Paused, on again by themselves: .*json-web-token \(until /);
  assert.ok(at.run('resume').ok);
  assert.equal(at.stored().pausedRules, undefined);
  assert.ok(!shown().updatedToolOutput.stdout.includes(jwt));

  // A pause whose time is over counts for nothing, and enable ends one.
  const over = profile({ pausedRules: { 'json-web-token': '2020-01-01T00:00:00.000Z' } });
  assert.ok(over.hook('mask-output.mjs', { tool_name: 'Bash', tool_response: { stdout: `token ${jwt}`, stderr: '' } }));
  assert.ok(at.run('pause', 'json-web-token').ok);
  assert.ok(at.run('enable', 'json-web-token').ok);
  assert.equal(at.stored().pausedRules, undefined);
  assert.ok(!at.run('pause', 'json-web-token', '--minutes', '900').ok);
  assert.ok(!at.run('pause', 'no-such-rule').ok);

  const org = profile(undefined, { enabledRules: ['iban'] });
  assert.ok(!org.run('pause', 'iban').ok);
});

test('a glob names a file or folder anywhere, a run of folders, or a place on the computer', () => {
  const blocks = (glob, path) => globToRegExp(glob).test(path.toLowerCase());
  assert.ok(blocks('secrets', 'e:/work/app/secrets'));
  assert.ok(blocks('secrets', 'e:/work/app/secrets/deep/plan.txt'));
  assert.ok(!blocks('secrets', 'e:/work/app/secrets.md'));
  assert.ok(!blocks('secrets', 'e:/work/app/my-secrets/a.txt'));
  assert.ok(blocks('*.kdbx', 'c:/users/x/vault.kdbx'));
  assert.ok(!blocks('*.kdbx', 'c:/users/x/vault.kdbx.txt'));
  assert.ok(blocks('clients/*/contracts', 'e:/work/clients/acme/contracts/2026.pdf'));
  assert.ok(!blocks('clients/*/contracts', 'e:/work/clients/acme/notes/contracts.md'));
  assert.ok(blocks('E:/Clients/**', 'e:/clients/acme/a.txt'));
  assert.ok(blocks('E:\\Clients', 'e:/clients'));
  assert.ok(!blocks('E:/Clients/**', 'd:/e/clients/a.txt'));
  assert.ok(blocks('**/hr/*.xlsx', 'e:/share/a/b/hr/pay.xlsx'));
  assert.ok(!blocks('**/hr/*.xlsx', 'e:/share/hr/2026/pay.xlsx'));
  assert.ok(blocks('report-202?', 'e:/x/report-2026/a'));
});

test('a call into a blocked file or folder is refused, whatever the tool', () => {
  const p = profile({ blockedPaths: ['secrets', '*.kdbx'] });
  const refused = (tool, input) => assert.equal(p.guard(tool, input).decision, 'deny', JSON.stringify(input));
  const passes = (tool, input) => assert.equal(p.guard(tool, input).decision, undefined, JSON.stringify(input));
  refused('Read', { file_path: join(p.project, 'secrets', 'deep', 'plan.txt') });
  refused('Read', { file_path: 'secrets/deep/plan.txt' });
  refused('Write', { file_path: join(p.project, 'secrets', 'new.txt'), content: 'x' });
  refused('Edit', { file_path: join(p.project, 'vault.kdbx'), old_string: 'a', new_string: 'b' });
  refused('Grep', { pattern: 'x', path: join(p.project, 'secrets') });
  refused('Glob', { pattern: 'secrets/**/*.txt' });
  refused('Bash', { command: 'cat secrets/deep/plan.txt' });
  refused('Bash', { command: 'cd secrets && ls' });
  refused('Bash', { command: 'cp "./vault.kdbx" /tmp/copy' });
  refused('PowerShell', { command: 'Get-Content .\\secrets\\deep\\plan.txt' });
  passes('Read', { file_path: join(p.project, 'src', 'app.js') });
  passes('Grep', { pattern: 'x', path: p.project });
  passes('Bash', { command: 'git log --grep vault' });
  passes('Bash', { command: 'echo "keep secrets out"' });
  passes('Write', { file_path: join(p.project, 'src', 'secrets.md'), content: 'x' });
  assert.match(p.guard('Read', { file_path: 'secrets/deep/plan.txt' }).reason, /closed to Claude/);
});

test('a search over a folder above loses the lines that come from a blocked path', () => {
  const p = profile({ blockedPaths: ['secrets'] });
  const out = p.hook('mask-output.mjs', {
    tool_name: 'Grep',
    tool_input: { pattern: 'x', path: p.project },
    tool_response: ['src/app.js:1:x', 'secrets/deep/plan.txt:1:x', `${join(p.project, 'secrets', 'deep', 'plan.txt')}:2:x`, 'src/secrets.md:4:x'].join('\n'),
  });
  assert.equal(out.updatedToolOutput, 'src/app.js:1:x\nsrc/secrets.md:4:x');
  assert.match(out.additionalContext, /2 line\(s\) from files and folders the user closed/);
  const listing = p.hook('mask-output.mjs', { tool_name: 'Glob', tool_input: { pattern: '**/*.txt' }, tool_response: { filenames: ['secrets/deep/plan.txt', 'src/app.js'] } });
  assert.deepEqual(listing.updatedToolOutput.filenames, ['', 'src/app.js']);
});

test('block and unblock keep the list; opening a path again is the person\'s to confirm', () => {
  const p = profile(undefined, { blockedPaths: ['hr'] });
  assert.match(p.run('block', 'E:/Clients/**', '*.kdbx').out, /Closed to Claude/);
  assert.deepEqual(p.stored().blockedPaths, ['E:/Clients/**', '*.kdbx']);
  assert.equal(p.run('block', '**').ok, false);
  assert.match(p.run('status').out, /closed to Claude: hr, E:\/Clients\/\*\*, \*\.kdbx/);
  assert.equal(p.run('unblock', 'hr').ok, false);
  assert.equal(p.guard('Bash', { command: 'node rules.mjs unblock "*.kdbx"' }).decision, 'ask');
  assert.equal(p.guard('Bash', { command: 'node rules.mjs unblock "*.kdbx"' }, 'auto').decision, 'deny');
  assert.equal(p.guard('Bash', { command: 'node rules.mjs block "vault.kdbx"' }).decision, undefined);
  assert.equal(p.guard('Bash', { command: 'node rules.mjs block x; cat vault.kdbx' }).decision, 'deny');
  assert.ok(p.run('unblock', '*.kdbx').ok);
  assert.deepEqual(p.stored().blockedPaths, ['E:/Clients/**']);
});

test('a program counts where a shell runs it, not where it is only mentioned', () => {
  const names = (command) => programsIn(command).map((program) => program.name);
  assert.deepEqual(names('FOO=1 sudo -u postgres psql -c "select 1"'), ['psql']);
  assert.ok(names('bash -lc "cd x && kubectl get pods"').includes('kubectl'));
  assert.ok(names('echo $(helm list) | wc -l').includes('helm'));
  assert.ok(names('& "C:\\Program Files\\Azure\\az.cmd" login').includes('az'));
  assert.ok(names('docker exec -it pg psql -U app').includes('psql'));
  assert.ok(!names('docker run -d mysql').includes('mysql'));
  assert.ok(!names('git commit -m "az and kubectl"').includes('kubectl'));
  assert.ok(!names('echo "a; kubectl x"').includes('kubectl'));
  assert.ok(!names("py - <<'EOF'\nflux = 1\nkubectl\nEOF\necho done").includes('kubectl'), 'a here-document for an interpreter is text');
  assert.ok(names("ssh host bash <<'EOF'\nkubectl get pods\nEOF").includes('kubectl'), 'a here-document for a shell is commands');

  const reached = (tool, input) => systemsIn(tool, input, BUILT_IN).map((system) => system.id);
  assert.deepEqual(reached('Bash', { command: 'kubectl logs api-1' }), ['kubernetes', 'monitoring']);
  assert.deepEqual(reached('PowerShell', { command: 'Get-AzResource | Format-Table' }), ['azure']);
  assert.deepEqual(reached('Bash', { command: 'az monitor app-insights query --app x' }), ['azure', 'monitoring']);
  assert.deepEqual(reached('Bash', { command: 'dotnet ef database update' }), ['databases']);
  assert.deepEqual(reached('Bash', { command: 'dotnet build && npm install mysql redis' }), []);
  assert.deepEqual(reached('Bash', { command: 'node tool.js --db "Server=db1;Database=crm;User Id=sa"' }), ['databases']);
  assert.deepEqual(reached('Bash', { command: 'curl -s https://team.grafana.net/api/ds/query' }), ['monitoring']);
  assert.deepEqual(reached('WebFetch', { url: 'https://api.applicationinsights.io/v1/apps/x/query' }), ['monitoring']);
  assert.deepEqual(reached('WebFetch', { url: 'https://grafana.com/docs/loki/' }), []);
  assert.deepEqual(reached('mcp__postgres__query', { sql: 'select 1' }), ['databases']);
  assert.deepEqual(reached('Write', { file_path: 'a.cs', content: 'var c = "postgres://u@h/db";' }), []);
  assert.deepEqual(reached('Bash', { command: 'timeout 30 ssh build-host uptime' }), ['remote']);
});

test('a system set to ask is a question, a refusal where no question reaches the person, and deny is refused', () => {
  const p = profile({ systems: { kubernetes: 'ask', databases: 'deny' } });
  const asked = p.guard('Bash', { command: 'kubectl get pods' });
  assert.equal(asked.decision, 'ask');
  assert.match(asked.reason, /"kubernetes" \(the command kubectl\)/);
  const auto = p.guard('Bash', { command: 'kubectl get pods' }, 'auto');
  assert.equal(auto.decision, 'deny');
  assert.match(auto.reason, /question does not reach them/);
  assert.equal(p.guard('Bash', { command: 'psql -c "select 1"' }).decision, 'deny');
  assert.equal(p.guard('mcp__postgres__query', { sql: 'select 1' }).decision, 'deny');
  assert.equal(p.guard('Bash', { command: 'kubectl exec db -- psql' }).decision, 'deny', 'the stricter of two systems holds');
  assert.equal(p.guard('Bash', { command: 'az account show' }).decision, undefined);
  assert.equal(p.guard('Bash', { command: 'grep -r kubectl docs' }).decision, undefined);
});

test('the skill sets modes, takes a system of one\'s own with examples, and cannot open what the organisation closed', () => {
  const p = profile(undefined, { systems: { databases: 'ask' } });
  assert.ok(p.run('system', 'kubernetes', 'ask').ok);
  assert.deepEqual(p.stored().systems, { kubernetes: 'ask' });
  assert.equal(p.run('system', 'databases', 'allow').ok, false);
  assert.ok(p.run('system', 'databases', 'deny').ok);
  assert.equal(p.guard('Bash', { command: 'psql' }).decision, 'deny');
  assert.match(p.run('systems').out, /deny +databases/);
  assert.match(p.run('system', 'test', 'kubectl get pods').out, /kubernetes \(the command kubectl\): ask/);

  const file = join(p.dir, 'grafana.json');
  const grafana = { id: 'grafana-local', description: 'our Grafana', hosts: ['localhost:3021'], match: ['curl http://localhost:3021/api/search'], noMatch: ['curl http://localhost:30210/x', 'curl http://localhost:5173/'] };
  writeFileSync(file, JSON.stringify(grafana));
  const added = p.run('system', 'add', file);
  assert.ok(added.ok, added.out);
  assert.deepEqual(p.stored().customSystems, [{ id: 'grafana-local', description: 'our Grafana', hosts: ['localhost:3021'] }]);
  assert.equal(p.run('system', 'add', file).ok, false, 'an id is taken once');
  assert.ok(p.run('system', 'grafana-local', 'ask').ok);
  assert.equal(p.guard('WebFetch', { url: 'http://localhost:3021/d/abc' }).decision, 'ask');
  assert.equal(p.guard('WebFetch', { url: 'http://localhost:5173/' }).decision, undefined);

  writeFileSync(file, JSON.stringify({ ...grafana, id: 'other', match: ['curl http://example.com/'] }));
  assert.match(p.run('system', 'add', file).out, /Not recognised/);
  writeFileSync(file, JSON.stringify({ id: 'kubernetes', commands: ['x'], match: ['x'] }));
  assert.equal(p.run('system', 'add', file).ok, false, 'a built-in system is not replaced');

  // Opening a system is the person's to confirm; closing one runs.
  assert.equal(p.guard('Bash', { command: 'node rules.mjs system kubernetes allow' }).decision, 'ask');
  assert.equal(p.guard('Bash', { command: 'node rules.mjs system remove grafana-local' }, 'auto').decision, 'deny');
  assert.equal(p.guard('Bash', { command: 'node rules.mjs system aws deny' }).decision, undefined);
  assert.ok(p.run('system', 'remove', 'grafana-local').ok);
  assert.deepEqual(p.stored().systems, { kubernetes: 'ask', databases: 'deny' });
});

test('system check counts from the stored sessions how often each system was reached', () => {
  const p = profile();
  mkdirSync(join(p.dir, 'projects', 'x'), { recursive: true });
  const call = (name, input) => JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { role: 'assistant', content: [{ type: 'tool_use', id: 'a', name, input }] } });
  writeFileSync(
    join(p.dir, 'projects', 'x', 'session.jsonl'),
    [call('Bash', { command: 'psql -c "select 1"' }), call('Bash', { command: 'docker exec pg psql' }), call('Bash', { command: 'npm test' }), call('WebFetch', { url: 'https://team.grafana.net/x' })].join('\n'),
  );
  const report = p.run('system', 'check').out;
  assert.match(report, /4 tool call\(s\)/);
  assert.match(report, /databases: reached by 2 call\(s\): the command psql \(2\)/);
  assert.match(report, /monitoring: reached by 1 call/);
  assert.match(report, /kubernetes: not reached/);
});

test('the session is told which systems are closed and that paths are, and always how to treat customer systems', () => {
  const said = (settings) => {
    const p = profile(settings);
    return spawnSync(process.execPath, [join(here, 'session-rule.mjs')], { input: JSON.stringify({ cwd: p.project }), encoding: 'utf8', env: { ...process.env, PRIVACY_GUARD_SETTINGS_FILE: join(p.dir, 'privacy-guard.json'), CLAUDE_CONFIG_DIR: p.dir, PRIVACY_GUARD_ORG_SETTINGS: '' } }).stdout;
  };
  const plain = said();
  assert.match(plain, /## Customer data and other people's systems/);
  assert.ok(!plain.includes('closed to you'));
  const set = said({ systems: { kubernetes: 'ask', databases: 'deny' }, blockedPaths: ['E:/Clients/Acme'] });
  assert.match(set, /kubernetes \(the user confirms each call\)/);
  assert.match(set, /databases \(closed\)/);
  assert.match(set, /1 file or folder pattern/);
  assert.ok(!set.includes('Acme'), 'the patterns themselves can be confidential');
});
