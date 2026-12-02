---
name: rules
description: Manage the privacy guard's rules for secrets and personal data. Switches rules on and off (IBAN, Swiss AHV number, payment card, phone number, US social security number), allows single values or files a rule is wrong about, and builds a new rule from the user's description of what to protect (a matter number, a customer id, a patient number, an internal token format), tests it and checks against the user's own session history whether it would get in their way. Also closes files and folders to Claude by glob, and sets which systems Claude may reach (Kubernetes, Azure, AWS, databases, monitoring, remote shells, systems of the user's own): open, confirmed call by call, or refused. Pauses a rule for a step that needs a hidden value (a token for an upload or an API call) and switches it back on. Use when a task of yours needs a value the guard hid, when the user wants to protect a kind of value, asks which rules exist or why a value was hidden or a call refused, wants to stop a false alarm, wants Claude kept out of a folder, a file, a command line tool, a database, a cluster or another system, or sets rules up for a team or an organisation.
---

# Rules for secrets and personal data

Everything goes through the script `rules.mjs` in this skill's folder (`${CLAUDE_SKILL_DIR}/rules.mjs`), run with
Node. It is the one place that writes the guard's settings (`privacy-guard.json` in the Claude config folder).
Do not edit that file yourself.

| Task | Command |
|---|---|
| What is on, what is allowed | `node rules.mjs status` |
| Every rule's id | `node rules.mjs list` or `list stripe` |
| Switch personal data rules on | `node rules.mjs enable iban ch-ahv-number` (`personal` for all five) |
| Switch a rule off | `node rules.mjs disable phone-number` |
| Switch a rule off for one step | `node rules.mjs pause json-web-token --minutes 15`; it is on again by itself |
| End a pause now | `node rules.mjs resume` (every pause) or `resume json-web-token` |
| A value no rule should report | `node rules.mjs allow value "CH93 0076 2011 6238 5295 7"` |
| A kind of value no rule should report | `node rules.mjs allow pattern "TEST-[0-9]{6}"` |
| A file the credential guard leaves alone | `node rules.mjs allow file ".env.test"` |
| Take an allowance back | `node rules.mjs unallow value|pattern|file "<entry>"` |
| How images and PDFs are handled | `node rules.mjs pictures off` or `pictures images off`, `pictures documents confirm` |
| A folder whose pictures pass in "strict" and "confirm" | `node rules.mjs allow folder "<folder>"` |
| Close files and folders to Claude | `node rules.mjs block "E:/Clients/**" "*.kdbx" secrets` |
| Open one again | `node rules.mjs unblock "<glob>"` |
| The systems and their modes | `node rules.mjs systems`, details: `systems databases` |
| Set a system's mode | `node rules.mjs system kubernetes ask` (`allow`, `ask`, `deny`; `all` for every system) |
| A system of the user's own | `node rules.mjs system add <system.json>`, `system remove <id>` |
| Which systems a command reaches | `node rules.mjs system test "<command>"` |
| How often each system was reached | `node rules.mjs system check` |
| Let Claude draft feedback reports, or not | `node rules.mjs feedback allow`, `feedback deny` (the default) |
| A rule of the user's own | `node rules.mjs add <rule.json>` |
| Take such a rule out | `node rules.mjs remove <id>` |
| Which rules find something in a text | `node rules.mjs test "<text>"` |
| Would a rule get in the way | `node rules.mjs check <id>` |

What tightens the guard runs at once: `enable`, `add`, `block`, `system <id> ask` or `deny`, `system add`, `feedback deny`, `resume`.
What loosens it brings up a question to the user, by design: `disable`, `pause`, `allow`, `remove`, `pictures`,
`unblock`, `system <id> allow`, `system remove`, `feedback allow`. Say before you run one of those what it does and why; in a permission mode
where no question reaches the user it is refused, and then you give them the command to run themselves, in a
message of its own with the command alone in a code block.

## Offering the rules

When the user asks what the guard can protect, run `status` and tell them in plain words:

- Secrets are on without a choice.
- Personal data is off until they switch it on. Name the five rules and what each costs: `iban`,
  `ch-ahv-number` and `payment-card` are validated by checksum and are rarely wrong; `phone-number` gets in the
  way where contact data is the work itself; `us-ssn` is only of use with US records.
