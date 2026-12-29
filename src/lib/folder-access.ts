import type { FolderFile } from "./invoice-folder";

/**
 * Leitura de uma pasta do computador. No Chrome e no Edge a pasta escolhida fica lembrada
 * (só leitura) e o navegador apenas confirma o acesso; nos outros navegadores, e na prévia
 * da Lovable, o usuário escolhe a pasta a cada vez.
 */

type Permission = { mode: "read" };
type DirectoryHandle = {
  kind: "directory";
  name: string;
  values: () => AsyncIterable<DirectoryHandle | FileHandle>;
  queryPermission: (p: Permission) => Promise<PermissionState>;
  requestPermission: (p: Permission) => Promise<PermissionState>;
};
type FileHandle = { kind: "file"; name: string; getFile: () => Promise<File> };
type PickerWindow = Window & {
  showDirectoryPicker?: (options: {
    id: string;
    mode: "read";
    startIn: "documents";
  }) => Promise<DirectoryHandle>;
};

const DB = "portal-faturas";
const STORE = "pastas";
const KEY = "faturas";

function store<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const request = run(open.result.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    };
  });
}

/** Pasta lembrada; undefined quando não há (ou o navegador não guarda). */
async function remembered(): Promise<DirectoryHandle | undefined> {
  try {
    return await store<DirectoryHandle | undefined>("readonly", (s) => s.get(KEY));
  } catch {
    return undefined;
  }
}

/**
 * Abre a pasta lembrada ou pede uma. Devolve "unsupported" quando o navegador não permite
 * (usar o seletor de arquivos comum) e null quando o usuário cancelou.
 */
export async function openFolder(
  choose: boolean,
): Promise<{ name: string; files: FolderFile[] } | "unsupported" | null> {
  const picker = (window as PickerWindow).showDirectoryPicker;
  if (!picker) return "unsupported";
  let handle = choose ? undefined : await remembered();
  if (handle) {
    const allowed =
      (await handle.queryPermission({ mode: "read" })) === "granted" ||
      (await handle.requestPermission({ mode: "read" })) === "granted";
    if (!allowed) return null;
    try {
      return { name: handle.name, files: await listFiles(handle) };
    } catch (error) {
      // Pasta apagada ou movida: pede de novo.
      if (!(error instanceof DOMException && error.name === "NotFoundError")) throw error;
      handle = undefined;
    }
  }
  try {
    handle = await picker.call(window, { id: "faturas", mode: "read", startIn: "documents" });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return null;
    if (error instanceof DOMException && error.name === "SecurityError") return "unsupported";
    throw error;
  }
  const chosen = handle;
  await store("readwrite", (s) => s.put(chosen, KEY)).catch(() => undefined);
  return { name: chosen.name, files: await listFiles(chosen) };
}

/** Arquivos das subpastas (uma por fatura); ignora as da própria rotina, iniciadas por "_". */
async function listFiles(dir: DirectoryHandle): Promise<FolderFile[]> {
  const folders: DirectoryHandle[] = [];
  for await (const entry of dir.values())
    if (entry.kind === "directory" && !entry.name.startsWith("_")) folders.push(entry);
  const parts = await Promise.all(
    folders.map(async (folder) => {
      const files: FolderFile[] = [];
      for await (const entry of folder.values())
        if (entry.kind === "file" && /\.(json|xml|zip)$/i.test(entry.name))
          files.push({ folder: folder.name, file: await entry.getFile() });
      return files;
    }),
  );
  return parts.flat();
}

/** Arquivos do seletor comum de pastas (`webkitdirectory`): pasta escolhida/fatura/arquivo. */
export function filesFromInput(list: File[]): { name: string; files: FolderFile[] } {
  const files: FolderFile[] = [];
  let name = "";
  for (const file of list) {
    const parts = file.webkitRelativePath.split("/");
    name ||= parts[0] ?? "";
    if (parts.length === 3 && !parts[1]!.startsWith("_")) files.push({ folder: parts[1]!, file });
  }
  return { name, files };
}
