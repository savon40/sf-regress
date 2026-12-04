import { z } from 'zod';
import type { FieldInfo, OrgClient, SfRecord } from '../types.js';
import { variableName } from './api.js';
import { looselyEqual } from './assert.js';
import { requireString, show, StepFailure, type StepType } from './step.js';

/*
 * assert.record - check a saved record's fields in one step:
 *
 *   - assert.record:
 *       sobject: Contact
 *       where: "AccountId = '$acct.Id'"     # or  id: $contact.Id
 *       count: 1                            # optional: exactly this many match
 *       populated: [Email, Phone, Title]    # must have a value
 *       blank: [Description]                # must be empty
 *       values: { LastName: Smith, Lead Source: Web, Account.Name: $accountName }
 *
 * Every matching record is checked and every mismatch is reported, not just the first.
 * Fields can be API names or labels; parent fields use dotted paths (Account.Name).
 */

const fieldList = z.array(z.string().min(1));

const recordArgs = z
  .strictObject({
    sobject: z.string().min(1),
    id: z.string().min(1).optional(),
    where: z.string().min(1).optional(),
    count: z.number().int().min(0).optional(),
    populated: fieldList.optional(),
    blank: fieldList.optional(),
    values: z.record(z.string(), z.unknown()).optional(),
    message: z.string().optional(),
    as: variableName.optional(),
  })
  .refine((a) => (a.id === undefined) !== (a.where === undefined), {
    message: 'needs either "id" or "where" (not both)',
  })
  .refine(
    (a) =>
      a.count !== undefined ||
      (a.populated?.length ?? 0) + (a.blank?.length ?? 0) + Object.keys(a.values ?? {}).length > 0,
    { message: 'nothing to check: add "populated", "blank", "values" or "count"' }
  );

type RecordArgs = z.infer<typeof recordArgs>;

/** One field check, with the name the test used (for messages) and the API path to read. */
type Check = { written: string; path: string } & (
  | { kind: 'populated' }
  | { kind: 'blank' }
  | { kind: 'value'; expected: unknown }
);

export const assertRecord: StepType<RecordArgs> = {
  type: 'assert.record',
  schema: recordArgs,
  storesResult: true,
  async run(args, ctx) {
    const sobject = requireString(args.sobject, 'sobject');
    if (!/^\w+$/.test(sobject)) throw new StepFailure(`sobject: ${show(sobject)} is not an object API name`);
    const checks = await buildChecks(ctx.client, sobject, args);
    const { records } = await ctx.client.query(buildQuery(sobject, args, checks));
    const target = args.id ? `${sobject} ${String(args.id)}` : `${sobject} where ${whereText(args.where)}`;

    if (args.count === undefined && records.length === 0) throw fail(args.message, `No ${target} found`);

    // One check per field per record, plus the count when there is one.
    const problems: string[] = [];
    if (args.count !== undefined && records.length !== args.count) {
      problems.push(`expected ${plural(args.count, 'matching record')}, found ${records.length}`);
    }
    for (const record of records) {
      const prefix = records.length > 1 ? `${String(record.Id)} ` : '';
      for (const check of checks) {
        const problem = checkField(check, readField(record, check.path));
        if (problem) problems.push(`${prefix}${check.written}: ${problem}`);
      }
    }
    const total = checks.length * records.length + (args.count === undefined ? 0 : 1);

    if (problems.length > 0) {
      const head = `${target}: ${problems.length} of ${plural(total, 'check')} failed`;
      throw fail(args.message, [head, ...problems.map((p) => `  ${p}`)].join('\n'));
    }

    const found = records.length === 1 ? `${sobject} ${String(records[0].Id)}` : plural(records.length, sobject);
    // The newest matching record, so `as:` gives $contact.Email rather than a list.
    return { value: records[0], detail: `${found}: ${plural(total, 'check')} passed` };
  },
};

function fail(custom: string | undefined, text: string): StepFailure {
  return new StepFailure(custom ? `${custom}\n${text}` : text);
}

async function buildChecks(client: OrgClient, sobject: string, args: RecordArgs): Promise<Check[]> {
  const fields = await describe(client, sobject);
  const toPath = (written: string): string => (fields ? fieldPath(written, sobject, fields) : written);
  return [
    ...(args.populated ?? []).map((written): Check => ({ written, path: toPath(written), kind: 'populated' })),
    ...(args.blank ?? []).map((written): Check => ({ written, path: toPath(written), kind: 'blank' })),
    ...Object.entries(args.values ?? {}).map(
      ([written, expected]): Check => ({ written, path: toPath(written), kind: 'value', expected })
    ),
  ];
}

