import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { folderName } from './state.ts';

const cache = new Map<string, Promise<string | null>>();

const load = (folder: string) => {
  let icon = cache.get(folder);
  if (!icon) {
    icon = invoke<[string, number[]] | null>('project_icon', { folder }).then((found) => {
      // braku nie pamiętamy, bo agent może dopiero dodać logo
      if (!found) {
        cache.delete(folder);
        return null;
      }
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
    let timer: ReturnType<typeof setTimeout>;
    const look = () =>
      load(folder).then((icon) => {
        if (!current) return;
        setSrc(icon);
        if (!icon) timer = setTimeout(look, 5000);
      });
    setSrc(null);
    look();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [folder]);
  return src ? <img className="face" src={src} alt="" /> : <>{folderName(folder).slice(0, 2)}</>;
}
