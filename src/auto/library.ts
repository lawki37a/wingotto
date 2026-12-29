import type { Clip } from './analyse';
import type { BodySample, ProSettings, Shot } from './shots';

/** Pro clips and my last videos with their measured shots, kept on this device only. */

export interface ProClip {
  id: string;
  name: string;
  blob: Blob;
  samples: BodySample[];
  settings: ProSettings;
  shots: Shot[];
  savedAt: string;
  /** User explicitly chose to keep using a clip where the pro appears smaller than CLOSE */
  allowFar?: boolean;
}

/**
 * A pro has to fill this share of the picture height. In a whole-match TV picture the players take up
 * to a fifth, and the measured angles are guesses; in clips that show a shot they take 0.24 and more.
 */
const CLOSE = 0.24;

export const tooFarToMeasure = (height: number) => height < CLOSE;

/** The same check for a clip that was saved before it existed. */
export function savedTooFar(samples: BodySample[]): boolean {
  const heights = samples
    .flatMap(({ landmarks: l }) => (l && l.length > 28 ? [Math.max(l[27].y, l[28].y) - l[0].y] : []))
    .sort((a, b) => a - b);
  // From nose to ankle is a bit less than the whole body.
  return heights.length > 0 && tooFarToMeasure(heights[heights.length >> 1] / 0.88);
}

// Its own database, so the manual tools' reference clips stay untouched.
const DB = 'wingotto-auto';
const STORE = 'pros';
/** What was read in my videos; the videos themselves are apart, so a corrected shot does not write them again. */
const MINE = 'mine';
const VIDEOS = 'myVideos';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 2);
    r.onupgradeneeded = () => {
      const has = r.result.objectStoreNames;
      for (const name of [STORE, MINE]) if (!has.contains(name)) r.result.createObjectStore(name, { keyPath: 'id' });
      if (!has.contains(VIDEOS)) r.result.createObjectStore(VIDEOS);
    };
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

type SavedClip = Omit<Clip, 'file' | 'url'> & { order: number };

async function edit<T>(mode: IDBTransactionMode, work: (mine: IDBObjectStore, videos: IDBObjectStore) => T): Promise<T> {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction([MINE, VIDEOS], mode);
      const out = work(tx.objectStore(MINE), tx.objectStore(VIDEOS));
      tx.oncomplete = () => resolve(out);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

/** Both or neither: a result without its video cannot be replayed. */
export const saveMine = ({ file, url: _url, ...rest }: Clip, order: number, withVideo: boolean) =>
  edit('readwrite', (mine, videos) => {
    if (withVideo) videos.put(file, rest.id);
    mine.put({ ...rest, order } satisfies SavedClip);
  });

export const removeMine = (id: string) =>
  edit('readwrite', (mine, videos) => {
    mine.delete(id);
    videos.delete(id);
  });

export async function loadMine(): Promise<Clip[]> {
  const got = await edit('readonly', (mine, videos) => ({
    clips: mine.getAll() as IDBRequest<SavedClip[]>,
    ids: videos.getAllKeys(),
    files: videos.getAll() as IDBRequest<Blob[]>,
  }));
  return got.clips.result
    .sort((a, b) => a.order - b.order)
    .flatMap(({ order: _order, ...clip }) => {
      const file = got.files.result[got.ids.result.indexOf(clip.id)];
      return file ? [{ ...clip, file, url: URL.createObjectURL(file) }] : [];
    });
}
