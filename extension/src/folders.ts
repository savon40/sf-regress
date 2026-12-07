/**
 * Folders inside a tab's folder (e.g. tests/Account Tests/, tests/Nov 2026 Release/): people group
 * scripts in them, the list shows them as folders, and saving a script can create one. Git has no
 * empty folders, so a folder exists while it holds a script.
 */
import type { ScriptFile } from './github.js';

/**
 * What the person typed -> a folder path relative to the tab's folder, ending in "/" ("" for the
 * top level). Keeps spaces and capitals ("Nov 2026 Release Tests/"); drops characters that are
 * awkward in paths and ".." parts.
 */
export function cleanFolder(input: string): string {
  const parts = input
    .split('/')
    .map((part) =>
      part
        .replace(/[^\w &()+,.'-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter((part) => part && !/^\.+$/.test(part));
  return parts.length ? `${parts.join('/')}/` : '';
}

/** Folders under `root` that hold scripts (and their parents), relative to `root`, sorted. */
export function foldersUnder(files: ScriptFile[], root: string): string[] {
  const folders = new Set<string>();
  for (const { path } of files) {
    if (!path.startsWith(root)) continue;
    const parts = path.slice(root.length).split('/').slice(0, -1);
    for (let i = 1; i <= parts.length; i++) folders.add(`${parts.slice(0, i).join('/')}/`);
  }
  return [...folders].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

/** The folder of `path` relative to `root` ("" at the top level). */
export function folderOf(path: string, root: string): string {
  const rest = path.startsWith(root) ? path.slice(root.length) : path;
  const slash = rest.lastIndexOf('/');
  return slash < 0 ? '' : rest.slice(0, slash + 1);
}

/** Shown without the trailing slash; "" is the top level. */
export const folderLabel = (folder: string): string => folder.replace(/\/$/, '');

/** Fills the shared <datalist id="folder-options"> with the folders under `root`. */
export function fillFolderOptions(files: ScriptFile[], root: string): void {
  const list = document.getElementById('folder-options');
  if (!list) return;
  list.replaceChildren(
    ...foldersUnder(files, root).map((folder) => {
      const option = document.createElement('option');
      option.value = folderLabel(folder);
      return option;
    })
  );
}

export type FolderTree = { folders: Map<string, FolderTree>; files: ScriptFile[] };

/** Scripts under `root` as a tree of folders. */
export function folderTree(files: ScriptFile[], root: string): FolderTree {
  const tree: FolderTree = { folders: new Map(), files: [] };
  for (const file of files) {
    const parts = file.path.slice(root.length).split('/');
    let node = tree;
    for (const part of parts.slice(0, -1)) {
      let next = node.folders.get(part);
      if (!next) {
        next = { folders: new Map(), files: [] };
        node.folders.set(part, next);
      }
      node = next;
    }
    node.files.push(file);
  }
  return tree;
}

export function countFiles(tree: FolderTree): number {
  let count = tree.files.length;
  for (const child of tree.folders.values()) count += countFiles(child);
  return count;
}
