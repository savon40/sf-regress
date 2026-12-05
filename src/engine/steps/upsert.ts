import { z } from 'zod';
import type { SfRecord } from '../types.js';
import { variableName } from './api.js';
import { looselyEqual } from './assert.js';
import { asText, requireString, show, StepFailure, type StepContext, type StepType } from './step.js';

/**
 * Steps that make the org look a certain way and are safe to run again: each reads the current
 * state first and only changes what differs, reporting "created", "updated (...)" or "unchanged".
 * They are the building blocks of tasks (deployment and sandbox refresh steps). In tests, records
 * they create are cleaned up like api.create's; updates to existing records are not undone.
 */

const values = z.record(z.string(), z.unknown());

/** A SOQL literal: quoted and escaped strings, bare numbers/booleans, null. */
export function soqlLiteral(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return `'${asText(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

function whereOf(match: Record<string, unknown>): string {
  return Object.entries(match)
    .map(([field, value]) => `${field} = ${soqlLiteral(value)}`)
    .join(' AND ');
}

const blank = (v: unknown): boolean => v === null || v === undefined || v === '';
const same = (current: unknown, wanted: unknown): boolean =>
  looselyEqual(current, wanted) || (blank(current) && blank(wanted));

export type UpsertOutcome = { id: string; action: 'created' | 'updated' | 'unchanged'; changes: string[] };

/**
 * Find the one record matching `where`, then create it (with `createWith` + `wanted`) or update
 * only the fields of `wanted` that differ.
 */
export async function upsertRecord(
  ctx: StepContext,
  sobject: string,
  where: string,
  createWith: Record<string, unknown>,
  wanted: Record<string, unknown>,
  what: string
): Promise<UpsertOutcome> {
  const fields = [...new Set(['Id', ...Object.keys(wanted)])].join(', ');
  const result = await ctx.client.query(`SELECT ${fields} FROM ${sobject} WHERE ${where} LIMIT 2`);
  if (result.records.length > 1) {
    throw new StepFailure(`${what} matches more than one ${sobject} record (WHERE ${where}) - make it more specific`);
  }
  const existing: SfRecord | undefined = result.records[0];
  if (!existing) {
    const id = await ctx.client.create(sobject, { ...createWith, ...wanted });
    ctx.cleanup.track(sobject, id);
    return { id, action: 'created', changes: [] };
  }

  const id = asText(existing.Id);
  const changed = Object.entries(wanted).filter(([field, value]) => !same(existing[field], value));
  if (changed.length === 0) return { id, action: 'unchanged', changes: [] };
  await ctx.client.update(sobject, id, Object.fromEntries(changed));
  return {
    id,
    action: 'updated',
    changes: changed.map(([field, value]) => `${field}: ${show(existing[field] ?? null)} -> ${show(value)}`),
  };
}

function describe(outcome: UpsertOutcome): string {
  return outcome.action === 'updated' ? `updated (${outcome.changes.join(', ')})` : outcome.action;
}

function asObject(value: unknown, what: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length === 0) {
    throw new StepFailure(`${what} must be a mapping of field: value, got ${show(value)}`);
  }
  return value as Record<string, unknown>;
}

// ---------------------------------------------------------------------------

const upsertArgs = z.strictObject({
  sobject: z.string().min(1),
  match: values,
  fields: values.optional(),
  as: variableName.optional(),
});

/**
 * api.upsert - make sure a record exists with these field values, e.g.
 * { sobject: Account, match: { Name: Integration Account }, fields: { Industry: Banking }.
 * Finds the record by `match` (all must equal), creates it if missing, else updates only the
 * `fields` that differ. Result: the record's Id plus match and fields.
 */
export const apiUpsert: StepType<z.infer<typeof upsertArgs>> = {
  type: 'api.upsert',
  schema: upsertArgs,
  storesResult: true,
  async run(args, ctx) {
    const sobject = requireString(args.sobject, 'sobject');
    const match = asObject(args.match, 'match');
    const wanted = args.fields === undefined ? {} : asObject(args.fields, 'fields');
    const outcome = await upsertRecord(ctx, sobject, whereOf(match), match, wanted, 'match');
    return { value: { ...match, ...wanted, Id: outcome.id }, detail: `${sobject} ${outcome.id}: ${describe(outcome)}` };
  },
};

const ownerSchema = z.union([
  z.literal('org'),
  z.strictObject({ profile: z.string().min(1) }),
  z.strictObject({ user: z.string().min(1) }),
]);

const settingArgs = z
  .strictObject({
    setting: z.string().min(1),
    for: ownerSchema.optional(),
    name: z.string().min(1).optional(),
    values,
    as: variableName.optional(),
  })
  .superRefine((value, ctx) => {
    if ((value.for === undefined) === (value.name === undefined)) {
      ctx.addIssue({
        code: 'custom',
        message:
          'use "for:" (hierarchy setting: org, { profile: ... } or { user: ... }) or "name:" (list setting), not both',
      });
    }
  });

/**
 * setting.set - set custom setting values, creating the setting record if needed.
 * Hierarchy setting: { setting: Record_Type_IDs__c, for: org, values: { Annex_E__c: $e.Id } }, where
 * `for` is org (the org default), { profile: System Administrator } or { user: jane@acme.com }.
 * List setting: { setting: Endpoints__c, name: Billing, values: { Url__c: https://... } }.
 * Only values that differ are written.
 */
export const settingSet: StepType<z.infer<typeof settingArgs>> = {
  type: 'setting.set',
  schema: settingArgs,
  storesResult: true,
  async run(args, ctx) {
    const setting = requireString(args.setting, 'setting');
    const wanted = asObject(args.values, 'values');
    let where: string;
    let createWith: Record<string, unknown>;
    let label: string;
    if (args.name !== undefined) {
      const name = requireString(args.name, 'name');
      where = `Name = ${soqlLiteral(name)}`;
      createWith = { Name: name };
      label = `"${name}"`;
    } else {
      const owner = await settingOwner(ctx, args.for as z.infer<typeof ownerSchema>);
      where = `SetupOwnerId = ${soqlLiteral(owner.id)}`;
      createWith = { SetupOwnerId: owner.id };
      label = owner.label;
    }
    const outcome = await upsertRecord(ctx, setting, where, createWith, wanted, setting);
    return { value: { ...wanted, Id: outcome.id }, detail: `${setting} (${label}): ${describe(outcome)}` };
  },
};

async function settingOwner(
  ctx: StepContext,
  owner: z.infer<typeof ownerSchema>
): Promise<{ id: string; label: string }> {
  if (owner === 'org') return { id: ctx.org.orgId, label: 'org default' };
  if ('profile' in owner) {
    const profile = await findOne(ctx, 'Profile', `Name = ${soqlLiteral(owner.profile)}`, `profile "${owner.profile}"`);
    return { id: profile, label: `profile ${owner.profile}` };
  }
  const user = await findOne(ctx, 'User', `Username = ${soqlLiteral(owner.user)}`, `user "${owner.user}"`);
  return { id: user, label: `user ${owner.user}` };
}

async function findOne(ctx: StepContext, sobject: string, where: string, what: string): Promise<string> {
  const result = await ctx.client.query(`SELECT Id FROM ${sobject} WHERE ${where} LIMIT 2`);
  if (result.records.length === 0) throw new StepFailure(`No ${what} in this org`);
  if (result.records.length > 1) throw new StepFailure(`More than one ${what} in this org`);
  return asText(result.records[0].Id);
}

const assignArgs = z.strictObject({
  permissionSet: z.string().min(1),
  user: z.string().min(1).optional(),
  as: variableName.optional(),
});

/**
 * permissionset.assign - make sure a user has a permission set, e.g.
 * { permissionSet: Finance_Approver, user: jane@acme.com }.
 * The permission set is found by API name or label; `user` is a username (default: the user
 * running the script). Does nothing if the user already has it.
 */
export const permissionSetAssign: StepType<z.infer<typeof assignArgs>> = {
  type: 'permissionset.assign',
  schema: assignArgs,
  storesResult: true,
  async run(args, ctx) {
    const name = requireString(args.permissionSet, 'permissionSet');
    const permissionSetId = await findOne(
      ctx,
      'PermissionSet',
      `Name = ${soqlLiteral(name)} OR Label = ${soqlLiteral(name)}`,
      `permission set "${name}"`
    );
    let userId = ctx.org.userId;
    let who = 'the running user';
    if (args.user !== undefined) {
      who = requireString(args.user, 'user');
      userId = await findOne(ctx, 'User', `Username = ${soqlLiteral(who)}`, `user "${who}"`);
    }
    if (!userId) throw new StepFailure('Could not tell who the running user is; add "user:" to the step');

    const existing = await ctx.client.query(
      `SELECT Id FROM PermissionSetAssignment WHERE AssigneeId = ${soqlLiteral(
        userId
      )} AND PermissionSetId = ${soqlLiteral(permissionSetId)}`
    );
    if (existing.records.length > 0) {
      const id = asText(existing.records[0].Id);
      return { value: { Id: id }, detail: `${name} -> ${who}: unchanged (already assigned)` };
    }
    const id = await ctx.client.create('PermissionSetAssignment', {
      AssigneeId: userId,
      PermissionSetId: permissionSetId,
    });
    ctx.cleanup.track('PermissionSetAssignment', id);
    return { value: { Id: id }, detail: `${name} -> ${who}: assigned` };
  },
};
