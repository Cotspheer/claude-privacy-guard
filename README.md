# Claude privacy guard

Keeps email addresses, secrets and confidential names out of what Claude Code does on your behalf.

An agent knows the address of the account it runs under, and it reads others in files and command output. Left
alone it may put one into a crawler's User-Agent, a query string, a config file or a search. This repository
adds a check at each of those points. The address checks match the shape of an address, so you never give the
guard your own.

| Where | What happens |
|---|---|
| Tool calls | A hook denies any tool call whose input holds an email address. |
| Tool output | Addresses, secrets and, where you switch it on, personal data in what tools return are hidden before Claude reads it. The note Claude gets names the rule that found each one. |
| Secrets | A call that leaves the computer (web search, fetch, MCP tools, shell commands that call out) is denied when it holds one. A secret is recognised by its format (about 200 services, from the gitleaks rules), as the password inside an address such as `postgres://user:…@host`, or as a random-looking value right after a word such as `token` or `password`. Randomness alone is never enough, so commit ids, hashes and UUIDs pass. |
| Credential files | Reading or printing a file of private keys or tokens (`id_rsa`, `*.pem`, `.aws/credentials`, `.git-credentials`) is refused. A file of `NAME=value` lines (`.env`, `.npmrc`) is read with the names shown and the values hidden, and so is the output of a command that names one. A listing of the environment (`env`, `printenv`) loses the values under names that sound like a secret. |
| Personal data | Off until you switch it on, per rule: IBAN, the Swiss AHV number, payment card numbers, phone numbers, US social security numbers. Each is validated (a checksum, a numbering plan), so a row of digits alone is no match. |
| Rules of your own | A skill builds a rule from your description of a value (a matter number, a customer id), tries it on examples, and checks against your own session history whether it would get in your way. An organisation can lay its rules under everyone's. |
| Confidential terms | Your own list of names (clients, matters, projects) that such calls may never hold. A term is caught across spacing, case, accents and typing mistakes, and by sound (German and English spelling) where you mark it. You can also keep the terms out of Claude's view entirely. A skill adds terms and checks against your own session history whether one would get in your way. A team shares a list that holds keyed hashes in place of the names. |
| Prompts | A message you send with an address or a secret in it comes back unsent, with the reason and a copy of the message in which those values are replaced, ready to send. A message that attaches a file with `@` that holds one comes back too. |
| Account address | The address of the account Claude runs under is left out of the context it is given. |
| Pasted files | An image or document pasted into a message is read before the message is sent. If it holds an address, a secret or a term kept from Claude, the message comes back unsent. |
| Office files | Word, Excel, PowerPoint and OpenDocument files reach Claude as text from the guard's own reader, with the text of pictures embedded in them and the values hidden. A rule tells Claude to pass images that its own extraction tools produce through the same reader. |
| Images and PDFs | Before Claude opens one, the guard reads its text on this computer and runs the same rules over it. A file with an address, a secret, personal data or a term kept from Claude is refused, and Claude works from the text with those values hidden. The check is set for all files or apart for images and for PDFs, so that someone who works with screenshots all day can switch it off for images and keep it for documents. You can also be asked before every picture; in a permission mode where no question reaches you (auto, bypass), the picture is refused in place of the question. |
| Files and folders | Globs of your own (`E:/Clients/**`, `*.kdbx`, `secrets`) close files and folders to Claude: a call that opens, searches, lists or changes one is refused, a shell command that names one too, and a search over a folder above loses the lines that come from it. |
| Systems | Off until you set it, per system: Kubernetes, Azure, AWS, Google Cloud, databases, monitoring (Grafana, Application Insights and the like), remote shells, and systems of your own. A system is recognised by the program a shell command runs (also inside `bash -c`, `docker exec`, behind `sudo`), by host names, connection strings and MCP tool names. Set to `ask`, you confirm each single call; in a permission mode where no question reaches you, the call is refused. Set to `deny`, it is refused. A rule tells each session not to touch a customer's systems or data without your word. |
| Feedback tool | Claude Code's `SendFeedback` tool, with which Claude drafts a feedback report to Anthropic on its own, is refused. Such a report can carry the session's transcript. `node rules.mjs feedback allow` opens it. |
| Commits | A `git commit` whose changes add an address is denied. |
| The rule | Tells each session why. It comes with the plugin, through a repository, or through an organisation's managed settings, and as a skill for claude.ai, where no hook exists. |
| Audit | Lists which past sessions and which files hold an address, by mail domain only. |
| Settings | Three levels switch off Claude Code's error reports, feedback command, feedback drafts and survey, then usage metrics, then auto-updates; INSTALL.md says what each level costs. There is also a host block for the telemetry-only hosts, and a few hardening settings. |