- A kind of value of their own (a matter number, a customer id) can become a rule: see below.

Ask which ones they want, one question, then run `enable`, then `check` on each rule you switched on, and
report as described under "After every enable and add".

## A new rule from a description

A rule is data: a pattern, and optionally a checksum. It holds no code. Build it in this order.

1. **Ask what the value looks like**, not for real values. You need: what it is called, how it is written
   (letters, digits, separators, length), whether it carries a check digit, and what stands near it in text
   ("Matter no.", "Kundennummer"). Ask for two or three made-up examples in the real format, and for
   look-alikes that must not match (an invoice number of a similar shape, a date, a phone number).
   If the user pastes real values, use them for the pattern only where they are clearly not sensitive;
   otherwise make up values of the same shape and say so.
2. **Decide the kind**: `personal` for something that identifies a person or a client, `secret` for a
   credential. The kind only sets what a hidden value reads as.
3. **Write the pattern** as a JavaScript regular expression:
   - Anchor it with what cannot stand next to the value: `(?<![A-Za-z0-9])` in front, `(?![A-Za-z0-9])` behind.
     `\b` is fine where the value begins and ends with a letter or digit.
   - Bound every repetition (`{4}`, `{1,40}`), never `+` or `*` on a wide class. The script refuses a pattern
     that crawls on long input.
   - Allow the separators people really type (space, hyphen, dot) and nothing more.
   - Use `"flags": "i"` when case varies.
   - If only part of the match is the value ("Matter no. 12345": the number, not the words), put that part in
     a group and name it with `"group": 1`. The words in front then stay readable and make the rule precise.
   - `"keywords"` (lower case) are words of which one has to stand somewhere in the text before the pattern
     is tried at all. Use them when the pattern needs a word in front anyway. They keep the guard fast.
   - `"check"` names a checksum the value has to pass: `luhn` (card numbers and many customer numbers),
     `iban`, `ean13` (the Swiss AHV number and product codes). Ask the user whether their number has a check
     digit before you guess one.
4. **Write the rule file** with the Write tool into a temporary folder, with the examples:

   ```json
   {
     "id": "matter-number",
     "kind": "personal",
     "pattern": "(?<![A-Za-z0-9])M-\\d{4}-\\d{5}(?![A-Za-z0-9])",
     "flags": "i",
     "keywords": ["m-"],
     "description": "matter numbers, M-year-five digits",
     "match": ["M-2026-00417", "m-2025-10003"],
     "noMatch": ["M-26-417", "TM-2026-004171", "2026-00417"]
   }
   ```

5. **Run `add <rule.json>`.** It compiles the pattern, tries the examples and the look-alikes, times the
   pattern on long input and only then stores the rule. If it refuses, read the reason, change the pattern and
   run it again; do not weaken `noMatch` to get through. Delete the rule file afterwards.
6. **Run `check <id>`** and report, see below.
7. **Show the user the rule** in one or two sentences of plain words ("M, a year, five digits, with hyphens,
   upper or lower case"), with what it does not catch (the number written without hyphens, a number read out
   in words).

A value with no shape of its own (a surname, a project name) is no case for a rule. Those go on the list of
confidential terms: the `terms` skill.

## After every enable and add: check, and tell the user

`check <id>` replays the rule against the user's stored sessions of the last 30 days: the calls that left the
computer, their own messages and what tools returned. It prints a verdict per rule and, as a sample, the text
around a find with the value itself left out. Tell the user the result in plain words:

