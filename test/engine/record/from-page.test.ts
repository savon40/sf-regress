import { expect } from 'chai';
import type { RecordEvent } from '../../../src/engine/page-script/page.js';
import { convertPageRecording, pageEventsToSteps, type PageRecording } from '../../../src/engine/record/from-page.js';
import { toYaml } from '../../../src/engine/record/yaml.js';
import { parseTest } from '../../../src/engine/loader.js';

const BASE = 'https://acme.lightning.force.com';

let clock = 1000;
function ev(partial: Partial<RecordEvent> & Pick<RecordEvent, 'kind'>): RecordEvent {
  clock += 100;
  return { t: clock, url: `${BASE}/lightning/o/Account/new`, target: null, role: '', ...partial };
}

function recording(events: RecordEvent[], navigations: PageRecording['navigations'] = []): PageRecording {
  return {
    baseUrl: BASE,
    startUrl: `${BASE}/lightning/o/Account/list`,
    startedAt: '2026-12-04T10:00:00.000Z',
    events,
    navigations,
  };
}

const steps = (events: RecordEvent[]): Array<[string, Record<string, unknown>]> =>
  pageEventsToSteps(recording(events)).map((s) => [s.type, s.args]);

describe('extension recordings -> steps', () => {
  it('starts on the page the recording began, and drops clicks that only focus a field', () => {
    expect(
      steps([
        ev({ kind: 'click', role: 'button', target: { button: 'New' } }),
        ev({ kind: 'click', role: 'textbox', target: { field: 'Account Name', in: 'New Account' } }),
        ev({ kind: 'fill', role: 'textbox', target: { field: 'Account Name', in: 'New Account' }, value: 'Acme' }),
        ev({ kind: 'click', role: 'button', target: { button: 'Save', in: 'New Account' } }),
      ])
    ).to.deep.equal([
      ['browser.goto', { path: '/lightning/o/Account/list' }],
      ['browser.click', { button: 'New' }],
      ['browser.fill', { field: 'Account Name', in: 'New Account', value: 'Acme' }],
      ['browser.click', { button: 'Save', in: 'New Account' }],
    ]);
  });

  it('turns picklists and lookups into browser.select', () => {
    const industry = { field: 'Industry', in: 'New Account' };
    const parent = { field: 'Parent Account', in: 'New Account' };
    expect(
      steps([
        ev({ kind: 'click', role: 'combobox', target: industry }),
        ev({ kind: 'click', role: 'option', target: { option: 'Banking' } }),
        ev({ kind: 'click', role: 'combobox', target: parent }),
        ev({ kind: 'fill', role: 'combobox', target: parent, value: 'Glob' }),
        ev({ kind: 'click', role: 'option', target: { option: 'Global Media' } }),
        ev({ kind: 'fill', role: 'combobox', target: parent, value: 'Global Media' }),
      ]).slice(1)
    ).to.deep.equal([
      ['browser.select', { ...industry, value: 'Banking' }],
      ['browser.select', { ...parent, value: 'Global Media' }],
    ]);
  });

  it('keeps the last value typed into a field, Enter, checks, and native selects', () => {
    const search = { field: 'Search' };
    expect(
      steps([
        ev({ kind: 'fill', role: 'textbox', target: search, value: 'ac' }),
        ev({ kind: 'fill', role: 'textbox', target: search, value: 'acme' }),
        ev({ kind: 'press', value: 'Enter' }),
        ev({ kind: 'select', role: 'combobox', target: { field: 'Type' }, value: 'Customer' }),
        ev({ kind: 'check', check: 'value', role: 'field', target: { field: 'Rating' }, value: 'Hot' }),
        ev({ kind: 'check', check: 'visible', role: 'heading', target: { heading: 'Acme' } }),
      ]).slice(1)
    ).to.deep.equal([
      ['browser.fill', { field: 'Search', value: 'acme' }],
      ['browser.press', { key: 'Enter' }],
      ['browser.select', { field: 'Type', value: 'Customer' }],
      ['browser.expectValue', { field: 'Rating', value: 'Hot' }],
      ['browser.expectVisible', { heading: 'Acme' }],
    ]);
  });

  it('flags targets that may find another element, and skips ones it cannot name', () => {
    const notes: string[] = [];
    const out = pageEventsToSteps(
      recording([
        ev({ kind: 'click', role: 'button', target: { button: 'Delete' }, unsure: true }),
        ev({ kind: 'click', role: '', target: null }),
      ]),
      notes
    );
    expect(out).to.have.length(2);
    expect(out[1].comment).to.match(/review/);
    expect(notes).to.have.length(2);
  });

  it('makes a test with params and created records, or a task without', () => {
    const events = [
      ev({ kind: 'click', role: 'button', target: { button: 'New' } }),
      ev({ kind: 'fill', role: 'textbox', target: { field: 'Account Name', in: 'New Account' }, value: 'Acme' }),
      ev({ kind: 'click', role: 'button', target: { button: 'Save', in: 'New Account' } }),
    ];
    const navigations = [{ t: clock + 50, url: `${BASE}/lightning/r/Account/001000000000001AAA/view` }];
    const created = [{ sobject: 'Account', id: '001000000000001AAA', name: 'Acme', createdAt: '2026-12-04T10:00:05Z' }];

    const test = convertPageRecording(recording(events, navigations), { name: 'New account', created }).test;
    expect(test.params).to.deep.equal({ accountName: 'Acme $run.id' });
    expect(test.steps.at(-1)?.type).to.equal('browser.captureRecord');
    expect(parseTest(toYaml(test)).kind).to.equal('test');

    const task = convertPageRecording(recording(events, navigations), { name: 'Make Acme', kind: 'task', created });
    expect(task.test.params).to.deep.equal({ accountName: 'Acme' });
    expect(task.test.steps.map((s) => s.type)).to.not.include('browser.captureRecord');
    expect(task.notes[0]).to.match(/created Account "Acme"/);
    expect(parseTest(toYaml(task.test)).kind).to.equal('task');
  });
});
