/** Folder nadrzędny; dysk zostaje z ukośnikiem, bo samo „C:” znaczy dla Windows co innego. */
export function parentOf(folder: string): string {
  const up = folder.replace(/[\\/]+$/, '').replace(/[\\/][^\\/]*$/, '');
  return /^[A-Za-z]:$/.test(up) ? `${up}\\` : up || '/';
}

/** Kolejna rozmowa w projekcie ma własną kopię plików: `<projekt>/.koordo/chats/<numer>` (worktree.rs). */
const CHAT_FOLDER = /^(.+)[\\/]\.koordo[\\/]chats[\\/](\d+)$/;

/** Folder projektu, do którego należy rozmowa; dla samego projektu on sam. */
export const mainOf = (folder: string) => CHAT_FOLDER.exec(folder)?.[1] ?? folder;
export const isMain = (folder: string) => mainOf(folder) === folder;

/** Numer kopii plików rozmowy, tylko do kolejności; główna ma 1. */
export const chatNumber = (folder: string) => Number(CHAT_FOLDER.exec(folder)?.[2] ?? 1);

export const folderName = (folder: string): string => {
  const main = mainOf(folder);
  return main.split(/[\\/]/).filter(Boolean).pop() ?? main;
};

/** Ten sam folder bywa wpisany różnie: `C:\\a`, `c:/a/`. */
export const folderKey = (dir: string) => dir.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
export const samePath = (a: string, b: string) => a.replace(/[\\/]+$/, '').toLowerCase() === b.replace(/[\\/]+$/, '').toLowerCase();