- **"LIKELY IN THE WAY"**: say so first, with the numbers and the sample ("it would have hidden 4,200 values
  in 310 of your tool results, for example in lines like `order_id: [...]`"). The pattern is too wide: tighten
  it (a word in front, a checksum, a fixed prefix) and add it again under the same id, which replaces it. Do
  not leave such a rule on without the user's explicit word.
- **"MAY BE IN THE WAY"**: say what was found and let them decide. A find in their history can also be exactly
  what the rule is for.
- **"no sign of trouble"**: say that this holds for their history, not for the future.

Say where the rule applies from now on: tool calls that leave the computer, tool output, their messages,
attached and pasted files, and the text read from pictures, PDFs and Office documents.

## Images and PDFs

Before Claude opens an image or a PDF, the guard reads its text on this computer and refuses the file when
it holds an address, a secret, personal data or a term kept from Claude. That is set for all files or apart
for two kinds: `images` (screenshots, photos, scans) and `documents` (PDFs, and Office files pasted into a
message). The modes: `check` (the default and the recommendation for both kinds), `confirm` (the check, and a
question before every file), `strict` (none are opened), `off` (they pass unread).

When the user says the check gets in their way, for example because they show you screenshots of their own
app all day and those hold test addresses:

1. If it is a few known values, allow those (`allow value`) and keep the check.
2. Otherwise switch the check off for that kind only: `pictures images off`. Say what that means: a
   screenshot with an address, a key or a client name in it reaches you as it is, and nothing can take it
   back out of the conversation.
3. `status` shows what is set. `pictures check` puts both kinds back to the default.

A session is told at its start how files are handled, so a change reaches a running session's hooks at once
and its instructions with the next session.

## Files and folders closed to Claude

`block` takes globs. Turn what the user describes into the narrowest glob that covers it:

| The user says | Glob |
|---|---|
| "my client folder on E:" | `E:/Clients/**` |
| "anything in a folder called secrets" | `secrets` |
| "password databases" | `*.kdbx` |
| "the contracts folder of every client" | `clients/*/contracts` |
| "spreadsheets in any hr folder" | `**/hr/*.xlsx` |
| "my documents" | `~/Documents/**` |

A name without `/` holds wherever it lies. `*` stays inside one name, `**` crosses folders, `?` is one
character, `~` is the home folder. A folder closes everything below it. Case is ignored.

After `block`, tell the user what it does: a call that opens, searches, lists or changes such a path is
refused, a shell command that names one too, and a search over a folder above leaves its lines out. And what
it does not: the file's name still shows in a plain listing, and a program you write and run could read it.
If a refusal then gets in the way of ordinary work (a glob such as `config` that matches in every project),
narrow the glob: `unblock` the wide one, `block` a narrower one.

When a call of yours is refused for a blocked path, that is the guard working. Don't reach the file another
way. Tell the user which path the task needs and let them decide.

## Systems

A system is something a call can reach beyond the project: a cluster, a cloud subscription, a database, logs.
Each has a mode:

- `allow`: the guard does not look. Every system starts here.
- `ask`: the user is shown the single call and confirms it. In a permission mode where no question reaches
  them (auto, bypass, "don't ask") the call is refused in place of the question.
- `deny`: refused.

When the user wants Claude kept out of systems:

1. Run `systems` and `system check`, and tell them per system how often their sessions of the last 30 days
   reached it and by what ("databases: 234 calls, mostly psql and connection strings"). That number is how
   many questions `ask` would have meant.
2. Ask which systems to set and to what. Point out the cost before they choose: a developer who runs a local
   database all day and works in auto mode will have every `psql` refused under `databases ask`.
3. Run `system <id> ask` or `deny` for each.
4. Say what the check is: it reads the call. It sees the program a shell command runs (also inside
   `bash -c`, `docker exec`, behind `sudo`), host names, connection strings and tool names. It does not see
   what a script does once it runs. What must hold whatever is tried is the user's to set outside Claude: a
   command line that is not signed in or has a read-only account, no stored database password, a kubeconfig
   without the production cluster.

**A system of the user's own** (their Grafana, an internal admin API, a customer's host). Ask what reaches it:
a program, a host name with or without a port, an MCP tool. Write a file with the Write tool into a temporary
folder:

```json
{
  "id": "grafana-local",
  "description": "our Grafana",
  "hosts": ["localhost:3021", "grafana.example.com"],
  "commands": ["grafana-cli"],
  "tools": ["mcp__*grafana*"],
  "match": ["curl http://localhost:3021/api/search"],
  "noMatch": ["curl http://localhost:5173/"]
}
```

`commands` are program names (`*` allowed; two words such as `az monitor` mean the program with that word
behind it). `hosts` come without `https://` and without a path; `*.example.com` covers every name below.
`patterns` are regular expressions for what neither covers; bound their repetitions. `match` lists shell
commands that reach the system, `noMatch` look-alikes that must pass; both are tried and neither is stored.
Run `system add <file>`, then set the mode: a new system starts at `allow`.

