import type { BodySample, ProSettings, Shot } from './shots';

/** Pro clips with their measured shots, kept on this device only. */

export interface ProClip {
  id: string;
  name: string;
  blob: Blob;
  samples: BodySample[];
  settings: ProSettings;
  shots: Shot[];
  savedAt: string;
}

// Its own database, so the manual tools' reference clips stay untouched.
const DB = 'wingotto-auto';
const STORE = 'pros';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function run<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const r = work(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(r.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export const loadPros = () => run<ProClip[]>('readonly', (s) => s.getAll());
export const savePro = (clip: ProClip) => run('readwrite', (s) => s.put(clip));
export const removePro = (id: string) => run('readwrite', (s) => s.delete(id));
