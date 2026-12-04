/* eslint-disable camelcase */ // Salesforce custom field names end in __c
import { expect } from 'chai';
import { fieldPath, readField } from '../../../src/engine/steps/assert-record.js';
import { parseTest } from '../../../src/engine/loader.js';
import type { FieldInfo, SfRecord } from '../../../src/engine/types.js';
import { expectFailure, harness, runStep, type Harness } from './helpers.js';

const CONTACT_FIELDS: FieldInfo[] = [
  { name: 'Id', label: 'Contact ID', type: 'id' },
  { name: 'LastName', label: 'Last Name', type: 'string' },
  { name: 'Email', label: 'Email', type: 'email' },
  { name: 'Phone', label: 'Business Phone', type: 'phone' },
  { name: 'Title', label: 'Title', type: 'string' },
  { name: 'LeadSource', label: 'Lead Source', type: 'picklist' },
  { name: 'Description', label: 'Contact Description', type: 'textarea' },
  { name: 'Score__c', label: 'Score', type: 'double' },
  { name: 'AccountId', label: 'Account ID', type: 'reference', relationshipName: 'Account' },
];

const ID = '003000000000001AAA';
const JANE: SfRecord = {
  attributes: { type: 'Contact' },
  Id: ID,
  LastName: 'Smith',
  Email: 'jane@acme.test',
  Phone: '555-0100',
  Title: null,
  LeadSource: 'Phone Inquiry',
  Description: null,
  Score__c: 60000,
  Account: { attributes: { type: 'Account' }, Name: 'Acme 123' },
};

