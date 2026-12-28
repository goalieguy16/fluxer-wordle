/** The built-in SQLite module needs Node 22.13 or newer. Returns a message if this Node is too old, otherwise null. */
export function nodeVersionProblem(version: string = process.versions.node): string | null {
  const [major = 0, minor = 0] = version.split('.').map(Number);
  if (major > 22 || (major === 22 && minor >= 13)) return null;
  return `fluxer-wordle needs Node.js 22.13 or newer, but this is Node ${version}. Install a newer Node (see docs/deployment.md) and start again.`;
}
