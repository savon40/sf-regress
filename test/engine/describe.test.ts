/* eslint-disable camelcase */ // Salesforce field names in test data
import { expect } from 'chai';
import { describeStep } from '../../src/engine/describe.js';
import { parseTest } from '../../src/engine/loader.js';

const steps = (yaml: string): string[] => parseTest(`name: t\nsteps:\n${yaml}`).steps.map(describeStep);

describe('describeStep', () => {
  it('describes task steps in plain English', () => {
    expect(
      steps(`
  - assert.record: { sobject: RecordType, where: "DeveloperName = 'Partner'", count: 1, as: rt }
  - setting.set: { setting: Record_Type_IDs__c, for: org, values: { Partner__c: $rt.Id } }
  - setting.set: { setting: Endpoints__c, name: Billing, values: { Url__c: https://x.example.com } }
  - permissionset.assign: { permissionSet: Integration_User, user: int@acme.com }
  - permissionset.assign: { permissionSet: Ops }
  - api.upsert: { sobject: Account, match: { Name: Acme }, fields: { Rating: Hot } }
`)
    ).to.deep.equal([
      "Check RecordType where DeveloperName = 'Partner': 1 found",
      'Set Record_Type_IDs__c (org default): Partner__c = $rt.Id',
      'Set Endpoints__c (record "Billing"): Url__c = https://x.example.com',
      'Give int@acme.com the Integration_User permission set',
      'Give the person running this the Ops permission set',
      'Make sure the Account with Name = Acme exists, with Rating = Hot',
    ]);
  });

  it('describes browser steps and keeps step names', () => {
    expect(
      steps(`
  - browser.goto: /lightning/o/Account/new
  - name: Type the name
    browser.fill: { field: Account Name, value: Acme, in: New Account }
  - browser.click: { button: Save }
  - browser.captureRecord: acct
`)
    ).to.deep.equal([
      'Open /lightning/o/Account/new',
      'Type the name - Enter "Acme" in the field "Account Name" in "New Account"',
      'Click the button "Save"',
      'Remember the record just saved as $acct',
    ]);
  });
});
