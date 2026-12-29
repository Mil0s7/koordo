export function pastedPaths(text: string): string[] {
  const paths = text.trim().split(/\r?\n/).map((line) => line.trim().replace(/^"(.+)"$/, '$1'));
  return paths.every((path) => /^[a-z]:[\\/][^"<>|:*?\x00-\x1f]*$/i.test(path)) ? paths : [];
}

export function withPaths(draft: string, paths: string[]): string {
  return [draft.trim(), ...paths.map((path) => /\s/.test(path) ? '"' + path + '"' : path)].filter(Boolean).join(' ');
}
