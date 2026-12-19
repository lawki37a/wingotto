import type { Handedness, RoiBox } from '../types/padel';
import type { StrokeId } from './coach';

/**
 * Keeps one pro reference clip per stroke in IndexedDB on this device, so the matching
 * pro video is suggested automatically next time. Nothing leaves the device.
 */

export interface ProClipRecord {
  stroke: StrokeId;
  name: string;
  blob: Blob;
  handedness: Handedness;
  savedAt: string;
  fileId?: string;
  kind?: 'personal' | 'example';
  crop?: RoiBox | null;
  time?: number;
}

const DB_NAME = 'wingotto';
const STORE = 'proClips';

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) {
          req.result.createObjectStore(STORE, { keyPath: 'stroke' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveProClip(record: ProClipRecord): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(record);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function loadProClip(stroke: StrokeId): Promise<ProClipRecord | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(stroke);
      req.onsuccess = () => resolve((req.result as ProClipRecord | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** Strokes that already have a saved pro clip. */
export async function listSavedProStrokes(): Promise<StrokeId[]> {
  const db = await openDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAllKeys();
      req.onsuccess = () => resolve(req.result as StrokeId[]);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}
