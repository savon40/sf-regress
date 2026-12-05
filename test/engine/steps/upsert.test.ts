/* eslint-disable camelcase */ // Salesforce field names (Annex_E__c) in test data
import { expect } from 'chai';
import { parseTest } from '../../../src/engine/loader.js';
import { runTests } from '../../../src/engine/runner.js';
import { soqlLiteral } from '../../../src/engine/steps/upsert.js';
import type { QueryResult, SfRecord } from '../../../src/engine/types.js';
import { DEV_ORG, MockOrg } from '../mock-org.js';
import { expectFailure, harness, runStep, type Harness } from './helpers.js';

/**
 * Answers "SELECT ... FROM X WHERE a = 'b' AND c = 1 [OR ...] LIMIT n" from the mock's records,
 * enough for the upsert steps.
 */
function queryRecords(org: MockOrg): (soql: string) => QueryResult {
  return (soql) => {
    const match = /FROM\s+(\w+)\s+WHERE\s+(.+?)(?:\s+LIMIT\s+\d+)?$/i.exec(soql);
    if (!match) throw new Error(`unsupported query ${soql}`);
    const [, sobject, where] = match;
    const parseValue = (raw: string): unknown => {
      if (raw === 'null') return null;
      if (raw.startsWith("'")) return raw.slice(1, -1).replace(/\\'/g, "'");
      return raw === 'true' ? true : raw === 'false' ? false : Number(raw);
    };
    const alternatives = where.split(/\s+OR\s+/i).map((alt) =>
      alt.split(/\s+AND\s+/i).map((cond) => {
        const [field, raw] = cond.split(/\s*=\s*/);
        return { field, value: parseValue(raw) };
      })
    );
    const records: SfRecord[] = [...org.records.entries()]
      .filter(([, r]) => r.sobject === sobject)
      .map(([id, r]): SfRecord => ({ Id: id, ...r.fields }))
      .filter((r) => alternatives.some((conds) => conds.every((c) => (r[c.field] ?? null) === c.value)));
    return { totalSize: records.length, done: true, records };
  };
}

describe('task steps (safe to run again)', () => {
  let h: Harness;

  beforeEach(() => {
    h = harness();
    h.org.onQuery = queryRecords(h.org);
  });

  const seed = (sobject: string, fields: Record<string, unknown>): Promise<string> => h.org.create(sobject, fields);

  describe('api.upsert', () => {
    it('creates the record when nothing matches, and tracks it for cleanup', async () => {
      const out = await runStep(h, 'api.upsert', {
        sobject: 'Account',
        match: { Name: 'Integration' },
        fields: { Industry: 'Banking' },
        as: 'acct',
      });
      expect(out?.detail).to.match(/^Account ACC\d+: created$/);
      const created = h.org.calls.find((c) => c.op === 'create');
      expect(created?.fields).to.deep.equal({ Name: 'Integration', Industry: 'Banking' });
      expect(h.vars.get('acct')).to.include({ Name: 'Integration', Industry: 'Banking' });
      expect(h.cleanup.records()).to.have.length(1);
    });

    it('updates only the fields that differ', async () => {
      const id = await seed('Account', { Name: 'Integration', Industry: 'Retail', Rating: 'Hot' });
      const out = await runStep(h, 'api.upsert', {
        sobject: 'Account',
        match: { Name: 'Integration' },
        fields: { Industry: 'Banking', Rating: 'Hot' },
      });
      expect(out?.detail).to.equal(`Account ${id}: updated (Industry: "Retail" -> "Banking")`);
      expect(h.org.calls.find((c) => c.op === 'update')?.fields).to.deep.equal({ Industry: 'Banking' });
      expect(h.cleanup.records()).to.have.length(0);
    });

    it('does nothing when the record already has the values (blank equals null)', async () => {
      const id = await seed('Account', { Name: 'Integration', Industry: 'Banking', Site: null });
      const out = await runStep(h, 'api.upsert', {
        sobject: 'Account',
        match: { Name: 'Integration' },
        fields: { Industry: 'Banking', Site: '' },
      });
      expect(out?.detail).to.equal(`Account ${id}: unchanged`);
      expect(h.org.calls.some((c) => c.op === 'update')).to.equal(false);
    });

    it('refuses to guess when several records match', async () => {
      await seed('Account', { Name: 'Dup' });
      await seed('Account', { Name: 'Dup' });
      const message = await expectFailure(runStep(h, 'api.upsert', { sobject: 'Account', match: { Name: 'Dup' } }));
      expect(message).to.match(/matches more than one Account record \(WHERE Name = 'Dup'\)/);
    });
  });

  describe('setting.set', () => {
    it('creates the org default of a hierarchy setting', async () => {
      const out = await runStep(h, 'setting.set', {
        setting: 'Record_Type_IDs__c',
        for: 'org',
        values: { Annex_E__c: '012000000000001' },
      });
      expect(out?.detail).to.match(/^Record_Type_IDs__c \(org default\): created$/);
      expect(h.org.calls.find((c) => c.op === 'create')?.fields).to.deep.equal({
        SetupOwnerId: DEV_ORG.orgId,
        Annex_E__c: '012000000000001',
      });
    });

    it('updates a profile-level value', async () => {
      const profile = await seed('Profile', { Name: 'System Administrator' });
      await seed('Record_Type_IDs__c', { SetupOwnerId: profile, Annex_E__c: 'old' });
      const out = await runStep(h, 'setting.set', {
        setting: 'Record_Type_IDs__c',
        for: { profile: 'System Administrator' },
        values: { Annex_E__c: 'new' },
      });
      expect(out?.detail).to.equal(
        'Record_Type_IDs__c (profile System Administrator): updated (Annex_E__c: "old" -> "new")'
      );
    });

    it('sets a list setting record by name, and fails for unknown users', async () => {
      await seed('Endpoints__c', { Name: 'Billing', Url__c: 'https://billing.example.com' });
      const out = await runStep(h, 'setting.set', {
        setting: 'Endpoints__c',
        name: 'Billing',
        values: { Url__c: 'https://billing.example.com' },
      });
      expect(out?.detail).to.equal('Endpoints__c ("Billing"): unchanged');
      const message = await expectFailure(
        runStep(h, 'setting.set', { setting: 'X__c', for: { user: 'nobody@acme.com' }, values: { A__c: 1 } })
      );
      expect(message).to.equal('No user "nobody@acme.com" in this org');
    });

    it('needs exactly one of for: and name:', () => {
      expect(() => parseTest('name: t\nsteps:\n  - setting.set: { setting: X__c, values: { A__c: 1 } }')).to.throw(
        /use "for:"/
      );
    });
  });

  describe('permissionset.assign', () => {
    it('assigns once, then reports it as already assigned', async () => {
      await seed('PermissionSet', { Name: 'Finance_Approver', Label: 'Finance Approver' });
      const user = await seed('User', { Username: 'jane@acme.com' });
      const first = await runStep(h, 'permissionset.assign', {
        permissionSet: 'Finance Approver',
        user: 'jane@acme.com',
      });
      expect(first?.detail).to.equal('Finance Approver -> jane@acme.com: assigned');
      expect(h.org.calls.find((c) => c.op === 'create' && c.sobject === 'PermissionSetAssignment')?.fields).to.include({
        AssigneeId: user,
      });
      const second = await runStep(h, 'permissionset.assign', {
        permissionSet: 'Finance_Approver',
        user: 'jane@acme.com',
      });
      expect(second?.detail).to.equal('Finance_Approver -> jane@acme.com: unchanged (already assigned)');
    });

    it('defaults to the running user', async () => {
      await seed('PermissionSet', { Name: 'Ops', Label: 'Ops' });
      const out = await runStep(h, 'permissionset.assign', { permissionSet: 'Ops' });
      expect(out?.detail).to.equal('Ops -> the running user: assigned');
    });
  });

  it('quotes and escapes SOQL literals', () => {
    expect(soqlLiteral("O'Brien")).to.equal("'O\\'Brien'");
    expect(soqlLiteral(5)).to.equal('5');
    expect(soqlLiteral(null)).to.equal('null');
  });
});

describe('kind: task', () => {
  it('keeps what the task created; tests clean up', async () => {
    const script = (kind: string): string => `
kind: ${kind}
name: Make an account
steps:
  - api.create: { sobject: Account, fields: { Name: Keep me } }
`;
    const org = new MockOrg();
    const task = await runTests([parseTest(script('task'))], org, { now: () => new Date(2026, 0, 1) });
    expect(task.tests[0].status).to.equal('passed');
    expect(task.tests[0].cleanup.deleted).to.have.length(0);
    expect(org.deletes()).to.have.length(0);

    const test = await runTests([parseTest(script('test'))], org, { now: () => new Date(2026, 0, 1) });
    expect(test.tests[0].cleanup.deleted).to.have.length(1);
  });

  it('defaults to test and rejects unknown kinds', () => {
    expect(parseTest('name: t\nsteps:\n  - assert.exists: 1').kind).to.equal('test');
    expect(() => parseTest('kind: job\nname: t\nsteps:\n  - assert.exists: 1')).to.throw(/kind/);
  });
});
