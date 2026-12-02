// The guard's settings, from privacy-guard.json in the Claude config folder. Every key is optional.
//
//   pictures                 "check" | "confirm" | "strict" | "off"       see pictures.mjs; or one mode per kind
//                            of file: { "images": "off", "documents": "check" } (documents: PDFs and
//                            pasted Office files)
//   picturesAllowed          folders whose pictures pass in "strict"
//   credentialFiles          "guard" | "off"                              see credentials.mjs
//   credentialFilesAllowed   file patterns the credential guard leaves alone, such as ".env.test"
//   enabledRules             ids of rules that are off unless named here, such as "iban"
//   disabledRules            ids of rules to switch off
//   pausedRules              rules switched off until a time, after which they are on again by themselves:
//                            { "json-web-token": "2026-12-02T10:15:00.000Z" }
//   allowedValues            exact values no rule reports, such as a documented example key
//   allowedPatterns          regular expressions; a value one of them matches whole is not reported
//   customRules              rules of the person's own, see rules.mjs
//   blockedPaths             globs of files and folders Claude does not open, search or change, see paths.mjs
//   systems                  a mode per system, see systems.mjs: { "kubernetes": "ask", "databases": "deny" }
//                            ("allow": the default, "ask": the person confirms each call, "deny": refused)
//   customSystems            systems of the person's own: { id, description, commands, hosts, tools, patterns }
//   feedbackTool             "deny" | "allow"                             Claude Code's SendFeedback tool, with
//                            which Claude drafts a feedback report to Anthropic; "deny" is the default
//
// An organisation can lay a second file under the person's own: the file PRIVACY_GUARD_ORG_SETTINGS names
// (set through the `env` of managed settings), or privacy-guard.org.json in the plugin's folder (an
// organisation's own copy of the plugin). Its rules are added to the person's, and what it switches on, the
// person's file cannot switch off. Its blocked paths and systems are added too, and of two modes for one system
// the stricter one holds. The feedback tool stays closed when either file closes it.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { configDir } from './lib.mjs';

export function settingsFile() {
  return process.env.PRIVACY_GUARD_SETTINGS_FILE ?? join(configDir(), 'privacy-guard.json');
}

/** The organisation's file, or undefined where there is none. */
export function orgSettingsFile() {
  const named = process.env.PRIVACY_GUARD_ORG_SETTINGS;
  const shipped = join(dirname(fileURLToPath(import.meta.url)), '..', 'privacy-guard.org.json');
  return [named, shipped].find((file) => file && existsSync(file));
}

function read(file) {
  try {
    const settings = file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
    return settings && typeof settings === 'object' && !Array.isArray(settings) ? settings : {};
  } catch {
    return {};
  }
}

const list = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === 'string' && item) : typeof value === 'string' && value ? [value] : []);
const rules = (value) => (Array.isArray(value) ? value.filter((rule) => rule && typeof rule === 'object' && typeof rule.id === 'string' && typeof rule.pattern === 'string') : []);

const systems = (value) => (Array.isArray(value) ? value.filter((system) => system && typeof system === 'object' && typeof system.id === 'string' && system.id) : []);
const modes = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value).filter(([, mode]) => SYSTEM_MODES.includes(mode)) : []);

/** From the loosest to the strictest. */
export const SYSTEM_MODES = ['allow', 'ask', 'deny'];

const PICTURE_MODES = ['check', 'confirm', 'strict', 'off'];

/** The mode for one kind of file: the organisation's word first, then the person's, then "check". */
function pictureMode(kind, ...files) {
  for (const file of files) {
    const value = typeof file.pictures === 'string' ? file.pictures : file.pictures?.[kind];
    if (PICTURE_MODES.includes(value)) return value;
  }
  return 'check';
}

let cached;

export function loadSettings() {
  if (cached) return cached;
  const own = read(settingsFile());
  const org = read(orgSettingsFile());
  const orgRules = rules(org.customRules);
  const taken = new Set(orgRules.map((rule) => rule.id));
  // What the organisation switches on stays on: its rules and the rules it enables.
  const locked = new Set([...list(org.enabledRules), ...taken]);
  // A rule paused for a step is off until its time; the organisation's rules cannot be paused.
  const pausedRules = Object.fromEntries(
    Object.entries(own.pausedRules && typeof own.pausedRules === 'object' && !Array.isArray(own.pausedRules) ? own.pausedRules : {}).filter(
      ([id, until]) => typeof until === 'string' && Date.parse(until) > Date.now() && !locked.has(id) && !(locked.has('personal') && PERSONAL_IDS.includes(id)),
    ),
  );
  const pick = (key, values, fallback) => [org[key], own[key]].find((value) => values.includes(value)) ?? fallback;
  const orgSystems = systems(org.customSystems);
  const takenSystems = new Set(orgSystems.map((system) => system.id));
  const systemModes = Object.fromEntries(modes(org.systems));
  for (const [id, mode] of modes(own.systems)) if (SYSTEM_MODES.indexOf(mode) > SYSTEM_MODES.indexOf(systemModes[id] ?? 'allow')) systemModes[id] = mode;
  cached = {
    pictures: { images: pictureMode('images', org, own), documents: pictureMode('documents', org, own) },
    picturesAllowed: [...list(org.picturesAllowed), ...list(own.picturesAllowed)],
    credentialFiles: pick('credentialFiles', ['guard', 'off'], 'guard'),
    credentialFilesAllowed: [...list(org.credentialFilesAllowed), ...list(own.credentialFilesAllowed)],
    enabledRules: [...locked, ...list(own.enabledRules)],
    pausedRules,
    disabledRules: [...list(org.disabledRules), ...Object.keys(pausedRules), ...list(own.disabledRules).filter((id) => !locked.has(id) && !(locked.has('personal') && PERSONAL_IDS.includes(id)))],
    allowedValues: [...list(org.allowedValues), ...list(own.allowedValues)],
    allowedPatterns: [...list(org.allowedPatterns), ...list(own.allowedPatterns)],
    customRules: [...orgRules, ...rules(own.customRules).filter((rule) => !taken.has(rule.id))],
    blockedPaths: [...list(org.blockedPaths), ...list(own.blockedPaths)],
    orgBlockedPaths: list(org.blockedPaths),
    systems: systemModes,
    orgSystems: Object.fromEntries(modes(org.systems)),
    customSystems: [...orgSystems, ...systems(own.customSystems).filter((system) => !takenSystems.has(system.id))],
    orgSystemIds: takenSystems,
    feedbackTool: org.feedbackTool !== 'deny' && own.feedbackTool !== 'deny' && [org.feedbackTool, own.feedbackTool].includes('allow') ? 'allow' : 'deny',
    orgFeedbackTool: org.feedbackTool === 'deny',
    locked,
  };
  return cached;
}

/** The rules "personal" in enabledRules stands for. */
export const PERSONAL_IDS = ['iban', 'ch-ahv-number', 'payment-card', 'phone-number', 'us-ssn'];

/** Permission modes in which a question to the person is settled without showing it to them. */
export function cannotAsk(permissionMode) {
  return ['auto', 'bypassPermissions', 'dontAsk'].includes(permissionMode);
}