## Install

Hand [INSTALL.md](INSTALL.md) to your Claude Code agent: "install the privacy guard from this repository,
follow INSTALL.md". It asks what to cover (this computer, a repository and its cloud sessions, a whole
organisation, claude.ai), shows each change before making it, and proves that the hooks work.

In a web chat on claude.ai, give Claude the same file. It saves the rule to memory and builds the skill for you
to upload. One setting you paste yourself, and it tells you where.

By hand, for one computer:

```
claude plugin marketplace add Cotspheer/claude-privacy-guard
claude plugin install privacy-guard@claude-privacy-guard
```

The hooks need Node 18 or newer on the PATH.

## What passes

Reserved test domains (`example.com`, `.test`, `.local` and the like), the Anthropic and GitHub noreply
addresses, retina image names, package versions and SSH remotes. Anything else you allow yourself, one line
per address or `@domain`, in `~/.claude/email-guard.allow.txt`.

## Rules and settings

Secrets and personal data are found by rules, each with an id such as `github-token`, `keyword-secret`,
`gl-stripe-access-token` or `iban`. Every message of the guard names the rule that fired. The skill `rules`
(`/privacy-guard:rules`) switches rules, allows values and adds rules of your own; what loosens the guard asks
you first. The settings live in `~/.claude/privacy-guard.json`; every key is optional:

| Key | What it does |
|---|---|
| `enabledRules` | Switches on rules that are off by default: `iban`, `ch-ahv-number`, `payment-card`, `phone-number`, `us-ssn`, or `personal` for all five |
| `disabledRules` | Switches a rule off by its id |
| `pausedRules` | Rules switched off until a time, for a step that needs a hidden value: `{ "json-web-token": "2026-12-02T10:15:00.000Z" }`. The skill writes them (`pause`, `resume`); after the time the rule is on again |
| `allowedValues` | Exact values no rule reports, such as a documented example key |
| `allowedPatterns` | Regular expressions; a value one of them matches whole is not reported |
| `customRules` | Rules of your own: an id, a kind, a pattern and optionally a checksum (`luhn`, `iban`, `ean13`). Data, no code. The skill writes them |
| `credentialFiles` | `"guard"` (default) or `"off"` |
| `credentialFilesAllowed` | File patterns the credential guard leaves alone, such as `.env.test` or `tests/fixtures/*.pem` |
| `pictures` | How images and PDFs are handled: `"check"` (default), `"confirm"`, `"strict"` or `"off"`, for all files or per kind: `{ "images": "off", "documents": "check" }` |
| `picturesAllowed` | Folders whose pictures pass in `"strict"` and `"confirm"` |
| `blockedPaths` | Globs of files and folders closed to Claude. A name without `/` holds wherever it lies (`secrets`, `*.kdbx`); `**` crosses folders; `~` is the home folder; a folder closes everything below it |
| `systems` | A mode per system: `{ "kubernetes": "ask", "databases": "deny" }`. `allow` is the default |
| `feedbackTool` | `"allow"` lets Claude use the `SendFeedback` tool. `"deny"` is the default |
| `customSystems` | Systems of your own: an id and what gives a call away: `commands`, `hosts`, `tools`, `patterns`. The skill writes them |

```json
{
  "enabledRules": ["iban", "ch-ahv-number"],
  "allowedValues": ["CH93 0076 2011 6238 5295 7"],
  "credentialFilesAllowed": [".env.test"]
}
```

An organisation lays a second file of the same format under each person's: the file that
`PRIVACY_GUARD_ORG_SETTINGS` names (set through `env` in managed settings), or `privacy-guard.org.json` in its
own copy of the plugin. What that file switches on, a person's settings cannot switch off; its blocked paths
stay blocked, and of two modes for one system the stricter one holds.
[settings/privacy-guard.org.example.json](settings/privacy-guard.org.example.json) is a starting point.

A new built-in check is one entry in the list in `scripts/rules.mjs`: an id, a pattern and, where there is one, a
checksum. It then applies everywhere the guard looks: tool calls, tool output, messages, attached and pasted
files, and the text read from pictures, PDFs and Office documents.

## What it does not do

