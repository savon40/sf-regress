/**
 * Public API of the engine. No CLI, Node or Playwright dependencies, so it runs in the Chrome
 * extension as well as the CLI. Node-only adapters (files, @salesforce/core, .docx) are in src/node/.
 */
export * from './types.js';
export { runTests, runTest, isProduction, newRunId, type RunOptions, type RunEvent } from './runner.js';
export { parseTest, TestFileError } from './loader.js';
export { Variables, VariableError } from './variables.js';
export { CleanupTracker } from './cleanup.js';
export { resolveRelativeDate } from './dates.js';
export { stepTypeNames } from './steps/registry.js';
export { toJUnitXml } from './junit.js';
export { slug } from './runner.js';
export { DEFAULT_TIMEOUT, tabNames } from './steps/browser.js';
export { describeTarget, targetKind, TARGET_KINDS, type Target, type TargetKind } from './steps/target.js';
export { convertRecording, type ConvertResult, type DraftTest } from './record/convert.js';
export { toYaml } from './record/yaml.js';
export { candidateObjects, findCreatedRecords } from './record/created.js';
export { recordingToTest, type RecordedTest } from './record/index.js';
export type { Recording, CreatedRecord } from './record/types.js';
export {
  listObjects,
  findMentionedObjects,
  loadObjectContext,
  loadOrgContext,
  formatObjectContext,
  formatOrgContext,
  type MetadataSource,
  type ObjectContext,
  type ObjectSummary,
  type FieldContext,
} from './author/org-context.js';
export { authorTest, type AuthorOptions, type AuthorResult, type AuthorStatus } from './author/create.js';
export type { AuthorModel, AuthorReply, AuthorSession, DraftCase, TokenUsage } from './author/model.js';
export { addUsage, splitDraft } from './author/convert.js';
export { anthropicModel, AuthorApiError, DEFAULT_MODEL } from './author/anthropic.js';
