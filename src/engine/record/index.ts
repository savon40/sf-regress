import { parseTest } from '../loader.js';
import type { OrgClient, OrgInfo } from '../types.js';
import { convertRecording } from './convert.js';
import { candidateObjects, findCreatedRecords, objectsFrom } from './created.js';
import { convertPageRecording, type PageRecording } from './from-page.js';
import type { DraftTest } from './convert.js';
import type { CreatedRecord, Recording } from './types.js';
import { toYaml } from './yaml.js';

export type RecordedTest = {
  yaml: string;
  steps: number;
  params: Record<string, string>;
  created: CreatedRecord[];
  notes: string[];
};

/**
 * The whole post-processing pipeline: find the records the user created while recording,
 * convert the recording into steps, and write YAML (checked to load before returning).
 */
export async function recordingToTest(
  client: OrgClient,
  org: OrgInfo,
  recording: Recording,
  options: { name: string; file: string }
): Promise<RecordedTest> {
  const objects = (await client.describeObjects?.().catch(() => [])) ?? [];
  const toName = Object.fromEntries(objects.map((o) => [o.label.toLowerCase(), o.name]));
  const toLabel = Object.fromEntries(objects.map((o) => [o.name, o.label]));

  const candidates = candidateObjects(recording, toName);
  const created = await findCreatedRecords(client, candidates, new Date(recording.startedAt), org.userId ?? '');
  const { test, notes } = convertRecording(recording, { name: options.name, created, labels: toLabel });
  const yaml = toYaml(test, [
    `Recorded with "sf regress record" on ${recording.startedAt.slice(0, 10)}.`,
    `Run it with: sf regress run --test ${options.file} --target-org <alias>`,
  ]);
  parseTest(yaml, options.file); // Never hand back a test the runner can't load.
  return { yaml, steps: test.steps.length, params: test.params, created, notes };
}

export type PageRecordedScript = RecordedTest & { draft: DraftTest };

/**
 * The same pipeline for a recording made in the Chrome extension: find the records the person
 * created, convert the events into steps, and write YAML (checked to load before returning).
 */
export async function pageRecordingToScript(
  client: OrgClient,
  org: OrgInfo,
  recording: PageRecording,
  options: { name: string; kind: 'test' | 'task' }
): Promise<PageRecordedScript> {
  const objects = (await client.describeObjects?.().catch(() => [])) ?? [];
  const toName = Object.fromEntries(objects.map((o) => [o.label.toLowerCase(), o.name]));
  const toLabel = Object.fromEntries(objects.map((o) => [o.name, o.label]));

  const urls = [recording.startUrl, ...recording.navigations.map((n) => n.url), ...recording.events.map((e) => e.url)];
  const dialogs = recording.events.map((e) => e.target?.in ?? '');
  const candidates = objectsFrom(urls, dialogs, toName);
  const created = await findCreatedRecords(client, candidates, new Date(recording.startedAt), org.userId ?? '');
  const { test, notes } = convertPageRecording(recording, {
    name: options.name,
    kind: options.kind,
    created,
    labels: toLabel,
  });
  const yaml = scriptYaml(test, recording.startedAt);
  return { yaml, steps: test.steps.length, params: test.params, created, notes, draft: test };
}

/** YAML for a recorded draft (e.g. after renaming it), checked to load. */
export function scriptYaml(test: DraftTest, recordedAt: string): string {
  const yaml = toYaml(test, [`Recorded in ForceClaw Steps on ${recordedAt.slice(0, 10)}.`]);
  parseTest(yaml, 'recorded.yaml');
  return yaml;
}