- It does not remove the account address from the transcripts of earlier sessions, and not in cloud sessions
  or repository installs, where only the plain hooks run. On an account of a Team or Enterprise organisation
  the address also stays in the context: Claude Code's own security plugin runs first there and skips this
  step of a plugin you installed yourself.
- It checks Claude's own actions. Once a program is written, its requests are outside the guard's reach; the
  guard catches the write and the commit of that program.
- An address split into pieces or encoded in some other way passes.
- The credential guard reads a command's words; it is no shell parser. It stops Claude from printing a key file
  by accident, and a command built to get around it will. What a program prints is covered by the output mask.
- A secret without a known format and without a telling word in front of it passes. In a `.env` file its value
  is hidden all the same, because there every value is.
- The systems check reads the call, not what a program does once it runs. A script Claude writes can open a
  database connection without any command the guard knows; a client program under another name passes too.
  What must hold whatever is tried belongs outside Claude: a command line that is not signed in, a read-only
  account, no stored password, a kubeconfig without the production cluster.
- A blocked file's name still shows in a plain listing (`ls`); its content does not. A program Claude writes
  and runs can read it, and so can a command that reaches it through a variable or a link made earlier.
- A rule can be wrong about a value. The message names the rule; `allowedValues` or `disabledRules` settle it.
- A pasted file cannot be replaced by its text, only held back.
- Text recognition misses small, stylised or handwritten text. On Linux and macOS it needs `pdftotext` and
  `tesseract`; without them images and scanned PDFs open unchecked.
- Without Node the hooks cannot start, and Claude Code then lets tool calls through.
- On claude.ai nothing is blocked. The skill, the memory entry and the instructions are text Claude follows,
  and no hook enforces them.

## Layout

| Path | Content |
|---|---|
| `scripts/email-guard.mjs` | tool-call guard and commit check (PreToolUse) |
| `scripts/mask-output.mjs` | output mask (PostToolUse) |
| `scripts/prompt-check.mjs` | prompt check (UserPromptSubmit) |
| `scripts/session-rule.mjs` | puts the rule into each session's context (SessionStart) |
| `scripts/lib.mjs` | what counts as an address and which ones are allowed |
| `scripts/rules.mjs`, `data/gitleaks-rules.json` | the rules for secrets and personal data, and the rules converted from gitleaks |
| `scripts/credentials.mjs` | which files hold credentials, and how their values are hidden |
| `scripts/settings.mjs` | reads `privacy-guard.json` |
| `scripts/paths.mjs` | files and folders closed to Claude, by glob |
| `scripts/systems.mjs` | the systems a call can reach, and how a shell command is read for the programs it runs |
| `scripts/sensitive.mjs` | confidential terms, and which calls leave the computer |
| `scripts/pictures.mjs`, `office.mjs`, `read-text.ps1`, `extract-text.mjs` | the check of images and PDFs, the reader for Office files, and the text Claude gets in their place |
| `scripts/*.test.mjs` | the tests: `node --test scripts/*.test.mjs` |
| `scripts/block-telemetry-hosts.*`, `scripts/telemetry-hosts.txt` | the host block for Windows and for Linux and macOS, and the hosts it covers |
| `rules/email-address.md`, `rules/documents.md`, `rules/systems.md` | the rule, how Claude reads documents and pictures, and how it treats customer data and other people's systems |
| `skills/email-address-privacy/` | the rule as a skill, for claude.ai |
| `skills/audit/` | the audit of sessions and files, and the check of which hosts Claude contacts (`/privacy-guard:audit`) |
| `skills/rules/` | rules: switch on and off, allow values, add rules of your own, check them; close files and folders; set systems (`/privacy-guard:rules`) |
| `skills/terms/` | confidential terms: add, remove, check, share (`/privacy-guard:terms`); [SHARING.md](skills/terms/SHARING.md) explains team lists |
| `hooks/hooks.json`, `.claude-plugin/` | the plugin, its marketplace entry and its icon |
| `hooks/register.ts`, `scripts/check-media.mjs` | the hooks module: the account address left out of the context, and the check of pasted files |
| `assets/icon.svg` | the icon's source |
| `settings/` | settings to merge, the hooks for a repository, and an example for managed settings |
| `.claude/settings.json` | this repository guards itself with its own hooks, also in cloud sessions |
| `CLOUD-CHECK.md` | steps for a cloud session that show what runs there |

## Licence

Apache License 2.0, see [LICENSE](LICENSE). If you pass this software on, changed or unchanged, keep the
[NOTICE](NOTICE) file with it and say what you changed.
