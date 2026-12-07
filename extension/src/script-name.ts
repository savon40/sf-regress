/** Script names and file names: renaming a script keeps its YAML comments and layout. */
import { parseDocument } from 'yaml';

/** "tests/deploy/a.yaml" -> { dir: "tests/deploy/", stem: "a" } */
export function splitPath(path: string): { dir: string; stem: string } {
  const slash = path.lastIndexOf('/');
  return { dir: path.slice(0, slash + 1), stem: path.slice(slash + 1).replace(/\.ya?ml$/, '') };
}

/** Sets the script's `name:`, keeping comments and the order of keys. */
export function withName(yaml: string, name: string): string {
  const doc = parseDocument(yaml);
  if (doc.get('name') === name) return yaml;
  doc.set('name', name);
  return doc.toString();
}
