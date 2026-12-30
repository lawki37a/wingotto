import { withReader } from '../utils/videoEvidence';
import { findPlayers, followPlayer, playerAt, type Player } from './clipReader';
import { around, packName, placeAt, type PackShot } from './pack';
import type { BodySample, Shot } from './shots';

export interface Clip {
  id: string;
  name: string;
  file: Blob;
  url: string;
  players: Player[];
  chosen: number;
  /** The followed body, kept so another hand needs no second reading */
  samples: BodySample[];
  shots: Shot[];
  state: 'waiting' | 'looking' | 'following' | 'done' | 'nobody' | 'far' | 'failed';
  progress: number;
  /** What Padel Shot Cutter says about this clip */
  pack?: PackShot;
}

export const newClip = (file: File): Clip => ({
  id: crypto.randomUUID(),
  name: file.name,
  file,
  url: URL.createObjectURL(file),
  players: [],
  chosen: -1,
  samples: [],
  shots: [],
  state: 'waiting',
  progress: 0,
});

export const packClip = (file: File, shot: PackShot): Clip => ({ ...newClip(file), name: packName(shot), pack: shot });

/** Me in a clip of a pack, from the place the cutter noted; null when I am not readable there. */
export const findMe = async (clip: Clip, signal: AbortSignal): Promise<Player | null> => {
  const { pack } = clip;
  if (!pack) return null;
  const places = [0, -0.3, 0.3, -0.7, 0.7, -1.2].flatMap((d) => {
    const box = placeAt(pack, pack.hit + d);
    return box ? [{ time: pack.hit + d, box }] : [];
  });
  return places.length ? withReader(clip.url, (video) => playerAt(video, places, signal), signal) : null;
};

export const lookForPlayers = (clip: Clip, signal: AbortSignal, onProgress: (share: number) => void) =>
  withReader(clip.url, (video) => findPlayers(video, signal, onProgress), signal);

export const follow = (
  clip: Clip,
  player: Player,
  signal: AbortSignal,
  onProgress: (share: number) => void,
  stopped: () => boolean,
  /** The player is the one the cutter followed, so its places help */
  trusted = false
): Promise<BodySample[]> => {
  const { pack } = clip;
  const part = pack && { ...around(pack), placeAt: trusted ? (t: number) => placeAt(pack, t) : undefined };
  return withReader(clip.url, (video) => followPlayer(video, player, signal, onProgress, stopped, part), signal);
};