When a call of yours is refused or asked for a system, that is the guard working. Don't reach the system
another way (a script, another tool, another spelling of the command). Say what you want to run and why. In a
mode where no question reaches the user, give them the command to run themselves, alone in a code block.

## The feedback tool

Claude Code has a tool, `SendFeedback`, with which Claude drafts a feedback report to Anthropic on its own. It
runs without a question to the user, the draft is queued on the computer, and a report sent from the queue
(`/feedback`) can carry the session's transcript. The guard refuses the tool unless the user opened it with
`feedback allow`. When a call of yours is refused, don't draft feedback another way; if the user asked for a
report, tell them how to open the tool.

Claude Code's own switch takes the tool away altogether: `"feedbackDrafts": "off"` in `settings.json`. The
guard's telemetry settings files carry it, next to `DISABLE_FEEDBACK_COMMAND`, which takes the `/feedback`
command away. `status` says whether the profile's `settings.json` has both, and names what is missing.

## A task needs a value the guard hides

A token for an upload, a key for one API call: the tool's output came back with a placeholder, and the step
cannot be done without the value. Don't work around the guard, and don't stop at "do it by hand" either.

1. See whether the value can stay out of the conversation. One shell command that fetches the token and uses
   it (a variable, a pipe) never prints it, and then nothing has to change.
2. If not, give the user both ways in one message and let them choose:
   - **By hand.** The steps they take themselves, as exact as you can make them (which page, which files,
     which button).
   - **A pause.** The rule the guard's message named is switched off for the step and comes back on by itself:
     `pause <id> --minutes 15`. Say what that means: until then every value of that kind reaches you, not only
     the one you need (a paused `json-web-token` lets every such token through, from any tool).
3. For the pause, write the whole command with the script's full path, alone in a code block, and say the
   three ways to run it: you run it and the guard asks them to confirm; they run it in a terminal; or in
   Claude Code with `! ` in front. In a permission mode where no question reaches them, only the last two
   work.

   ```
   node "<this skill's folder>/rules.mjs" pause json-web-token --minutes 15
   ```

4. Once the rule is paused, do the step: fetch a fresh value if the earlier one has expired, and keep it out
   of files, commits and messages.
5. Run `resume <id>` as soon as the step is done; it needs no confirmation. Tell the user the rule is on
   again. If you forget or the session ends, the pause runs out by itself.

Pick the shortest time that covers the step; 240 minutes is the most. `disable` is for a rule the user never
wants, not for a step. A rule the organisation switched on cannot be paused.

## A false alarm

When the user says a value was hidden or a call refused wrongly: the guard's message names the rule.

1. One value, such as a documented test IBAN: `allow value "<the value>"`.
2. A kind of value, such as all test ids: `allow pattern "<pattern>"`. The pattern has to match the whole
   value.
3. The rule is of no use to them: `disable <id>`.

Prefer the narrowest of the three. Each brings up a question to the user.

## Teams and organisations

The settings file is per person and per Claude profile. For more than one person:

- **A team without central management**: the rule files are plain JSON without anything confidential in
  them. Keep them in a shared repository and let each member run `add <rule.json>`.
- **An organisation**: an administrator writes one file in the format of `privacy-guard.json`, typically with
  `enabledRules`, `customRules`, `blockedPaths`, `systems` and `customSystems`, puts it on every computer with their device management, and names it in
  the `env` of Claude Code's managed settings:
  `"env": { "PRIVACY_GUARD_ORG_SETTINGS": "C:\\ProgramData\\ClaudeCode\\privacy-guard.org.json" }`.
  An organisation that distributes its own copy of the plugin can instead put the file into the plugin's
  folder as `privacy-guard.org.json`. What that file switches on, a person's own settings cannot switch off;
  `status` marks those rules "set by the organisation", and `disable` refuses them. Its blocked paths cannot
  be opened here, and a system it sets to `ask` or `deny` can be made stricter but not opened. A person can
  still add rules, paths, systems and allowances of their own.

To write such a file for an administrator, build and test each rule with `add` on your own profile first, then
copy the stored rules from `status` into the file's `customRules` (without `match` and `noMatch`).

Say plainly what this is: the organisation's file is read by the hooks of the plugin. It binds the guard, not
the computer. Someone who can remove the plugin or change the managed settings can remove the rules too.
