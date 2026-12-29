import { invoke } from '@tauri-apps/api/core';
import { web } from './web.ts';

/**
 * WebKitGTK reports files only as `text/uri-list`. Unhandled, it opens them in place of the whole app.
 * ponytail: on Linux a link dragged from a browser counts as a file too and is ignored; read its address on drop if anyone misses it
 */
export const hasFiles = (data: DataTransfer) => data.types.includes('Files') || (navigator.userAgent.includes('Linux') && data.types.includes('text/uri-list'));

/** `current`: the drop landed on a question card, so the chat field must not take the paths too. `drop`: the card whose answer was focused last. */
export const onCard: { current: boolean; drop?: (e: React.DragEvent) => void } = { current: false };

/** A page never sees the paths of dropped files: Rust reads them (drop.rs) and answers with `path-dropped` (chat) or `folder-dropped`. */
export function dropPaths(files: FileList, chat: boolean) {
  if (web) return;
  const view = (window as any).chrome?.webview;
  // the message must be text: wry fails on an object and WebView2 then never calls our handler
  if (view?.postMessageWithAdditionalObjects) view.postMessageWithAdditionalObjects(chat ? 'koordo-drop-chat' : 'koordo-drop', files);
  else void invoke('dropped', { chat });
}
