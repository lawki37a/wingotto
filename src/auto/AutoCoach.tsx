import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, ArrowRight, CheckCircle2, Loader2, Scissors, Trash2, Trophy, Video } from 'lucide-react';
import type { Handedness } from '../types/padel';
import { AddShot, type AddShotClip } from './AddShot';
import { advise, asGroup, cueFor, groupInfo, groupOf, GROUPS, type Group as ShotGroup } from './advice';
import { findMe, follow as followClip, lookForPlayers, newClip, packClip, type Clip } from './analyse';
import { loadModels, pickMostVisible, pickMyPlayers, pickSame } from './clipReader';
import { loadMine, loadPros, removeMine, removePro, saveMine, savePro, savedTooFar, tooFarToMeasure, type ProClip } from './library';
import { focusFromLink, MAXIMUS_FOCUS, maximusLink, sortByFocus, type MaximusKey } from './maximus';
import { focusFirst, LIST, matchFiles, packShots, parsePack } from './pack';
import { GroupSelect, ShotBrowser, type MyShot, type ProShot } from './ShotBrowser';
import { mayBeVideo, videoAccept } from '../utils/videoFiles';
import { findProShots, findShots, guessSettings, shotAt, SLOW_MOTION, type ProSettings, type Shot } from './shots';

const HAND_KEY = 'wingotto.myHandedness';

function savedHand(): Handedness {
  try {
    return localStorage.getItem(HAND_KEY) === 'left' ? 'left' : 'right';
  } catch {
    return 'right';
  }
}

type Group = 'me' | 'pro';

interface QueueJob {
  group: Group;
  clips: Clip[];
  chosen?: number;
  forceFar?: boolean;
  /** From Padel Shot Cutter: every clip says where I am */
  pack?: boolean;
}

