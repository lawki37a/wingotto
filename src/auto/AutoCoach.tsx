import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Trash2, Upload } from 'lucide-react';
import type { Handedness } from '../types/padel';
import { AddShot } from './AddShot';
import { advise, asGroup, cueFor, groupInfo, groupOf, GROUPS, type Group as ShotGroup } from './advice';
import { follow as followClip, lookForPlayers, newClip, type Clip } from './analyse';
import { loadModels, pickBySocks, pickMostVisible } from './clipReader';
import { loadMine, loadPros, removeMine, removePro, saveMine, savePro, savedTooFar, tooFarToMeasure, type ProClip } from './library';
import { focusFromLink, MAXIMUS_FOCUS, maximusLink, sortByFocus, type MaximusKey } from './maximus';
import { GroupSelect, ShotBrowser, type MyShot } from './ShotBrowser';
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

export function AutoCoach({ onManual }: { onManual: () => void }) {
  const [mine, setMine] = useState<Clip[]>([]);
  const [incoming, setIncoming] = useState<Clip[]>([]);
  const [pros, setPros] = useState<ProClip[]>([]);
  const [hand, setHand] = useState<Handedness>(savedHand);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const job = useRef<AbortController | null>(null);
  const stop = useRef(false);
  /** Hand and speed the person already set for a pro clip, kept when it is read again */
  const known = useRef(new Map<string, ProSettings>());
  /** My clips as they were last kept on this phone */
  const stored = useRef(new Map<string, Clip>());

  useEffect(() => {
    loadPros()
      .then(setPros)
      .catch(() => setError('Saved pro clips cannot be opened in this browser window.'));
    loadMine()
      .then((clips) => {
        for (const c of clips) stored.current.set(c.id, c);
        setMine((all) => [...clips.filter((c) => !all.some((a) => a.id === c.id)), ...all]);
      })
      .catch(() => undefined);
    return () => job.current?.abort();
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

  /** Returns the clip with its shots, or null when this player could not be read. */
  const follow = useCallback(
    async (group: Group, clip: Clip, chosen: number, withHand: Handedness, signal: AbortSignal) => {
      // A wrong example is worse than none, so a tiny player is not measured at all.
      if (group === 'pro' && tooFarToMeasure(clip.players[chosen].height)) {
        change(group, clip.id, { chosen, state: 'far', progress: 0, shots: [] });
        return;
      }
      change(group, clip.id, { chosen, state: 'following', progress: 0, shots: [] });
      stop.current = false;
      try {
        const samples = await followClip(
          clip,
          clip.players[chosen],
          signal,
          (progress) => change(group, clip.id, { progress }),
          () => stop.current
        );
        if (!samples.some((s) => s.landmarks)) throw new Error('Player lost');
        const settings = known.current.get(clip.id) ?? guessSettings(samples);
        const shots = group === 'me' ? findShots(samples, withHand) : findProShots(samples, settings);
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
      }
    },
    [change]
  );

  const start = useCallback(async (work: (signal: AbortSignal) => Promise<void>) => {
    job.current?.abort();
    const controller = new AbortController();
    job.current = controller;
    setError('');
    setBusy(true);
    try {
      await loadModels();
      await work(controller.signal);
    } catch {
      if (!controller.signal.aborted)
        setError('Wingotto could not load. Check your internet connection and add the video again.');
    } finally {
      if (job.current === controller) setBusy(false);
    }
  }, []);

  const add = useCallback(
    (group: Group, clips: Clip[]) => {
      if (!clips.length) return;
      const earlier = group === 'me' ? mine : [];
      if (group === 'me') setMine((all) => [...all, ...clips]);
      else setIncoming(clips);
      void start(async (signal) => {
        for (const clip of clips) {
          change(group, clip.id, { state: 'looking' });
          try {
            clip.players = await lookForPlayers(clip, signal, (progress) =>
              change(group, clip.id, { progress })
            );
            change(group, clip.id, { players: clip.players, state: 'waiting', progress: 0 });
          } catch {
            signal.throwIfAborted();
            change(group, clip.id, { state: 'failed' });
          }
        }
        const pool = [...earlier, ...clips];
        const picks = group === 'me' ? pickBySocks(pool.map((c) => c.players)) : [];
        for (const clip of clips) {
          signal.throwIfAborted();
          if (!clip.players.length) {
            change(group, clip.id, { state: 'nobody' });
            continue;
          }
          const pick = group === 'me' ? picks[pool.indexOf(clip)] : pickMostVisible(clip.players);
          // Not sure who is me: ask with one tap instead of analysing a stranger.
          if (!pick) change(group, clip.id, { state: 'nobody' });
          else await follow(group, clip, clip.players.indexOf(pick), hand, signal);
        }
      });
    },
    [mine, hand, start, change, follow]
  );

  const choose = (group: Group, clip: Clip, chosen: number) =>
    void start((signal) => follow(group, clip, chosen, hand, signal));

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
        return { ...c, shots: mergeShots(findShots(c.samples, h), own) };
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

  const addMissed = (clip: Clip, time: number, group: ShotGroup): boolean => {
    const info = groupInfo(group);
    const shot = shotAt(clip.samples, time, hand, { kind: info.kind, side: info.side });
    if (!shot) return false;
    editShots('me', clip.id, (all) => mergeShots(all, [shot]));
    setPicked('all');
    setSelected(`${clip.id} ${shot.time}`);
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

  const usable = useMemo(() => pros.filter((p) => !savedTooFar(p.samples)), [pros]);
  /** Clips read by the first version, which did not look for the ball */
  const oldPros = usable.filter((p) => !p.samples.some((x) => x.balls));
  const readAgain = () => {
    for (const p of oldPros) known.current.set(p.id, p.settings);
    add('pro', oldPros.map((p) => ({ ...newClip(new File([p.blob], p.name, { type: p.blob.type })), id: p.id })));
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
  const [picked, setPicked] = useState<ShotGroup | 'all'>('all');
  const [selected, setSelected] = useState('');
  // A kind can disappear when its last shot gets another name.
  const shownGroup = picked !== 'all' && results.some((r) => r.group === picked) ? picked : 'all';
  const first = results.find((r) => r.fix.length);
  const working = busy ? [...mine, ...incoming].find((c) => c.state === 'looking' || c.state === 'following') : null;
  const proUrls = useProUrls(pros);

  return (
    <div className="min-h-dvh bg-[#0B0F17] text-[#F3F5F8]">
      <header className="h-14 px-4 border-b border-[#1F2937] bg-[#0E131D] flex items-center justify-between">
        <span className="font-display text-2xl font-bold">Wingotto</span>
        <button type="button" className="min-h-[44px] text-sm text-[#94A3B8] cursor-pointer" onClick={onManual}>
          Manual tools (German)
        </button>
      </header>
      <main className="max-w-[760px] mx-auto px-4 py-6 space-y-8">
        <section className="space-y-3">
          {!mine.length && (
            <>
              <h1 className="text-2xl font-bold leading-tight">Add videos of yourself</h1>
              <p className="text-[#CBD5E1] max-w-[60ch]">
                Wingotto finds you by your long dark socks, or asks you to tap yourself. Then it picks out your shots and tells you
                what to work on.
              </p>
              <ul className="list-disc pl-5 space-y-1 text-[#CBD5E1] max-w-[60ch]">
                <li>Film from behind the court, phone sideways, with you as large as you can.</li>
                <li>One short rally is enough. Short videos are ready much sooner.</li>
              </ul>
              {wanted.length > 0 && (
                <p className="text-[#CBD5E1] max-w-[60ch]">
                  Your issues in Maximus: <strong>{wanted.map((k) => MAXIMUS_FOCUS[k]).join(', ')}</strong>. Film those shots if you can.
                </p>
              )}
            </>
          )}
          <Pick label={mine.length ? 'Add more videos of me' : 'Choose my videos'} main={!mine.length} disabled={busy} onFiles={(f) => add('me', f.map(newClip))} />
          <div className="flex items-center gap-2 text-sm text-[#CBD5E1]">
            I play with my
            {(['right', 'left'] as const).map((h) => (
              <button key={h} type="button" className="tool" aria-pressed={hand === h} disabled={busy} onClick={() => changeHand(h)}>
                {h === 'right' ? 'Right hand' : 'Left hand'}
              </button>
            ))}
          </div>
        </section>

        {error && (
          <p role="alert" className="text-[#FBBF24]">
            {error}
          </p>
        )}
        {busy && (
          <section aria-live="polite" className="space-y-2">
            <p className="flex items-center gap-2 font-semibold">
              <Loader2 className="w-4 h-4 animate-spin text-[#C6F135]" aria-hidden="true" />
              {!working
                ? 'Getting ready'
                : working.state === 'looking'
                  ? `Looking for the players in ${working.name}`
                  : `Reading the shots in ${working.name}`}
            </p>
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round((working?.progress ?? 0) * 100)}
              className="h-2 rounded-full bg-[#1F2937] overflow-hidden"
            >
              <div className="h-full bg-[#C6F135]" style={{ width: `${(working?.progress ?? 0) * 100}%` }} />
            </div>
            <div className="flex items-center gap-3">
              <p className="text-sm text-[#94A3B8] flex-1">
                Keep this screen open. {working && <TimeLeft key={working.id + working.state} progress={working.progress} />}
              </p>
              {working?.state === 'following' && (
                <button type="button" className="tool" onClick={() => (stop.current = true)}>
                  Stop here and use this
                </button>
              )}
            </div>
          </section>
        )}

        {browse.length > 0 && (
          <>
            {first && (
              <section className="space-y-2">
                <p className="text-sm text-[#94A3B8]">Your main point</p>
                <h1 className="text-2xl font-bold leading-tight text-balance">{cueFor(first.fix[0].rule, first.group, hand)}</h1>
                <button
                  type="button"
                  className="tool"
                  onClick={() => {
                    setPicked(first.group);
                    setSelected('');
                  }}
                >
                  Show my {(first.shots > 1 ? groupInfo(first.group).plural : groupInfo(first.group).label).toLowerCase()}
                </button>
              </section>
            )}
            <ShotBrowser
              shots={browse}
              pros={usable.flatMap((p) => p.shots.map((shot) => ({ url: proUrls.get(p.id)!, shot })))}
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
                // Stay with this shot under its new name.
                if (picked !== 'all') setPicked(g);
                setSelected(s.key);
              }}
              onRemove={(s) => editShots('me', s.clipId, (all) => all.filter((x) => x.time !== s.shot.time))}
            />
          </>
        )}
        {!busy && results.length > 0 && (
          <div className="space-y-2">
            <a
              href={maximusLink(results, hand)}
              target="_blank"
              rel="noopener"
              className="w-full min-h-[56px] rounded-xl px-4 font-semibold flex items-center justify-center gap-2 bg-[#C6F135] text-[#0B0F17]"
            >
              Save in Maximus
            </a>
            <p className="text-sm text-[#94A3B8]">Adds these points to your issues there and shows a drill for each. Your videos are not sent.</p>
          </div>
        )}
        {!busy && mine.some((c) => c.state === 'done') && !myShots.length && (
          <p className="text-[#CBD5E1]">
            No clear shots found. Clips where you are larger in the picture work best, and check below that Wingotto followed you.
          </p>
        )}

        {!busy && mine.some((c) => c.state === 'done') && (
          <details className="border-t border-[#1F2937] pt-2">
            <summary className="min-h-[44px] flex items-center font-semibold cursor-pointer">Missed a shot? Add it</summary>
            <AddShot clips={mine.filter((c) => c.state === 'done')} onAdd={addMissed} />
          </details>
        )}

        {mine.length > 0 && (
          <details className="border-t border-[#1F2937] pt-2" open={mine.some((c) => c.state === 'nobody' || c.state === 'failed') || undefined}>
            <summary className="min-h-[44px] flex items-center font-semibold cursor-pointer">My videos: did it follow me?</summary>
            {mine.map((c) => (
              <ClipCard key={c.id} clip={c} question="Tap yourself" busy={busy} onChoose={(i) => choose('me', c, i)} onRemove={() => deleteMine(c)} />
            ))}
          </details>
        )}

        <section className="space-y-3 border-t border-[#1F2937] pt-6">
          <h2 className="text-xl font-bold">Pro examples</h2>
          <p className="text-[#CBD5E1] max-w-[60ch]">
            Add short clips where one pro is large in the picture. Wingotto sorts them by shot, keeps them on this phone and compares
            you with them every time.
          </p>
          <ul className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-1 text-sm">
            {GROUPS.filter((k) => k.id !== 'overhead').map((k) => (
              <li key={k.id} className="flex justify-between border-b border-[#1F2937] py-1.5">
                {k.plural}
                <span className="tabular-nums text-[#CBD5E1]">{proShots.filter((s) => groupOf(s) === k.id).length}</span>
              </li>
            ))}
          </ul>
          {oldPros.length > 0 && !busy && (
            <button type="button" className="tool" onClick={readAgain}>
              Read my {oldPros.length === 1 ? 'pro clip' : `${oldPros.length} pro clips`} again, now with the ball
            </button>
          )}
          <Pick label="Add pro videos" disabled={busy} onFiles={(f) => add('pro', f.map(newClip))} />
          {incoming
            .filter((c) => !pros.some((p) => p.id === c.id))
            .map((c) => (
              <ClipCard key={c.id} clip={c} question="Tap the pro" busy={busy} onChoose={(i) => choose('pro', c, i)} />
            ))}
          {pros.map((p) => {
            if (!usable.includes(p))
              return (
                <section key={p.id} className="border-b border-[#1F2937] py-3 space-y-2">
                  <h3 className="font-semibold truncate">{p.name}</h3>
                  <p className="text-sm text-[#CBD5E1]">{TOO_FAR}</p>
                  <button type="button" className="tool" disabled={busy} onClick={() => deletePro(p.id)}>
                    <Trash2 className="w-4 h-4" aria-hidden="true" /> Remove this clip
                  </button>
                </section>
              );
            const fresh = incoming.find((c) => c.id === p.id);
            return (
              <details key={p.id} className="border-b border-[#1F2937] py-2" open={!!fresh}>
                <summary className="min-h-[44px] flex items-center justify-between gap-3 cursor-pointer">
                  <span className="truncate">{p.name}</span>
                  <span className="shrink-0 text-sm text-[#94A3B8]">{count(p.shots.length)}</span>
                </summary>
                <div className="space-y-3 pb-2">
                  {fresh && <Players clip={fresh} question="Wrong player? Tap the pro" busy={busy} onChoose={(i) => choose('pro', fresh, i)} />}
                  <div className="flex flex-wrap items-center gap-2">
                    {(['right', 'left'] as const).map((h) => (
                      <button key={h} type="button" className="tool" aria-pressed={p.settings.hand === h} onClick={() => setPro(p, { hand: h })}>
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
                      <p className="text-sm text-[#CBD5E1]">This clip shows</p>
                      <div className="flex flex-wrap gap-2">
                        {GROUPS.map((k) => (
                          <button
                            key={k.id}
                            type="button"
                            className="tool"
                            aria-pressed={p.shots.every((s) => groupOf(s) === k.id)}
                            onClick={() => updatePro({ ...p, shots: p.shots.map((s) => ({ ...s, ...asGroup(k.id) })) })}
                          >
                            {k.id === 'overhead' ? 'Overheads' : k.plural}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {!p.shots.length && <p className="text-sm text-[#CBD5E1]">No shots found. Check the player, the hand and slow motion.</p>}
                  <Shots shots={p.shots} onEdit={(edit) => editShots('pro', p.id, edit)} />
                  <button type="button" className="tool" disabled={busy} onClick={() => deletePro(p.id)}>
                    <Trash2 className="w-4 h-4" aria-hidden="true" /> Remove this clip
                  </button>
                </div>
              </details>
            );
          })}
        </section>
        <p className="text-sm text-[#94A3B8]">Your videos stay on this phone.</p>
      </main>
    </div>
  );
}

const TOO_FAR =
  'Not used: this shows the whole match, and the players are too small to measure. Add a clip where one pro is close.';

/** One shot per moment: what I pointed at myself goes before what was found there. */
const mergeShots = (found: Shot[], own: Shot[]) =>
  [...found.filter((s) => !own.some((o) => Math.abs(o.time - s.time) < 0.4)), ...own].sort((a, b) => a.time - b.time);

/** Rough time to go, from how long this step took so far. */
function TimeLeft({ progress }: { progress: number }) {
  const [start] = useState(() => performance.now());
  const spent = (performance.now() - start) / 1000;
  if (spent < 8 || progress < 0.04) return null;
  const left = (spent * (1 - progress)) / progress;
  return <>{left < 60 ? 'Less than a minute' : `About ${Math.round(left / 60)} min`} left for this step.</>;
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

function Pick({
  label,
  main,
  disabled,
  onFiles,
}: {
  label: string;
  main?: boolean;
  disabled: boolean;
  onFiles: (files: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => input.current?.click()}
        className={`w-full min-h-[56px] rounded-xl px-4 font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-default ${
          main ? 'bg-[#C6F135] text-[#0B0F17]' : 'border border-[#334155] bg-[#182130]'
        }`}
      >
        <Upload className="w-5 h-5" aria-hidden="true" />
        {label}
      </button>
      <input
        ref={input}
        type="file"
        accept="video/*"
        multiple
        hidden
        aria-label={label}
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
      <p className="text-sm text-[#CBD5E1]">{question}</p>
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
            <img src={p.thumb} alt="" width={72} height={108} />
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
  onRemove,
}: {
  clip: Clip;
  question: string;
  busy: boolean;
  onChoose: (i: number) => void;
  onRemove?: () => void;
}) {
  const ask = clip.state === 'nobody' && clip.players.length > 0;
  return (
    <section className="space-y-3 border-t border-[#1F2937] pt-4">
      <div className="flex justify-between gap-3">
        <h3 className="font-semibold truncate">{clip.name}</h3>
        <span className="shrink-0 text-sm text-[#94A3B8]">
          {clip.state === 'done'
            ? count(clip.shots.length)
            : clip.state === 'far'
              ? 'Too far away'
            : clip.state === 'failed'
              ? 'Could not be read'
              : clip.state === 'nobody'
                ? ask
                  ? 'Needs one tap'
                  : 'No players found'
                : clip.state === 'waiting'
                  ? 'Waiting'
                  : 'Working'}
        </span>
      </div>
      {clip.state === 'far' && <p className="text-sm text-[#CBD5E1]">{TOO_FAR}</p>}
      {clip.players.length > 0 && clip.state !== 'far' && (
        <Players
          clip={clip}
          question={clip.chosen >= 0 ? `Wrong player? ${question}` : question}
          busy={busy}
          onChoose={onChoose}
        />
      )}
      {onRemove && (
        <button type="button" className="tool" disabled={busy} onClick={onRemove}>
          <Trash2 className="w-4 h-4" aria-hidden="true" /> Remove this video
        </button>
      )}
    </section>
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
