// Files and folders the person closed to Claude: "blockedPaths" in the settings, as globs.
//
//   secrets              a file or folder of that name, wherever it lies, and all below it
//   *.kdbx               every file of that kind
//   clients/*/contracts  that run of folders, wherever it lies
//   E:/Clients/**        a place on this computer ("~" stands for the home folder)
//   **/hr/*.xlsx         "**" crosses folders, "*" stays inside one name, "?" is one character
//
// A glob that names a folder closes everything below it. Case is ignored. A call that opens, searches, lists
// or changes such a path is refused, a shell command that names one too, and a search over a folder above
// loses the lines that come from it.

import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { loadSettings } from './settings.mjs';

const slashes = (path) => path.replace(/\\/g, '/');
const HOME = /^(?:~|\$HOME|\$\{HOME\}|\$env:USERPROFILE|%USERPROFILE%)(?=\/|$)/i;
const home = () => slashes(homedir());

/** A glob as a pattern over a whole path with "/" between its parts, in lower case. */
export function globToRegExp(glob) {
  const clean = slashes(glob.trim())
    .replace(HOME, home())
    .replace(/^\.\//, '')
    .replace(/(?:\/\*\*)?\/*$/, '')
    .toLowerCase();
  const body = clean
    .replace(/[.+^${}()|[\]]/g, '\\$&')
    .replace(/\*\*\//g, '\u0000')
    .replace(/\*\*/g, '\u0001')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/\u0000/g, '(?:.*/)?')
    .replace(/\u0001/g, '.*');
  // A place on this computer is matched from its start; anything else names a run of path parts wherever it lies.
  const rooted = /^(?:\/|[a-z]:\/)/.test(clean);
  return new RegExp(`${rooted ? '^' : '(?:^|/)'}${body}(?:/|$)`);
}

let compiled;
function globs() {
  compiled ??= loadSettings().blockedPaths.map((glob) => {
    try {
      return { glob, pattern: globToRegExp(glob) };
    } catch {
      return undefined;
    }
  }).filter(Boolean);
  return compiled;
}

/** The whole path of a file as a call names it, with "/" between its parts and in lower case. */
function whole(path, cwd) {
  let text = slashes(String(path).trim().replace(/^["']|["']$/g, '')).replace(HOME, home());
  // Git Bash writes a drive as "/e/...".
  if (process.platform === 'win32') text = text.replace(/^\/([a-zA-Z])(?=\/|$)/, '$1:');
  return slashes(resolve(cwd ?? process.cwd(), text));
}

/** The glob that closes this path, or undefined. A link is followed to where it points. */
export function blockedBy(path, cwd) {
  if (typeof path !== 'string' || !path.trim() || globs().length === 0) return undefined;
  const full = whole(path, cwd);
  const candidates = [full];
  try {
    if (existsSync(full)) candidates.push(slashes(realpathSync(full)));
  } catch {}
  for (const candidate of candidates) {
    const lower = candidate.toLowerCase();
    const hit = globs().find(({ pattern }) => pattern.test(lower));
    if (hit) return hit.glob;
  }
  return undefined;
}

/** The blocked paths a shell command names, as [{ path, glob }]. */
export function blockedInCommand(command, cwd) {
  if (typeof command !== 'string' || globs().length === 0) return [];
  const found = new Map();
  const quoted = [...command.matchAll(/(["'])(.+?)\1/g)].map((match) => match[2]);
  // Words of a sentence in quotes ("keep secrets out") are no paths; the quoted text as a whole is tried above.
  const bare = command.replace(/(["'])([^"'\n]*\s[^"'\n]*)\1/g, ' ').split(/[\s'"()<>|;&`=,]+/);
  for (const word of [...quoted, ...bare]) {
    if (!word || word.startsWith('-') || /^[a-z][a-z0-9+.-]*:\/\//i.test(word) || found.has(word)) continue;
    // A word with a path separator is taken as a path. A bare word counts when a file or folder of that name is there.
    const looksLikePath = /[\\/]/.test(word) || HOME.test(word);
    if (!looksLikePath && !existsSync(whole(word, cwd))) continue;
    const glob = blockedBy(word, cwd);
    if (glob) found.set(word, glob);
  }
  return [...found].map(([path, glob]) => ({ path, glob }));
}

/**
 * The lines of a search or a listing without the ones that come from a blocked path. A line counts when it
 * begins with a path ("path", "path:12:text", "path-12-text").
 */
export function dropBlockedLines(text, cwd) {
  if (typeof text !== 'string' || globs().length === 0) return { text, count: 0 };
  let count = 0;
  const kept = text.split('\n').filter((line) => {
    const path = /^\s*((?:[a-zA-Z]:)?[^:*?"<>|\r]+?)(?:[:-]\d+[:-].*)?\r?$/.exec(line)?.[1];
    if (!path || !/[\\/.]/.test(path) || /\s{2,}/.test(path) || !blockedBy(path, cwd)) return true;
    count++;
    return false;
  });
  return { text: count > 0 ? kept.join('\n') : text, count };
}
