#!/usr/bin/env node
// PostToolUse hook for Claude Code: hides email addresses and secrets in a tool's output before Claude reads it,
// and the user's confidential terms when their terms file says "mode: everywhere". The output of a call that
// reads a file of NAME=value lines (.env) or lists the environment is shown with the values hidden.
// What Claude never sees, it cannot pass on. The tool has already run; files and programs are untouched.
// The bytes of a picture or a PDF are left as they are: they hold no text to hide, and a placeholder written
// into them makes the file unreadable for the model. What stands in a picture is the picture check's matter.

import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hideValues, valueHiding } from './credentials.mjs';
import { PLACEHOLDER, loadAllow, mask, readHookInput } from './lib.mjs';
import { dropBlockedLines } from './paths.mjs';
import { PERSONAL_PLACEHOLDER, SECRET_PLACEHOLDER, TERM_PLACEHOLDER, loadTermLists, maskSecrets, maskTerms } from './sensitive.mjs';

const payload = await readHookInput('mask-output');
const allow = loadAllow();
const lists = loadTermLists();
const hidden = { addresses: 0, secrets: 0, personal: 0, terms: 0, values: 0, lines: 0 };
// A search or a listing over a folder above a blocked one: the lines that come from it are left out.
const searches = payload.tool_name === 'Grep' || payload.tool_name === 'Glob';
const rules = new Set();
const values = valueHiding(payload.tool_name, payload.tool_input);

function maskAll(text) {
  if (searches) {
    const open = dropBlockedLines(text, payload.tool_input?.path ?? payload.cwd);
    hidden.lines += open.count;
    text = open.text;
  }
  const lines = values ? hideValues(text, values) : { text, count: 0 };
  const secrets = maskSecrets(lines.text);
  const addresses = mask(secrets.text, allow);
  const confidential = maskTerms(addresses.text, lists, true);
  hidden.values += lines.count;
  hidden.secrets += secrets.secrets;
  hidden.personal += secrets.personal;
  for (const rule of secrets.rules) rules.add(rule);
  hidden.addresses += addresses.count;
  hidden.terms += confidential.count;
  return confidential.text;
}

/** How a JPEG, PNG, GIF, WebP or PDF file begins. */
const MEDIA_START = [/^\xff\xd8\xff/, /^\x89PNG\r\n\x1a\n/, /^GIF8[79]a/, /^RIFF[\s\S]{4}WEBP/, /^%PDF-/];

/** Whether a string is the base64 of a picture or a PDF: base64 from end to end, and the file's first bytes. */
function isMediaBytes(text) {
  if (text.length < 64 || !/^[A-Za-z0-9+/\r\n]+={0,2}\s*$/.test(text)) return false;
  const start = Buffer.from(text.slice(0, 32), 'base64').toString('latin1');
  return MEDIA_START.some((pattern) => pattern.test(start));
}

/** Whether an object is how a tool hands over a picture or a PDF: it names an image or PDF type. */
function isMedia(value) {
  return [value.type, value.media_type, value.mediaType, value.mimeType].some((type) => typeof type === 'string' && /^(?:image|document|base64|image\/[\w.+-]+|application\/pdf)$/i.test(type));
}

/** The same value with every string in it masked. The shape stays as the tool produced it. */
function walk(value) {
  if (typeof value === 'string') return maskAll(value);
  if (Array.isArray(value)) return value.map(walk);
  if (value && typeof value === 'object') {
    const media = isMedia(value);
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, media && typeof item === 'string' && (key === 'base64' || key === 'data') && isMediaBytes(item) ? item : walk(item)]));
  }
  return value;
}

const output = walk(payload.tool_response);
const parts = [
  hidden.addresses && `${hidden.addresses} email address(es) as "${PLACEHOLDER}"`,
  hidden.values && `the value of ${hidden.values} setting(s) as "${SECRET_PLACEHOLDER}" (a file of credentials or a listing of the environment: the names are shown, the values are not)`,
  hidden.secrets && `${hidden.secrets} secret(s) as "${SECRET_PLACEHOLDER}"`,
  hidden.personal && `${hidden.personal} personal data value(s) as "${PERSONAL_PLACEHOLDER}"`,
  hidden.terms && `${hidden.terms} confidential term(s) as "${TERM_PLACEHOLDER}"`,
].filter(Boolean);
const left = hidden.lines ? ` ${hidden.lines} line(s) from files and folders the user closed to Claude are left out; do not look for them another way.` : '';

// The way on when a task needs a value a rule hid: the person's choice between doing the step and a pause.
const skill = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'rules', 'rules.mjs');
const pause =
  rules.size > 0 && existsSync(skill)
    ? ' If the task cannot go on without a hidden value, first see whether one shell command can fetch and use it without printing it. If not, offer the user both ways and let them choose: ' +
      'they do that step by hand, or the rule is paused for the step with ' +
      `node "${skill.replace(/\\/g, '/')}" pause ${[...rules].join(' ')} --minutes 15 ` +
      '(run it yourself and the guard asks them to confirm; or they run it in a terminal, or in Claude Code with "! " in front). A paused rule switches itself back on; "resume" in place of "pause" does it at once, so run that when the step is done.'
    : '';

if (parts.length > 0 || left) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PostToolUse',
        updatedToolOutput: output,
        additionalContext:
          (parts.length > 0
            ? `privacy-guard: this output is shown with ${parts.join(', ')}${rules.size ? ` (rule ${[...rules].join(', ')})` : ''}. ` +
              'The file or source still holds the real values. Never write a placeholder into a file, and do not try to recover what is hidden.' +
              pause
            : 'privacy-guard:') + left,
      },
    }),
  );
}
