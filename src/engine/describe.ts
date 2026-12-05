import { TARGET_KINDS } from './steps/target.js';
import type { StepDefinition } from './types.js';

/**
 * Plain-English sentences for steps, so people can review a script without reading YAML:
 * "Set Integration_Settings__c (org default): Endpoint__c = https://test.example.com".
 * Variables ($acct.Id) are shown as written. A step's own `name:` is shown with the sentence.
 */

const MAX_VALUE = 60;

function text(value: unknown): string {
  if (value === null || value === undefined) return 'blank';
  if (typeof value === 'string') return value.length > MAX_VALUE ? `${value.slice(0, MAX_VALUE - 3)}...` : value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  const json = JSON.stringify(value);
  return json.length > MAX_VALUE ? `${json.slice(0, MAX_VALUE - 3)}...` : json;
}

function assignments(values: unknown): string {
  if (values === null || typeof values !== 'object' || Array.isArray(values)) return text(values);
  return Object.entries(values)
    .map(([field, value]) => `${field} = ${text(value)}`)
    .join(', ');
}

function target(args: Record<string, unknown>): string {
  const kind = TARGET_KINDS.find((k) => args[k] !== undefined);
  if (!kind) return 'the element';
  const what = kind === 'selector' ? `the element ${text(args[kind])}` : `the ${kind} "${text(args[kind])}"`;
  return args.in === undefined ? what : `${what} in "${text(args.in)}"`;
}

function settingOwner(owner: unknown, name: unknown): string {
  if (name !== undefined) return `record "${text(name)}"`;
  if (owner === 'org') return 'org default';
  if (owner && typeof owner === 'object') {
    const o = owner as Record<string, unknown>;
    if (o.profile !== undefined) return `profile ${text(o.profile)}`;
    if (o.user !== undefined) return `user ${text(o.user)}`;
  }
  return text(owner);
}

function recordCheck(a: Record<string, unknown>): string {
  const which = a.id !== undefined ? `${text(a.sobject)} ${text(a.id)}` : `${text(a.sobject)} where ${text(a.where)}`;
  const parts: string[] = [];
  if (a.count !== undefined) parts.push(`${text(a.count)} found`);
  if (a.values !== undefined) parts.push(assignments(a.values));
  if (Array.isArray(a.populated)) parts.push(`${a.populated.join(', ')} filled in`);
  if (Array.isArray(a.blank)) parts.push(`${a.blank.join(', ')} blank`);
  return `Check ${which}${parts.length ? `: ${parts.join('; ')}` : ''}`;
}

type Describer = (a: Record<string, unknown>) => string;

const DESCRIBERS: Record<string, Describer> = {
  'api.create': (a) => `Create a ${text(a.sobject)}: ${assignments(a.fields)}`,
  'api.update': (a) => `Update ${text(a.sobject)} ${text(a.id)}: ${assignments(a.fields)}`,
  'api.delete': (a) => `Delete ${text(a.sobject)} ${text(a.id)}`,
  'api.query': (a) => `Look up: ${String(a.soql)}`,
  'api.track': (a) => `Find records to clean up: ${String(a.soql)}`,
  'api.upsert': (a) =>
    `Make sure the ${text(a.sobject)} with ${assignments(a.match)} exists${
      a.fields === undefined ? '' : `, with ${assignments(a.fields)}`
    }`,
  'setting.set': (a) => `Set ${text(a.setting)} (${settingOwner(a.for, a.name)}): ${assignments(a.values)}`,
  'permissionset.assign': (a) =>
    `Give ${a.user === undefined ? 'the person running this' : text(a.user)} the ${text(
      a.permissionSet
    )} permission set`,
  'assert.equals': (a) => `Check ${text(a.actual)} equals ${text(a.expected)}`,
  'assert.notEquals': (a) => `Check ${text(a.actual)} is not ${text(a.expected)}`,
  'assert.contains': (a) => `Check ${text(a.actual)} contains ${text(a.expected)}`,
  'assert.exists': (a) => `Check ${text(a.actual)} has a value`,
  'assert.record': recordCheck,
  'browser.goto': (a) => `Open ${text(a.path)}`,
  'browser.click': (a) => `Click ${target(a)}`,
  'browser.fill': (a) => `Enter "${text(a.value)}" in ${target(a)}`,
  'browser.select': (a) => `Choose "${text(a.value)}" in ${target(a)}`,
  'browser.press': (a) => `Press ${text(a.key)}`,
  'browser.expectVisible': (a) => `Check ${target(a)} is shown`,
  'browser.expectHidden': (a) => `Check ${target(a)} is not shown`,
  'browser.expectValue': (a) => `Check ${target(a)} shows "${text(a.value)}"`,
  'browser.expectText': (a) => `Check ${target(a)} contains "${text(a.contains)}"`,
  'browser.captureRecord': (a) => `Remember the record just saved as $${text(a.as)}`,
};

/** One sentence for a step. */
export function describeStep(step: StepDefinition): string {
  const describer = DESCRIBERS[step.type];
  const sentence = describer ? describer(step.args) : `${step.type} ${text(step.args)}`;
  return step.name ? `${step.name} - ${sentence}` : sentence;
}