describe('assert.record', () => {
  let h: Harness;
  let records: SfRecord[];
  let soql: string[];

  beforeEach(() => {
    h = harness();
    records = [JANE];
    soql = [];
    h.org.describeFields = async (sobject) => {
      if (sobject !== 'Contact') throw new Error('NOT_FOUND: The requested resource does not exist');
      return CONTACT_FIELDS;
    };
    h.org.onQuery = (q) => {
      soql.push(q);
      return { totalSize: records.length, done: true, records };
    };
  });

  it('checks populated, blank and exact values in one query, accepting labels', async () => {
    h.vars.set('contact', { Id: ID });
    h.vars.set('accountName', 'Acme 123');
    const out = await runStep(h, 'assert.record', {
      sobject: 'Contact',
      id: '$contact.Id',
      populated: ['Email', 'Business Phone'],
      blank: ['Description'],
      values: { 'Last Name': 'Smith', leadsource: 'Phone Inquiry', 'Account.Name': '$accountName', Score: '60000' },
      as: 'c',
    });

    expect(soql).to.deep.equal([
      `SELECT Id, Email, Phone, Description, LastName, LeadSource, Account.Name, Score__c FROM Contact WHERE Id = '${ID}' ORDER BY CreatedDate DESC`,
    ]);
    expect(out?.detail).to.equal(`Contact ${ID}: 7 checks passed`);
    expect(h.vars.resolve('$c.Email')).to.equal('jane@acme.test');
  });

  it('reports every failed field, not just the first', async () => {
    const message = await expectFailure(
      runStep(h, 'assert.record', {
        sobject: 'Contact',
        id: ID,
        populated: ['Email', 'Title'],
        blank: ['Phone'],
        values: { LeadSource: 'Web', LastName: 'Smith' },
      })
    );
    expect(message).to.equal(
      [
        `Contact ${ID}: 3 of 5 checks failed`,
        '  Title: expected a value, was blank',
        '  Phone: expected blank, was "555-0100"',
        '  LeadSource: expected "Web", was "Phone Inquiry"',
      ].join('\n')
    );
  });

  it('puts a custom message first', async () => {
    const message = await expectFailure(
      runStep(h, 'assert.record', {
        sobject: 'Contact',
        id: ID,
        populated: ['Title'],
        message: 'Flow should set Title',
      })
    );
    expect(message.split('\n')[0]).to.equal('Flow should set Title');
  });

  it('finds records with "where" (with or without the WHERE keyword) and checks each of them', async () => {
    records = [JANE, { ...JANE, Id: '003000000000002AAA', Email: null }];
    const message = await expectFailure(
      runStep(h, 'assert.record', { sobject: 'Contact', where: "WHERE LastName = 'Smith'", populated: ['Email'] })
    );
    expect(soql[0]).to.match(/WHERE LastName = 'Smith' ORDER BY/);
    expect(message).to.equal(
      [
        "Contact where LastName = 'Smith': 1 of 2 checks failed",
        '  003000000000002AAA Email: expected a value, was blank',
      ].join('\n')
    );
  });

  it('checks the number of matching records with count', async () => {
    const message = await expectFailure(
      runStep(h, 'assert.record', { sobject: 'Contact', where: "LastName = 'Smith'", count: 2 })
    );
    expect(message).to.match(/expected 2 matching records, found 1/);

    records = [];
    const out = await runStep(h, 'assert.record', { sobject: 'Contact', where: "LastName = 'Nobody'", count: 0 });
    expect(out?.detail).to.equal('0 Contacts: 1 check passed');
  });

  it('fails clearly when nothing matches', async () => {
    records = [];
    const message = await expectFailure(
      runStep(h, 'assert.record', { sobject: 'Contact', id: ID, populated: ['Email'] })
    );
    expect(message).to.equal(`No Contact ${ID} found`);
  });

  it('treats null and blank as equal in values, and compares numbers loosely', async () => {
    await runStep(h, 'assert.record', {
      sobject: 'Contact',
      id: ID,
      values: { Title: null, Description: '', Score__c: 60000 },
    });
  });

  it('uses field names as written when the org client cannot describe fields', async () => {
    h.org.describeFields = undefined;
    await runStep(h, 'assert.record', { sobject: 'Contact', id: ID, populated: ['email'] });
    expect(soql[0]).to.match(/^SELECT Id, email FROM Contact/);
  });

  it('rejects bad ids and object names before querying', async () => {
    expect(
      await expectFailure(
        runStep(h, 'assert.record', { sobject: 'Contact', id: "x' OR Id != '", populated: ['Email'] })
      )
    ).to.match(/is not a Salesforce Id/);
    expect(
      await expectFailure(runStep(h, 'assert.record', { sobject: 'Contact x', id: ID, populated: ['Email'] }))
    ).to.match(/not an object API name/);
    expect(soql).to.deep.equal([]);
  });

  it('explains an unknown object', async () => {
    const message = await expectFailure(
      runStep(h, 'assert.record', { sobject: 'Contct', id: ID, populated: ['Email'] })
    );
    expect(message).to.match(/^Could not read the fields of Contct \(is the object name right\?\)/);
  });

  describe('fieldPath', () => {
    it('resolves API names, labels, a trailing required "*", and lookups in parent paths', () => {
      expect(fieldPath('email', 'Contact', CONTACT_FIELDS)).to.equal('Email');
      expect(fieldPath('Lead Source', 'Contact', CONTACT_FIELDS)).to.equal('LeadSource');
      expect(fieldPath('Last Name *', 'Contact', CONTACT_FIELDS)).to.equal('LastName');
      expect(fieldPath('account.Name', 'Contact', CONTACT_FIELDS)).to.equal('Account.Name');
    });

    it('suggests near misses', () => {
      expect(() => fieldPath('Emial', 'Contact', CONTACT_FIELDS)).to.throw(
        'Contact has no field "Emial". Did you mean Email?'
      );
      expect(() => fieldPath('Score', 'Contact', [{ name: 'Score__c', label: 'Rating', type: 'double' }])).to.throw(
        /Did you mean Score__c\?/
      );
      expect(() => fieldPath('Acount.Name', 'Contact', CONTACT_FIELDS)).to.throw(
        'Contact has no lookup "Acount" (in "Acount.Name"). Did you mean Account?'
      );
    });

    it('refuses an ambiguous label', () => {
      const fields: FieldInfo[] = [
        { name: 'Region__c', label: 'Region', type: 'string' },
        { name: 'Sales_Region__c', label: 'Region', type: 'picklist' },
      ];
      expect(() => fieldPath('Region', 'Account', fields)).to.throw(
        /several fields labelled "Region": Region__c, Sales_Region__c/
      );
    });
  });

  it('reads nested fields ignoring case, and empty lookups as null', () => {
    expect(readField(JANE, 'account.name')).to.equal('Acme 123');
    expect(readField({ Id: ID, Account: null }, 'Account.Name')).to.equal(null);
  });

  describe('YAML validation', () => {
    const load = (step: string): string => {
      try {
        parseTest(`name: t\nsteps:\n  - assert.record: ${step}\n`);
        return '';
      } catch (error) {
        return (error as Error).message;
      }
    };

    it('needs exactly one of id or where, and something to check', () => {
      expect(load('{ sobject: Contact, populated: [Email] }')).to.match(/needs either "id" or "where"/);
      expect(load('{ sobject: Contact, id: x, where: y, populated: [Email] }')).to.match(
        /needs either "id" or "where"/
      );
      expect(load('{ sobject: Contact, id: $c.Id }')).to.match(/nothing to check/);
      expect(load('{ sobject: Contact, id: $c.Id, populated: [] }')).to.match(/nothing to check/);
      expect(load('{ sobject: Contact, id: $c.Id, populated: [Email], as: c }')).to.equal('');
    });
  });
});
