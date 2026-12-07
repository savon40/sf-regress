import type { RecordEvent } from '../page-script/page.js';
import type { Target } from '../steps/target.js';
import {
  addCreatedRecords,
  parameterize,
  relativePath,
  shortcutAppLauncher,
  type ConvertOptions,
  type ConvertResult,
  type DraftStep,
} from './convert.js';
import type { Navigation, Recording } from './types.js';

/**
 * Turns a recording made in the Chrome extension into a draft script. The in-page recorder
 * (page-script/page.ts) already names each element the way the driver finds it, so this only
 * has to turn events into steps:
 * - clicks that just focus a text field are dropped; typing becomes browser.fill (last value wins)
 * - a picklist (click the field, click an option) or lookup (type, click a result) becomes browser.select
 * - then the same post-processing as the CLI's recorder: params, App Launcher shortcuts, created records
 */

export type PageRecording = {
  /** Origin relative paths resolve against (the Lightning domain). */
  baseUrl: string;
  /** The page the recording started on. */
  startUrl: string;
  startedAt: string;
  events: RecordEvent[];
  /** Top-frame URL changes, for finding records opened after Save. */
  navigations: Navigation[];
};

export type PageConvertOptions = ConvertOptions & {
  /** Tasks keep typed values as they are and don't track created records for cleanup. */
  kind?: 'test' | 'task';
};

/** Roles of fields that a click only focuses. */
const FOCUS_ROLES = new Set(['textbox', 'searchbox', 'spinbutton']);

function sameField(a: Target | null, b: Target | null): boolean {
  return Boolean(a?.field) && a?.field === b?.field && a?.in === b?.in;
}

function optionOf(event: RecordEvent | undefined): string | undefined {
  return event?.kind === 'click' && event.role === 'option' ? event.target?.option : undefined;
}

/** Steps for one event, and how many of the following events they used up. */
type Converted = { steps: DraftStep[]; consumed?: number };

/** A field typed into: a lookup search (then a picked result) or a value (the last one typed wins). */
function convertFill(event: RecordEvent, events: RecordEvent[], i: number): Converted {
  const target = event.target;
  const next = events[i + 1];
  const option = optionOf(next);
  if (option && target?.field) {
    // Lightning may refill the box with the picked record's name afterwards.
    let consumed = 1;
    while (events[i + consumed + 1]?.kind === 'fill' && sameField(events[i + consumed + 1].target, target)) consumed++;
    return { steps: [{ type: 'browser.select', args: { ...target, value: option }, t: next.t }], consumed };
  }
  if (next?.kind === 'fill' && sameField(next.target, target)) return { steps: [] };
  return { steps: [{ type: 'browser.fill', args: { ...target, value: event.value ?? '' }, t: event.t }] };
}

function convertClick(event: RecordEvent, next: RecordEvent | undefined): Converted {
  const target = event.target;
  if (FOCUS_ROLES.has(event.role) && target?.field) return { steps: [] };
  if (event.role === 'combobox' && target?.field) {
    // A picklist: open it, pick an option. Otherwise typing (a lookup) follows, or nothing happened.
    const option = optionOf(next);
    if (!option || !next) return { steps: [] };
    return { steps: [{ type: 'browser.select', args: { ...target, value: option }, t: next.t }], consumed: 1 };
  }
  return { steps: [{ type: 'browser.click', args: { ...target }, t: event.t }] };
}

function convertEvent(event: RecordEvent, events: RecordEvent[], i: number): Converted {
  const { target, t } = event;
  switch (event.kind) {
    case 'press':
      return { steps: [{ type: 'browser.press', args: { key: event.value ?? 'Enter' }, t }] };
    case 'select':
      return { steps: [{ type: 'browser.select', args: { ...target, value: event.value ?? '' }, t }] };
    case 'check':
      return {
        steps: [
          event.check === 'value'
            ? { type: 'browser.expectValue', args: { ...target, value: event.value ?? '' }, t }
            : { type: 'browser.expectVisible', args: { ...target }, t },
        ],
      };
    case 'fill':
      return convertFill(event, events, i);
    case 'click':
      return convertClick(event, events[i + 1]);
    default:
      return { steps: [] };
  }
}

/** Events -> steps, before params and created records. */
export function pageEventsToSteps(recording: PageRecording, notes: string[] = []): DraftStep[] {
  const steps: DraftStep[] = [
    { type: 'browser.goto', args: { path: relativePath(recording.startUrl, recording.baseUrl) } },
  ];
  const { events } = recording;
  for (let i = 0; i < events.length; i++) {
    const event = events[i];
    if (!event.target && event.kind !== 'press') {
      notes.push(`Skipped a ${event.kind} on an element that has no label or text to find it by.`);
      continue;
    }
    if (event.kind === 'fill' && event.secret) {
      // Passwords are never recorded: the step is kept, empty, for the person to fill from a secret.
      notes.push(`Step ${steps.length + 1}: a password was typed here. It wasn't recorded - fill it in from a secret.`);
    }
    const converted = convertEvent(event, events, i);
    for (const step of converted.steps) {
      if (event.unsure) {
        const comment = 'review: on replay this may find a different element first';
        notes.push(`Step ${steps.length + 1}: ${comment}.`);
        step.comment = comment;
      }
      steps.push(step);
    }
    i += converted.consumed ?? 0;
  }
  return steps;
}

export function convertPageRecording(recording: PageRecording, options: PageConvertOptions): ConvertResult {
  const notes: string[] = [];
  const asRecording: Recording = {
    baseUrl: recording.baseUrl,
    startedAt: recording.startedAt,
    actions: [],
    events: [],
    navigations: recording.navigations,
  };
  const task = options.kind === 'task';
  let steps = shortcutAppLauncher(pageEventsToSteps(recording, notes), asRecording);
  const params = parameterize(steps, !task);
  if (task) {
    for (const record of options.created ?? []) {
      notes.push(
        `You created ${record.sobject} ${record.name ? `"${record.name}"` : record.id} while recording. ` +
          'Replaying the task creates another one each run - "Tidy it up with AI" can make it find-or-create.'
      );
    }
  } else {
    steps = addCreatedRecords(steps, asRecording, options, params, notes);
  }
  return {
    test: {
      ...(task ? { kind: 'task' as const } : {}),
      name: options.name,
      tags: ['recorded'],
      params: params.values,
      steps,
    },
    notes,
  };
}
