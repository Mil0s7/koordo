import { invoke } from '@tauri-apps/api/core';
import { web } from './web.ts';

/** A page never sees the paths of dropped files: Rust reads them (drop.rs) and answers with `path-dropped` (chat) or `folder-dropped`. */
export function dropPaths(files: FileList, chat: boolean) {
  if (web) return;
  const view = (window as any).chrome?.webview;
  // the message must be text: wry fails on an object and WebView2 then never calls our handler
  if (view?.postMessageWithAdditionalObjects) view.postMessageWithAdditionalObjects(chat ? 'koordo-drop-chat' : 'koordo-drop', files);
  else void invoke('dropped', { chat });
}