async function describe(client: OrgClient, sobject: string): Promise<FieldInfo[] | undefined> {
  if (!client.describeFields) return undefined;
  try {
    return await client.describeFields(sobject);
  } catch (error) {
    throw new StepFailure(
      `Could not read the fields of ${sobject} (is the object name right?): ${(error as Error).message}`
    );
  }
}

/**
 * Turn what the test wrote into an API path: "Lead Source" -> LeadSource, "email" -> Email,
 * "account.name" -> Account.name (the first part of a parent path must be a lookup's relationship).
 */
export function fieldPath(written: string, sobject: string, fields: FieldInfo[]): string {
  const text = written.trim().replace(/\s*\*$/, '');
  const same = (a: string | null | undefined, b: string): boolean => a?.toLowerCase() === b.toLowerCase();

  if (text.includes('.')) {
    const [first, ...rest] = text.split('.');
    const lookup = fields.find((f) => same(f.relationshipName, first) || (f.relationshipName && same(f.label, first)));
    if (!lookup?.relationshipName) {
      const lookups = fields.filter((f) => f.relationshipName).map((f) => f.relationshipName as string);
      throw new StepFailure(`${sobject} has no lookup "${first}" (in "${written}")${suggest(first, lookups)}`);
    }
    return [lookup.relationshipName, ...rest].join('.');
  }

  const byName = fields.find((f) => same(f.name, text));
  if (byName) return byName.name;
  const byLabel = fields.filter((f) => same(f.label, text));
  if (byLabel.length === 1) return byLabel[0].name;
  if (byLabel.length > 1) {
    throw new StepFailure(
      `${sobject} has several fields labelled "${text}": ${byLabel.map((f) => f.name).join(', ')}. Use the API name.`
    );
  }
  const names = fields.flatMap((f) => [f.name, f.label]);
  throw new StepFailure(`${sobject} has no field "${written}"${suggest(text, names)}`);
}

/** " Did you mean Email?" for near misses (typos, missing __c). */
function suggest(text: string, candidates: string[]): string {
  const lower = text.toLowerCase();
  // A swapped pair of letters ("Emial") is two edits; allow that once a name is long enough to be distinctive.
  const allowed = lower.length < 4 ? 1 : Math.max(2, Math.floor(lower.length / 4));
  const near = [...new Set(candidates)].filter((c) => {
    const other = c.toLowerCase();
    return other === `${lower}__c` || editDistance(lower, other) <= allowed;
  });
  return near.length ? `. Did you mean ${near.slice(0, 3).join(' or ')}?` : '';
}

function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 3) return 99;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[b.length];
}

function buildQuery(sobject: string, args: RecordArgs, checks: Check[]): string {
  const seen = new Set<string>(['id']);
  const select = ['Id'];
  for (const { path } of checks) {
    if (!seen.has(path.toLowerCase())) {
      seen.add(path.toLowerCase());
      select.push(path);
    }
  }
  let where: string;
  if (args.id !== undefined) {
    const id = requireString(args.id, 'id');
    if (!/^[a-zA-Z0-9]{15}([a-zA-Z0-9]{3})?$/.test(id)) throw new StepFailure(`id: ${show(id)} is not a Salesforce Id`);
    where = `Id = '${id}'`;
  } else {
    where = whereText(args.where);
  }
  // Newest first, so `as:` stores the most recently created match.
  return `SELECT ${select.join(', ')} FROM ${sobject} WHERE ${where} ORDER BY CreatedDate DESC`;
}

/** The condition without a leading "WHERE", which people often include. */
function whereText(where: unknown): string {
  return requireString(where, 'where')
    .replace(/^\s*where\s+/i, '')
    .trim();
}

/** Read "Account.Name" from a query record, ignoring case (null if the lookup is empty). */
export function readField(record: SfRecord, path: string): unknown {
  let value: unknown = record;
  for (const part of path.split('.')) {
    if (value === null || value === undefined || typeof value !== 'object') return null;
    const obj = value as Record<string, unknown>;
    const key = Object.keys(obj).find((k) => k.toLowerCase() === part.toLowerCase());
    value = key === undefined ? undefined : obj[key];
  }
  return value;
}

const isBlank = (value: unknown): boolean => value === null || value === undefined || value === '';

/** A short problem description, or undefined when the check passes. */
function checkField(check: Check, actual: unknown): string | undefined {
  switch (check.kind) {
    case 'populated':
      return isBlank(actual) ? 'expected a value, was blank' : undefined;
    case 'blank':
      return isBlank(actual) ? undefined : `expected blank, was ${show(actual)}`;
    case 'value':
      if (looselyEqual(actual, check.expected)) return undefined;
      if (isBlank(check.expected) && isBlank(actual)) return undefined;
      return `expected ${show(check.expected)}, was ${isBlank(actual) ? 'blank' : show(actual)}`;
  }
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}