export function AutoCoach({ onManual }: { onManual: () => void }) {
  const [mine, setMine] = useState<Clip[]>([]);
  const [incoming, setIncoming] = useState<Clip[]>([]);
  const [pros, setPros] = useState<ProClip[]>([]);
  const [hand, setHand] = useState<Handedness>(savedHand);
  const [busy, setBusy] = useState(false);
  const [queuedCount, setQueuedCount] = useState(0);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');

  const queueRef = useRef<QueueJob[]>([]);
  const drainingRef = useRef(false);
  const activeJobRef = useRef<AbortController | null>(null);
  const activeClipRef = useRef<{ group: Group; id: string } | null>(null);
  const stopRef = useRef(false);
  const unmountedRef = useRef(false);

  const mineRef = useRef(mine);
  const handRef = useRef(hand);
  mineRef.current = mine;
  handRef.current = hand;

  /** Hand and speed the person already set for a pro clip, kept when it is read again */
  const known = useRef(new Map<string, ProSettings>());
  /** My clips as they were last kept on this phone */
  const stored = useRef(new Map<string, Clip>());

  useEffect(() => {
    unmountedRef.current = false;
    loadPros()
      .then(setPros)
      .catch(() => setError('Saved pro clips cannot be opened in this browser window.'));
    loadMine()
      .then((clips) => {
        for (const c of clips) stored.current.set(c.id, c);
        setMine((all) => [...clips.filter((c) => !all.some((a) => a.id === c.id)), ...all]);
      })
      .catch(() => undefined);
    return () => {
      unmountedRef.current = true;
      queueRef.current = [];
      activeJobRef.current?.abort();
    };
  }, []);

  // Keep the result for next time. The video is written once, later changes only touch the shots.
  useEffect(() => {
    mine.forEach((c, i) => {
      const last = stored.current.get(c.id);
      if (c.state !== 'done' || last === c) return;
      stored.current.set(c.id, c);
      saveMine(c, i, !last).catch(() => {
        stored.current.delete(c.id);
        setError('Your result works now, but there is no space to keep it on this phone. Save it in Maximus before you close Wingotto.');
      });
    });
  }, [mine]);

  // Keep the phone awake: the browser pauses the work when the screen turns off.
  useEffect(() => {
    if (!busy || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let over = false;
    navigator.wakeLock
      .request('screen')
      .then((l) => {
        if (over) void l.release();
        else lock = l;
      })
      .catch(() => undefined);
    return () => {
      over = true;
      void lock?.release();
    };
  }, [busy]);

  const change = useCallback((group: Group, id: string, part: Partial<Clip>) => {
    (group === 'me' ? setMine : setIncoming)((all) => all.map((c) => (c.id === id ? { ...c, ...part } : c)));
  }, []);

  const syncQueuedCount = useCallback(() => {
    const count = queueRef.current.reduce((sum, j) => sum + j.clips.length, 0);
    setQueuedCount(count);
  }, []);

  /** Follow one player in a clip and store the detected shots. */
  const followOne = useCallback(
    async (group: Group, clip: Clip, chosen: number, withHand: Handedness, signal: AbortSignal, forceFar = false, trusted = false) => {
      if (group === 'pro' && !forceFar && tooFarToMeasure(clip.players[chosen].height)) {
        change(group, clip.id, { chosen, state: 'far', progress: 0, shots: [] });
        return;
      }
      activeClipRef.current = { group, id: clip.id };
      change(group, clip.id, { chosen, state: 'following', progress: 0, shots: [] });
      stopRef.current = false;
      try {
        const samples = await followClip(
          clip,
          clip.players[chosen],
          signal,
          (progress) => change(group, clip.id, { progress }),
          () => stopRef.current,
          trusted
        );
        if (!samples.some((s) => s.landmarks)) throw new Error('Player lost');
        const settings = known.current.get(clip.id) ?? guessSettings(samples);
        const shots = group === 'me' ? shotsOf(clip, samples, withHand) : findProShots(samples, settings);
        change(group, clip.id, { samples, shots, state: 'done', progress: 1 });
        if (group === 'pro') {
          const saved: ProClip = {
            id: clip.id,
            name: clip.name,
            blob: clip.file,
            samples,
            settings,
            shots,
            savedAt: new Date().toISOString(),
            ...(forceFar ? { allowFar: true } : {}),
          };
          try {
            await savePro(saved);
          } catch {
            setError('This pro clip works now, but there is no space to keep it on this phone.');
          }
          setPros((all) => [...all.filter((p) => p.id !== saved.id), saved]);
        }
      } catch {
        if (!signal.aborted) change(group, clip.id, { state: 'failed' });
        else if (!unmountedRef.current) {
          change(group, clip.id, { state: clip.players.length > 0 ? 'nobody' : 'failed', progress: 0 });
        }
      }
    },
    [change]
  );

  /** The clips of a pack, one after the other, so the first results are there while the rest is read. */
  const readPack = useCallback(
    async (clips: Clip[]) => {
      // Every clip its own controller: Skip leaves out one clip, not the whole pack.
      const next = (clip: Clip) => {
        activeClipRef.current = { group: 'me', id: clip.id };
        change('me', clip.id, { state: 'looking', progress: 0 });
        return (activeJobRef.current = new AbortController()).signal;
      };
      const later: Clip[] = [];
      for (const clip of clips) {
        if (unmountedRef.current) return;
        const signal = next(clip);
        const me = await findMe(clip, signal).catch(() => null);
        if (signal.aborted) change('me', clip.id, { state: 'failed' });
        else if (me) {
          clip.players = [me];
          change('me', clip.id, { players: clip.players });
          await followOne('me', clip, 0, handRef.current, signal, false, true);
        } else {
          later.push(clip);
          change('me', clip.id, { state: 'waiting' });
        }
      }
      // Where the place did not help, my clothes in the other clips do.
      const looks = clips.flatMap((c) => c.players.map((p) => p.look));
      for (const clip of later) {
        if (unmountedRef.current) return;
        const signal = next(clip);
        try {
          clip.players = await lookForPlayers(clip, signal, (progress) => change('me', clip.id, { progress }));
        } catch {
          change('me', clip.id, { state: 'failed', progress: 0 });
          continue;
        }
        change('me', clip.id, { players: clip.players, progress: 0 });
        const pick = pickSame(looks, clip.players);
        if (pick) await followOne('me', clip, clip.players.indexOf(pick), handRef.current, signal);
        else change('me', clip.id, { state: 'nobody' });
      }
    },
    [change, followOne]
  );

  const drainQueue = useCallback(async () => {
    if (drainingRef.current) return;
    drainingRef.current = true;
    setError('');
    setBusy(true);
    try {
      await loadModels();
    } catch {
      drainingRef.current = false;
      setBusy(false);
      queueRef.current = [];
      syncQueuedCount();
      if (!unmountedRef.current) {
        setError('Wingotto could not load. Check your internet connection and try again.');
      }
      return;
    }

    while (queueRef.current.length > 0 && !unmountedRef.current) {
      const job = queueRef.current.shift()!;
      syncQueuedCount();
      const controller = new AbortController();
      activeJobRef.current = controller;

      try {
        if (job.chosen !== undefined) {
          await followOne(job.group, job.clips[0], job.chosen, handRef.current, controller.signal, job.forceFar);
          continue;
        }

        if (job.pack) {
          await readPack(job.clips);
          continue;
        }

        for (const clip of job.clips) {
          if (controller.signal.aborted || unmountedRef.current) break;
          activeClipRef.current = { group: job.group, id: clip.id };
          change(job.group, clip.id, { state: 'looking', progress: 0 });
          try {
            clip.players = await lookForPlayers(clip, controller.signal, (progress) =>
              change(job.group, clip.id, { progress })
            );
            change(job.group, clip.id, { players: clip.players, state: 'waiting', progress: 0 });
          } catch {
            if (controller.signal.aborted) {
              if (!unmountedRef.current) change(job.group, clip.id, { state: 'failed', progress: 0 });
              break;
            }
            change(job.group, clip.id, { state: 'failed', progress: 0 });
          }
        }

        if (controller.signal.aborted || unmountedRef.current) continue;

        if (job.group === 'me') {
          const existing = mineRef.current.filter((c) => !job.clips.some((jc) => jc.id === c.id));
          const pool = [...existing, ...job.clips];
          const picks = pickMyPlayers(pool.map((c) => c.players));
          for (const clip of job.clips) {
            if (controller.signal.aborted || unmountedRef.current) break;
            if (!clip.players.length) {
              change('me', clip.id, { state: 'nobody' });
              continue;
            }
            const pick = picks[pool.indexOf(clip)];
            if (!pick) change('me', clip.id, { state: 'nobody' });
            else await followOne('me', clip, clip.players.indexOf(pick), handRef.current, controller.signal);
          }
        } else {
          for (const clip of job.clips) {
            if (controller.signal.aborted || unmountedRef.current) break;
            if (!clip.players.length) {
              change('pro', clip.id, { state: 'nobody' });
              continue;
            }
            const closePlayers = clip.players.filter((p) => !tooFarToMeasure(p.height));
            const pick = pickMostVisible(closePlayers) ?? pickMostVisible(clip.players);
            if (!pick) {
              change('pro', clip.id, { state: 'nobody' });
            } else {
              await followOne('pro', clip, clip.players.indexOf(pick), handRef.current, controller.signal, job.forceFar);
            }
          }
        }
      } finally {
        activeJobRef.current = null;
        activeClipRef.current = null;
      }
    }

    drainingRef.current = false;
    if (!unmountedRef.current) {
      setBusy(false);
      syncQueuedCount();
    }
  }, [change, followOne, readPack, syncQueuedCount]);

  const enqueue = useCallback(
    (group: Group, clips: Clip[]) => {
      if (!clips.length) return;
      if (group === 'me') setMine((all) => [...all, ...clips]);
      else setIncoming((all) => [...all.filter((c) => !clips.some((n) => n.id === c.id)), ...clips]);
      queueRef.current.push({ group, clips });
      syncQueuedCount();
      void drainQueue();
    },
    [drainQueue, syncQueuedCount]
  );

  const addVideos = (group: Group, files: File[]) => {
    if (!files.length) return;
    const videos = files.filter(mayBeVideo);
    setError(videos.length ? '' : 'That is not a video. Please pick a video file.');
    setNote(videos.length && videos.length < files.length ? 'Some files were not videos and were left out.' : '');
    enqueue(group, videos.map(newClip));
  };

  /** The files of a Shot Cutter pack, in any order. A new pack takes the place of the last one. */
  const addPack = useCallback(
    async (files: File[]) => {
      setError('');
      setNote('');
      if (!files.length) return;
      const lists = files.filter((f) => /\.json|\.txt$/i.test(f.name) || f.type === 'application/json');
      const packs = (await Promise.all(lists.map((f) => f.text().then(parsePack, () => null)))).filter((p) => p !== null);
      if (!packs.length) {
        setError(`Please select ${LIST} together with the clips. It is in the same folder and tells Wingotto where you are.`);
        return;
      }
      // With an old list among them, the one that fits most clips counts.
      const [best] = packs.map((pack) => ({ pack, clips: matchFiles(pack, files) })).sort((a, b) => b.clips.length - a.clips.length);
      const { pack, clips } = best;
      if (!clips.length) {
        setError(`The clips are missing. Select them together with ${LIST}: hold one, then tap “Select all”.`);
        return;
      }
      const before = mineRef.current.filter((c) => c.pack);
      const same = before.filter((c) => c.pack!.pack === pack.id && c.state === 'done');
      const old = before.filter((c) => !same.includes(c));
      if (before.some((c) => c.state === 'looking' || c.state === 'following' || c.state === 'waiting')) {
        setError('Wingotto is still reading a pack. Wait until it is done, or tap Skip.');
        return;
      }
      const fresh = focusFirst(clips.filter(({ shot }) => !same.some((c) => c.pack!.file === shot.file)), focusFromLink());
      for (const c of old) {
        stored.current.delete(c.id);
        URL.revokeObjectURL(c.url);
        removeMine(c.id).catch(() => undefined);
      }
      const added = fresh.map(({ shot, file }) => packClip(file, shot));
      setMine((all) => [...added, ...all.filter((c) => !old.some((o) => o.id === c.id))]);
      const missing = pack.shots.length - clips.length;
      setNote(
        [
          added.length ? `${added.length === 1 ? '1 clip' : `${added.length} clips`} from Shot Cutter.` : 'You already have these clips.',
          missing > 0 ? `${missing} of ${pack.shots.length} clips of this pack ${missing === 1 ? 'was' : 'were'} not selected.` : '',
        ]
          .filter(Boolean)
          .join(' ')
      );
      if (!added.length) return;
      queueRef.current.push({ group: 'me', clips: added, pack: true });
      syncQueuedCount();
      void drainQueue();
    },
    [drainQueue, syncQueuedCount]
  );

  const choose = useCallback(
    (group: Group, clip: Clip, chosen: number, forceFar = false) => {
      change(group, clip.id, { state: 'waiting', chosen, progress: 0 });
      queueRef.current.push({ group, clips: [clip], chosen, forceFar });
      syncQueuedCount();
      void drainQueue();
    },
    [change, drainQueue, syncQueuedCount]
  );

  const skipCurrent = () => {
    activeJobRef.current?.abort();
  };

  const changeHand = (h: Handedness) => {
    if (h === hand) return;
    setHand(h);
    try {
      localStorage.setItem(HAND_KEY, h);
    } catch {
      // Private window: the choice just is not remembered.
    }
    setMine((all) =>
      all.map((c) => {
        if (!c.samples.length) return c;
        // Shots I added myself stay, measured with the other hand.
        const own = c.shots.flatMap((s) => (s.added ? (shotAt(c.samples, s.time, h, s) ?? []) : []));
        return { ...c, shots: mergeShots(shotsOf(c, c.samples, h), own) };
      })
    );
  };

  const updatePro = (next: ProClip) => {
    setPros((all) => all.map((p) => (p.id === next.id ? next : p)));
    savePro(next).catch(() => setError('This change could not be saved on this phone.'));
  };

  const setPro = (clip: ProClip, part: Partial<ProSettings>) => {
    const settings = { ...clip.settings, ...part };
    updatePro({ ...clip, settings, shots: findProShots(clip.samples, settings) });
  };

  const editShots = (group: Group, id: string, edit: (shots: Shot[]) => Shot[]) => {
    if (group === 'me') {
      setMine((all) => all.map((c) => (c.id === id ? { ...c, shots: edit(c.shots) } : c)));
      return;
    }
    const clip = pros.find((p) => p.id === id);
    if (!clip) return;
    updatePro({ ...clip, shots: edit(clip.shots) });
  };

  const addMissedMine = (clip: AddShotClip, time: number, group: ShotGroup): boolean => {
    const found = mine.find((c) => c.id === clip.id);
    if (!found) return false;
    const info = groupInfo(group);
    const shot = shotAt(found.samples, time, hand, { kind: info.kind, side: info.side });
    if (!shot) return false;
    editShots('me', found.id, (all) => mergeShots(all, [shot]));
    setPicked('all');
    setSelected(`${found.id} ${shot.time}`);
    return true;
  };

  const addMissedPro = (clip: AddShotClip, time: number, group: ShotGroup): boolean => {
    const found = pros.find((p) => p.id === clip.id);
    if (!found) return false;
    const info = groupInfo(group);
    const shot = shotAt(found.samples, time, found.settings.hand, { kind: info.kind, side: info.side });
    if (!shot) return false;
    const withSlow = found.settings.slow > 1 ? { ...shot, slow: found.settings.slow } : shot;
    updatePro({ ...found, shots: mergeShots(found.shots, [withSlow]) });
    return true;
  };

  const deleteMine = (clip: Clip) => {
    setMine((all) => all.filter((c) => c.id !== clip.id));
    stored.current.delete(clip.id);
    URL.revokeObjectURL(clip.url);
    removeMine(clip.id).catch(() => setError('This video could not be removed.'));
  };

  const deletePro = (id: string) => {
    setPros((all) => all.filter((p) => p.id !== id));
    setIncoming((all) => all.filter((c) => c.id !== id));
    removePro(id).catch(() => setError('This pro clip could not be removed.'));
  };

  const dismissIncoming = (id: string) => {
    const found = incoming.find((c) => c.id === id);
    if (found) URL.revokeObjectURL(found.url);
    setIncoming((all) => all.filter((c) => c.id !== id));
  };

  const usable = useMemo(() => pros.filter((p) => p.allowFar || !savedTooFar(p.samples)), [pros]);
  const farSavedPros = useMemo(() => pros.filter((p) => !usable.includes(p)), [pros, usable]);
  /** Clips read by the first version, which did not look for the ball */
  const oldPros = usable.filter((p) => !p.samples.some((x) => x.balls));
  const readAgain = () => {
    for (const p of oldPros) known.current.set(p.id, p.settings);
    enqueue('pro', oldPros.map((p) => ({ ...newClip(new File([p.blob], p.name, { type: p.blob.type })), id: p.id })));
  };

  const myShots = useMemo(() => mine.flatMap((c) => c.shots), [mine]);
  const proShots = useMemo(() => usable.flatMap((p) => p.shots), [usable]);
  const [wanted, setWanted] = useState<MaximusKey[]>(focusFromLink);
  useEffect(() => {
    const read = () => setWanted(focusFromLink());
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);
  const results = useMemo(() => sortByFocus(advise(myShots, proShots), wanted), [myShots, proShots, wanted]);
  const browse = useMemo<MyShot[]>(
    () => mine.flatMap((c) => c.shots.map((shot) => ({ key: `${c.id} ${shot.time}`, clipId: c.id, clipName: c.name, url: c.url, shot }))),
    [mine]
  );
  const proUrls = useProUrls(pros);
  const browserPros = useMemo<ProShot[]>(
    () =>
      usable.flatMap((p) =>
        p.shots.map((shot) => ({
          clipId: p.id,
          clipName: p.name,
          hand: p.settings.hand,
          url: proUrls.get(p.id)!,
          shot,
        }))
      ),
    [usable, proUrls]
  );

  const [picked, setPicked] = useState<ShotGroup | 'all'>('all');
  const [selected, setSelected] = useState('');
  // A kind can disappear when its last shot gets another name.
  const shownGroup = picked !== 'all' && results.some((r) => r.group === picked) ? picked : 'all';
  const first = results.find((r) => r.fix.length);
  const inLine = Math.max(queuedCount, [...mine, ...incoming].filter((c) => c.state === 'waiting').length);
  const working = busy ? [...mine, ...incoming].find((c) => c.state === 'looking' || c.state === 'following') : null;

  const hasAnyClips = mine.length > 0 || pros.length > 0 || incoming.length > 0;
  const mineStatus = useMemo(() => {
    const reading = mine.some((c) => c.state === 'looking' || c.state === 'following' || c.state === 'waiting');
    if (reading && !myShots.length) return 'Reading…';
    if (myShots.length > 0) return count(myShots.length);
    if (mine.some((c) => c.state === 'nobody' || c.state === 'failed')) return 'Needs a tap';
    if (mine.length > 0) return 'No shots yet';
    return 'Tap to upload';
  }, [mine, myShots.length]);

  const proStatus = useMemo(() => {
    const reading = incoming.some((c) => !pros.some((p) => p.id === c.id) && (c.state === 'looking' || c.state === 'following' || c.state === 'waiting'));
    if (reading && !proShots.length) return 'Reading…';
    if (proShots.length > 0) return count(proShots.length);
    if (incoming.some((c) => !pros.some((p) => p.id === c.id) && (c.state === 'nobody' || c.state === 'far' || c.state === 'failed')))
      return 'Needs a tap';
    if (usable.length > 0) return 'Pick shot';
    return 'Add pro clip';
  }, [incoming, pros, proShots.length, usable.length]);

  const pendingIncoming = incoming.filter((c) => !pros.some((p) => p.id === c.id));
  const actionMine = mine.filter((c) => c.state === 'nobody' || c.state === 'failed');
  const actionIncoming = pendingIncoming.filter((c) => c.state === 'nobody' || c.state === 'far' || c.state === 'failed');
  const emptyPros = usable.filter((p) => p.shots.length === 0);
  const needsAction = actionMine.length > 0 || actionIncoming.length > 0 || emptyPros.length > 0 || farSavedPros.length > 0;

  return (
    <div className="min-h-dvh bg-[#0B0F17] text-[#F3F5F8] safe-bottom">
      <header className="sticky top-0 z-20 border-b border-[#1F2937] bg-[#0E131D]/95 backdrop-blur-md safe-top">
        <div className="max-w-[760px] mx-auto px-4 h-14 flex items-center justify-between gap-3">
          <span className="font-display text-2xl font-bold tracking-tight">Wingotto</span>
          <div role="group" aria-label="Playing hand" className="flex items-center rounded-xl bg-[#0B0F17] p-0.5 border border-[#233046]">
            {(['right', 'left'] as const).map((h) => (
              <button
                key={h}
                type="button"
                aria-pressed={hand === h}
                onClick={() => changeHand(h)}
                className={`min-h-[44px] min-w-[54px] px-3 rounded-[10px] text-xs font-semibold cursor-pointer transition-colors ${
                  hand === h ? 'bg-[#C6F135] text-[#0B0F17]' : 'text-[#CBD5E1]'
                }`}
              >
                {h === 'right' ? 'Right' : 'Left'}
              </button>
            ))}
          </div>
        </div>
      </header>

      <main className="max-w-[760px] mx-auto px-4 py-4 space-y-5">
        <section className="space-y-3" aria-label="Upload clips">
          {!hasAnyClips && (
            <div className="space-y-1 pt-1">
              <h1 className="text-2xl font-bold leading-tight text-balance">Compare your shot with a pro</h1>
              <p className="text-sm text-[#CBD5E1]">Upload your clip and any pro clip. Everything stays on your phone.</p>
              {wanted.length > 0 && (
                <p className="text-xs text-[#94A3B8] pt-1">
                  Focus from Maximus: <strong className="text-[#E2E8F0]">{wanted.map((k) => MAXIMUS_FOCUS[k]).join(', ')}</strong>
                </p>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <SlotPicker
              label="My clip"
              status={mineStatus}
              compact={hasAnyClips}
              tone="mine"
              filled={myShots.length > 0}
              onFiles={(f) => addVideos('me', f)}
            />
            <SlotPicker
              label="Pro clip"
              status={proStatus}
              compact={hasAnyClips}
              tone="pro"
              filled={proShots.length > 0}
              onFiles={(f) => addVideos('pro', f)}
            />
          </div>

          <PackPicker onFiles={(f) => void addPack(f)} />
          {note && (
            <p role="status" className="text-xs text-[#CBD5E1] text-center">
              {note}
            </p>
          )}

          {!hasAnyClips && (
            <p className="text-xs text-[#94A3B8] text-center">
              Best: one short rally filmed from behind the court, landscape.
            </p>
          )}
        </section>

        {error && (
          <p role="alert" className="rounded-xl border border-[#FBBF24]/40 bg-[#FBBF24]/10 px-3 py-2.5 text-sm text-[#FDE68A]">
            {error}
          </p>
        )}

        {busy && (
          <section aria-live="polite" className="rounded-xl border border-[#233046] bg-[#121824] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="flex items-center gap-2 text-sm font-semibold min-w-0">
                <Loader2 className="w-4 h-4 shrink-0 animate-spin text-[#C6F135]" aria-hidden="true" />
                <span className="truncate">
                  {!working
                    ? 'Getting ready…'
                    : working.state === 'looking'
                      ? `Finding players in ${working.name}`
                      : `Reading shots in ${working.name}`}
                </span>
              </p>
              {inLine > 0 && (
                <span className="shrink-0 rounded-full bg-[#1F2937] px-2 py-0.5 text-[11px] font-semibold text-[#CBD5E1] tabular-nums">
                  +{inLine} queued
                </span>
              )}
            </div>
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round((working?.progress ?? 0) * 100)}
              className="h-2 rounded-full bg-[#1F2937] overflow-hidden"
            >
              <div className="h-full bg-[#C6F135] transition-[width] duration-150" style={{ width: `${(working?.progress ?? 0) * 100}%` }} />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-[#94A3B8]">
                Keep this screen open. {working && <TimeLeft key={working.id + working.state} progress={working.progress} />}
              </p>
              <div className="flex items-center gap-2">
                {working?.state === 'following' && (
                  <button type="button" className="tool text-xs px-2.5" onClick={() => (stopRef.current = true)}>
                    Stop &amp; use so far
                  </button>
                )}
                {working && (
                  <button type="button" className="tool text-xs px-2.5" onClick={skipCurrent}>
                    Skip
                  </button>
                )}
              </div>
            </div>
          </section>
        )}

        {needsAction && (
          <section className="rounded-xl border border-[#FBBF24]/40 bg-[#121824] p-3.5 space-y-4" aria-label="Action needed">
            <div className="flex items-center gap-2 text-sm font-bold text-[#FBBF24]">
              <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
              Action needed
            </div>

            {actionMine.map((c) => (
              <ClipCard
                key={c.id}
                clip={c}
                question={`Tap yourself in ${c.name}`}
                busy={false}
                onChoose={(i) => choose('me', c, i)}
                onRemove={() => deleteMine(c)}
              />
            ))}

            {actionIncoming.map((c) => (
              <ClipCard
                key={c.id}
                clip={c}
                question={c.state === 'far' ? `Pro looks far away in ${c.name}` : `Tap the pro in ${c.name}`}
                busy={false}
                onChoose={(i) => choose('pro', c, i, c.state === 'far')}
                onUseAnyway={
                  c.state === 'far' && c.players.length > 0
                    ? () => choose('pro', c, c.chosen >= 0 ? c.chosen : 0, true)
                    : undefined
                }
                onRemove={() => dismissIncoming(c.id)}
              />
            ))}

            {farSavedPros.map((p) => (
              <div key={p.id} className="space-y-2 border-t border-[#1F2937] pt-3 first:border-t-0 first:pt-0">
                <p className="text-sm font-semibold truncate">Pro looks far away in {p.name}</p>
                <p className="text-xs text-[#CBD5E1]">Angles can be rougher on wide shots, or pick a closer clip.</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="tool" onClick={() => updatePro({ ...p, allowFar: true })}>
                    Use anyway
                  </button>
                  <button type="button" className="tool" onClick={() => deletePro(p.id)}>
                    <Trash2 className="w-4 h-4" aria-hidden="true" /> Remove
                  </button>
                </div>
              </div>
            ))}

            {emptyPros.map((p) => {
              const url = proUrls.get(p.id);
              return (
                <div key={p.id} className="space-y-2 border-t border-[#1F2937] pt-3 first:border-t-0 first:pt-0">
                  <p className="text-sm font-semibold truncate">No shot auto-found in {p.name}</p>
                  <p className="text-xs text-[#CBD5E1]">Slide to the pro’s hit moment and add it so you can compare right away.</p>
                  {url && (
                    <AddShot
                      clips={[{ id: p.id, name: p.name, url }]}
                      onAdd={addMissedPro}
                      successText="Added pro shot. Comparing above!"
                    />
                  )}
                </div>
              );
            })}
          </section>
        )}

        {browse.length > 0 && (
          <div className="space-y-3">
            {results.length > 1 && first && shownGroup !== first.group && (
              <button
                type="button"
                onClick={() => {
                  setPicked(first.group);
                  setSelected('');
                }}
                className="w-full min-h-[44px] rounded-xl border border-[#FBBF24]/35 bg-[#FBBF24]/10 px-3 py-2 flex items-center justify-between gap-2 text-left cursor-pointer"
              >
                <span className="text-xs font-semibold text-[#FDE68A] truncate">
                  Top focus: <span className="text-[#F8FAFC]">{cueFor(first.fix[0].rule, first.group, hand)}</span>
                </span>
                <ArrowRight className="w-4 h-4 shrink-0 text-[#FBBF24]" aria-hidden="true" />
              </button>
            )}

            <ShotBrowser
              shots={browse}
              pros={browserPros}
              results={results}
              hand={hand}
              group={shownGroup}
              selected={selected}
              onGroup={(g) => {
                setPicked(g);
                setSelected('');
              }}
              onSelect={setSelected}
              onRename={(s, g) => {
                editShots('me', s.clipId, (all) => all.map((x) => (x.time === s.shot.time ? { ...x, ...asGroup(g) } : x)));
                if (picked !== 'all') setPicked(g);
                setSelected(s.key);
              }}
              onRemove={(s) => editShots('me', s.clipId, (all) => all.filter((x) => x.time !== s.shot.time))}
              onMatchProShot={(clipId, shotTime, group) => {
                const clip = pros.find((p) => p.id === clipId);
                if (!clip) return;
                updatePro({
                  ...clip,
                  shots: clip.shots.map((x) => (x.time === shotTime ? { ...x, ...asGroup(group) } : x)),
                });
              }}
              onToggleProHand={(clipId) => {
                const clip = pros.find((p) => p.id === clipId);
                if (!clip) return;
                setPro(clip, { hand: clip.settings.hand === 'right' ? 'left' : 'right' });
              }}
            />
          </div>
        )}

        {!busy && mine.some((c) => c.state === 'done') && !myShots.length && (
          <p className="rounded-xl border border-[#233046] bg-[#121824] p-3.5 text-sm text-[#CBD5E1]">
            No clear shots found yet. Short clips with you larger in frame work best—or add the hit moment below.
          </p>
        )}

        {!busy && results.length > 0 && (
          <div className="rounded-xl border border-[#233046] bg-[#121824] p-3.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold">Save progress in Maximus</p>
              <p className="text-xs text-[#94A3B8]">Sends text cues only. Videos stay on your phone.</p>
            </div>
            <a
              href={maximusLink(results, hand)}
              target="_blank"
              rel="noopener"
              className="tool primary shrink-0 px-4 whitespace-nowrap"
            >
              Save
            </a>
          </div>
        )}

        {!busy && mine.some((c) => c.state === 'done') && (
          <details className="border-t border-[#1F2937] pt-2">
            <summary className="min-h-[44px] flex items-center font-semibold text-sm cursor-pointer">
              Missed a shot? Add it
            </summary>
            <AddShot
              clips={mine.filter((c) => c.state === 'done').map((c) => ({ id: c.id, name: c.name, url: c.url }))}
              onAdd={addMissedMine}
            />
          </details>
        )}

        {hasAnyClips && (
          <details className="border-t border-[#1F2937] pt-2">
            <summary className="min-h-[44px] flex items-center font-semibold text-sm cursor-pointer">
              Manage clips ({mine.length + pros.length + pendingIncoming.length})
            </summary>
            <div className="space-y-5 pt-2 pb-3">
              {mine.length > 0 && (
                <div className="space-y-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wide text-[#94A3B8]">My videos</h2>
                  {mine.map((c) => (
                    <ClipCard
                      key={c.id}
                      clip={c}
                      question="Tap yourself"
                      busy={false}
                      onChoose={(i) => choose('me', c, i)}
                      onRemove={() => deleteMine(c)}
                    />
                  ))}
                </div>
              )}

              <div className="space-y-2">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-[#94A3B8]">Pro clips</h2>
                {oldPros.length > 0 && !busy && (
                  <button type="button" className="tool w-full" onClick={readAgain}>
                    Re-read {oldPros.length === 1 ? 'pro clip' : `${oldPros.length} pro clips`} with ball detection
                  </button>
                )}
                {pendingIncoming.map((c) => (
                  <ClipCard
                    key={c.id}
                    clip={c}
                    question="Tap the pro"
                    busy={false}
                    onChoose={(i) => choose('pro', c, i, c.state === 'far')}
                    onUseAnyway={
                      c.state === 'far' && c.players.length > 0
                        ? () => choose('pro', c, c.chosen >= 0 ? c.chosen : 0, true)
                        : undefined
                    }
                    onRemove={() => dismissIncoming(c.id)}
                  />
                ))}
                {pros.map((p) => {
                  const fresh = incoming.find((c) => c.id === p.id);
                  const url = proUrls.get(p.id);
                  return (
                    <details key={p.id} className="border-t border-[#1F2937] pt-2">
                      <summary className="min-h-[44px] flex items-center justify-between gap-3 cursor-pointer text-sm">
                        <span className="truncate font-medium">{p.name}</span>
                        <span className="shrink-0 text-xs text-[#94A3B8]">{count(p.shots.length)}</span>
                      </summary>
                      <div className="space-y-3 pb-2 pt-1">
                        {fresh && fresh.players.length > 0 && (
                          <Players
                            clip={fresh}
                            question="Wrong player? Tap the pro"
                            busy={false}
                            onChoose={(i) => choose('pro', fresh, i, !!p.allowFar)}
                          />
                        )}
                        <div className="flex flex-wrap items-center gap-2">
                          {(['right', 'left'] as const).map((h) => (
                            <button
                              key={h}
                              type="button"
                              className="tool"
                              aria-pressed={p.settings.hand === h}
                              onClick={() => setPro(p, { hand: h })}
                            >
                              {h === 'right' ? 'Right-handed' : 'Left-handed'}
                            </button>
                          ))}
                          <button
                            type="button"
                            className="tool"
                            aria-pressed={p.settings.slow > 1}
                            onClick={() => setPro(p, { slow: p.settings.slow > 1 ? 1 : SLOW_MOTION })}
                          >
                            Slow motion
                          </button>
                        </div>
                        {p.shots.length > 0 && (
                          <div className="space-y-2">
                            <p className="text-xs text-[#CBD5E1]">Set all shots in this clip to</p>
                            <div className="flex flex-wrap gap-2">
                              {GROUPS.map((k) => (
                                <button
                                  key={k.id}
                                  type="button"
                                  className="tool text-xs"
                                  aria-pressed={p.shots.every((s) => groupOf(s) === k.id)}
                                  onClick={() => updatePro({ ...p, shots: p.shots.map((s) => ({ ...s, ...asGroup(k.id) })) })}
                                >
                                  {k.id === 'overhead' ? 'Overheads' : k.plural}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                        <Shots shots={p.shots} onEdit={(edit) => editShots('pro', p.id, edit)} />
                        {url && (
                          <details className="border-t border-[#1F2937] pt-2">
                            <summary className="min-h-[40px] flex items-center text-xs font-semibold cursor-pointer text-[#CBD5E1]">
                              Add a shot in this pro clip
                            </summary>
                            <AddShot
                              clips={[{ id: p.id, name: p.name, url }]}
                              onAdd={addMissedPro}
                              successText="Added pro shot."
                            />
                          </details>
                        )}
                        <button type="button" className="tool" onClick={() => deletePro(p.id)}>
                          <Trash2 className="w-4 h-4" aria-hidden="true" /> Remove this clip
                        </button>
                      </div>
                    </details>
                  );
                })}
                {!pros.length && !pendingIncoming.length && (
                  <p className="text-xs text-[#94A3B8]">No pro clips saved yet.</p>
                )}
              </div>
            </div>
          </details>
        )}

        <footer className="border-t border-[#1F2937] pt-4 flex items-center justify-between gap-3 text-xs text-[#94A3B8]">
          <span>Your videos stay on this phone.</span>
          <button type="button" className="min-h-[44px] px-2 text-[#94A3B8] underline underline-offset-4 cursor-pointer" onClick={onManual}>
            Manual tools (German)
          </button>
        </footer>
      </main>
    </div>
  );
}

/** One shot per moment: what I pointed at myself goes before what was found there. */
const mergeShots = (found: Shot[], own: Shot[]) =>
  [...found.filter((s) => !own.some((o) => Math.abs(o.time - s.time) < 0.4)), ...own].sort((a, b) => a.time - b.time);

/** A clip of a pack has one shot that is mine; in any other video Wingotto looks for all of them. */
const shotsOf = (clip: Clip, samples: Clip['samples'], hand: Handedness) =>
  clip.pack ? packShots(samples, hand, clip.pack) : findShots(samples, hand);

/** Rough time to go, from how long this step took so far. */
function TimeLeft({ progress }: { progress: number }) {
  const [start] = useState(() => performance.now());
  const spent = (performance.now() - start) / 1000;
  if (spent < 8 || progress < 0.04) return null;
  const left = (spent * (1 - progress)) / progress;
  return <>{left < 60 ? 'Less than a minute' : `About ${Math.round(left / 60)} min`} left.</>;
}

const count = (n: number) => (n === 1 ? '1 shot' : `${n} shots`);

/** Object URLs for saved pro clips, released when a clip goes away. */
function useProUrls(pros: ProClip[]): Map<string, string> {
  const urls = useRef(new Map<string, string>());
  for (const p of pros) if (!urls.current.has(p.id)) urls.current.set(p.id, URL.createObjectURL(p.blob));
  useEffect(() => {
    for (const [id, url] of urls.current)
      if (!pros.some((p) => p.id === id)) {
        URL.revokeObjectURL(url);
        urls.current.delete(id);
      }
  }, [pros]);
  return urls.current;
}

function SlotPicker({
  label,
  status,
  compact,
  tone,
  filled,
  onFiles,
}: {
  label: string;
  status: string;
  compact: boolean;
  tone: 'mine' | 'pro';
  filled: boolean;
  onFiles: (files: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const accentBorder =
    tone === 'mine'
      ? filled
        ? 'border-[#C6F135]/45 bg-[#121824]'
        : 'border-[#C6F135] bg-[#C6F135]/10'
      : filled
        ? 'border-[#38BDF8]/45 bg-[#121824]'
        : 'border-[#38BDF8]/60 bg-[#38BDF8]/10';
  const iconColor = tone === 'mine' ? 'text-[#C6F135]' : 'text-[#38BDF8]';
  const Icon = filled ? CheckCircle2 : tone === 'mine' ? Video : Trophy;

  return (
    <>
      <button
        type="button"
        onClick={() => input.current?.click()}
        className={`w-full rounded-2xl border px-3.5 py-3 flex cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-[#38BDF8] focus-visible:outline-offset-2 ${accentBorder} ${
          compact
            ? 'min-h-[68px] items-center gap-2.5 text-left'
            : 'min-h-[112px] flex-col items-center justify-center gap-1.5 text-center'
        }`}
      >
        <Icon className={`${compact ? 'w-5 h-5' : 'w-6 h-6'} shrink-0 ${iconColor}`} aria-hidden="true" />
        <span className="min-w-0">
          <span className="block text-sm font-bold text-[#F8FAFC] leading-tight">{label}</span>
          <span className="block text-xs text-[#CBD5E1] truncate mt-0.5">{status}</span>
        </span>
      </button>
      <input
        ref={input}
        type="file"
        accept={videoAccept()}
        multiple
        hidden
        aria-label={`Upload ${label}`}
        onChange={(e) => {
          onFiles(Array.from(e.target.files ?? []));
          e.target.value = '';
        }}
      />
    </>
  );
}

function PackPicker({ onFiles }: { onFiles: (files: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        onClick={() => input.current?.click()}
        className="w-full min-h-[56px] rounded-2xl border border-[#233046] bg-[#121824] px-3.5 py-2.5 flex items-center gap-3 text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-[#38BDF8] focus-visible:outline-offset-2"
      >
        <Scissors className="w-5 h-5 shrink-0 text-[#C6F135]" aria-hidden="true" />
        <span className="min-w-0">
          <span className="block text-sm font-bold text-[#F8FAFC] leading-tight">Add from Shot Cutter</span>
          <span className="block text-xs text-[#CBD5E1] mt-0.5">Select all files in the pack, also {LIST}</span>
        </span>
      </button>
      {/* No filter: Drive and some phones hide the list when only videos are asked for. */}
      <input
        ref={input}
        type="file"
        multiple
        hidden
        aria-label="Add from Shot Cutter"
        onChange={(e) => {
          onFiles(Array.from(e.target.files ?? []));
          e.target.value = '';
        }}
      />
    </>
  );
}

function Players({
  clip,
  question,
  busy,
  onChoose,
}: {
  clip: Clip;
  question: string;
  busy: boolean;
  onChoose: (i: number) => void;
}) {
  return (
    <div className="space-y-2">
      <p className="text-xs text-[#CBD5E1]">{question}</p>
      <div className="flex gap-2 overflow-x-auto pb-1">
        {clip.players.map((p, i) => (
          <button
            key={i}
            type="button"
            disabled={busy}
            aria-pressed={i === clip.chosen}
            aria-label={`Player ${i + 1}`}
            onClick={() => onChoose(i)}
            className="shrink-0 rounded-lg overflow-hidden border-2 border-transparent aria-pressed:border-[#C6F135] cursor-pointer disabled:cursor-default"
          >
            <img src={p.thumb} alt="" width={72} height={108} className="block object-cover" />
          </button>
        ))}
      </div>
    </div>
  );
}

function ClipCard({
  clip,
  question,
  busy,
  onChoose,
  onUseAnyway,
  onRemove,
}: {
  clip: Clip;
  question: string;
  busy: boolean;
  onChoose: (i: number) => void;
  onUseAnyway?: () => void;
  onRemove?: () => void;
}) {
  const ask = clip.state === 'nobody' && clip.players.length > 0;
  return (
    <div className="space-y-2.5 border-t border-[#1F2937] pt-3 first:border-t-0 first:pt-0">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold truncate">{clip.name}</h3>
        <span className="shrink-0 text-xs text-[#94A3B8]">
          {clip.state === 'done'
            ? count(clip.shots.length)
            : clip.state === 'far'
              ? 'Too far away'
              : clip.state === 'failed'
                ? 'Could not read'
                : clip.state === 'nobody'
                  ? ask
                    ? 'Tap player'
                    : 'No player found'
                  : clip.state === 'waiting'
                    ? 'Queued'
                    : 'Reading…'}
        </span>
      </div>
      {clip.state === 'far' && (
        <p className="text-xs text-[#CBD5E1]">The player looks small in this clip. Tap them anyway or pick a closer clip.</p>
      )}
      {clip.players.length > 0 && (
        <Players
          clip={clip}
          question={clip.chosen >= 0 && clip.state === 'done' ? `Wrong player? ${question}` : question}
          busy={busy}
          onChoose={onChoose}
        />
      )}
      <div className="flex flex-wrap gap-2">
        {onUseAnyway && (
          <button type="button" className="tool" disabled={busy} onClick={onUseAnyway}>
            Use anyway
          </button>
        )}
        {onRemove && (
          <button type="button" className="tool" disabled={busy} onClick={onRemove}>
            <Trash2 className="w-4 h-4" aria-hidden="true" /> Remove
          </button>
        )}
      </div>
    </div>
  );
}

function Shots({ shots, onEdit }: { shots: Shot[]; onEdit: (edit: (shots: Shot[]) => Shot[]) => void }) {
  const set = (shot: Shot, part: Partial<Shot>) => onEdit((all) => all.map((s) => (s.time === shot.time ? { ...s, ...part } : s)));
  return (
    <ul className="space-y-2">
      {shots.map((s) => (
        <li key={s.time} className="flex items-center gap-1.5 text-sm">
          <span className="w-9 shrink-0 tabular-nums text-[#94A3B8]">
            {Math.floor(s.time / 60)}:{String(Math.floor(s.time % 60)).padStart(2, '0')}
          </span>
          <GroupSelect value={groupOf(s)} onChange={(g) => set(s, asGroup(g))} />
          <button
            type="button"
            className="tool"
            aria-label="Not a shot, remove it"
            onClick={() => onEdit((all) => all.filter((x) => x.time !== s.time))}
          >
            <Trash2 className="w-4 h-4" aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  );
}
