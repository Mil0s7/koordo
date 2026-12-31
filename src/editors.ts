import type { McpServer } from './state/types.ts';

export const editors = ['roblox', 'blender', 'comfyui'] as const;
export type Editor = typeof editors[number];
export const editorTitle = { roblox: 'Roblox Studio', blender: 'Blender', comfyui: 'ComfyUI' };
export const enabledEditor = (picked: string[], editor: Editor) => picked.includes(editor) && !picked.includes('!' + editor);
export const setEditor = (picked: string[], editor: Editor, enabled: boolean) => [
  ...picked.filter((entry) => entry !== editor && entry !== '!' + editor),
  ...(enabled ? [editor] : []),
];

// Wpis z pliku projektu lub z innego klienta o tej samej nazwie pozostaje zwykłym MCP.
export function projectEditors(servers: McpServer[], picked: string[]) {
  return editors.filter((editor) => {
    const server = servers.find((item) => item.name === editor);
    return server ? server.editor && !server.found : enabledEditor(picked, editor);
  });
}
