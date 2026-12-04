/**
 * The engine plus its Node-only adapters, for the CLI: test files on disk, the sf CLI's
 * @salesforce/core connection, and draft documents (.docx via mammoth).
 */
export * from '../engine/index.js';
export { findTestFiles, loadTestFile } from './files.js';
export { connectionClient, connectionMetadata } from './salesforce.js';
export { DRAFT_EXTENSIONS, findDrafts, isDraftFile, moveToConverted, readDraft } from './drafts.js';
