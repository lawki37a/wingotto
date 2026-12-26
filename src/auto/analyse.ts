import { withReader } from '../utils/videoEvidence';
import { findPlayers, followPlayer, type Player } from './clipReader';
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

export const lookForPlayers = (clip: Clip, signal: AbortSignal, onProgress: (share: number) => void) =>
  withReader(clip.url, (video) => findPlayers(video, signal, onProgress), signal);

export const follow = (
  clip: Clip,
  player: Player,
  signal: AbortSignal,
  onProgress: (share: number) => void,
  stopped: () => boolean
): Promise<BodySample[]> =>
  withReader(clip.url, (video) => followPlayer(video, player, signal, onProgress, stopped), signal);
