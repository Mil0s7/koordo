import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { folderName } from './state.ts';

const cache = new Map<string, Promise<string | null>>();

const load = (folder: string) => {
  let icon = cache.get(folder);
  if (!icon) {
    icon = invoke<[string, number[]] | null>('project_icon', { folder }).then((found) => {
      if (!found) return null;
      const [mime, bytes] = found;
      return `data:${mime};base64,${btoa(bytes.reduce((text, byte) => text + String.fromCharCode(byte), ''))}`;
    });
    cache.set(folder, icon);
  }
  return icon;
};

/** Ikona z plików projektu, a gdy jej nie ma, skrót nazwy. */
export function Face({ folder }: { folder: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    setSrc(null);
    load(folder).then((icon) => current && setSrc(icon));
    return () => void (current = false);
  }, [folder]);
  return src ? <img className="face" src={src} alt="" /> : <>{folderName(folder).slice(0, 2)}</>;
}
