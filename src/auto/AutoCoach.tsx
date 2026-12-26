import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Trash2, Upload } from 'lucide-react';
import type { Handedness } from '../types/padel';
import { advise, describe, examplesFor, KINDS, type Advice } from './advice';
import { follow as followClip, lookForPlayers, newClip, type Clip } from './analyse';
import { loadModels, pickBySocks, pickMostVisible } from './clipReader';
import { loadPros, removePro, savePro, type ProClip } from './library';
import { focusFromLink, MAXIMUS_FOCUS, maximusLink, sortByFocus, type MaximusKey } from './maximus';
import { ShotLoop } from './ShotLoop';
import { findProShots, findShots, guessSettings, SLOW_MOTION, type ProSettings, type Shot, type ShotKind, type Side } from './shots';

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

  useEffect(() => {
    loadPros()
      .then(setPros)
      .catch(() => setError('Saved pro clips cannot be opened in this browser window.'));
    return () => job.current?.abort();
  }, []);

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
        const settings = guessSettings(samples);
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
    (group: Group, files: File[]) => {
      if (!files.length) return;
      const clips = files.map(newClip);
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
    setMine((all) => all.map((c) => (c.samples.length ? { ...c, shots: findShots(c.samples, h) } : c)));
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

  const deletePro = (id: string) => {
    setPros((all) => all.filter((p) => p.id !== id));
    setIncoming((all) => all.filter((c) => c.id !== id));
    removePro(id).catch(() => setError('This pro clip could not be removed.'));
  };

  const myShots = useMemo(() => mine.flatMap((c) => c.shots), [mine]);
  const proShots = useMemo(() => pros.flatMap((p) => p.shots), [pros]);
  const [wanted, setWanted] = useState<MaximusKey[]>(focusFromLink);
  useEffect(() => {
    const read = () => setWanted(focusFromLink());
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);
  const results = useMemo(() => sortByFocus(advise(myShots, proShots), wanted), [myShots, proShots, wanted]);
  const working = busy ? [...mine, ...incoming].find((c) => c.state === 'looking' || c.state === 'following') : null;
  const proUrls = useProUrls(pros);

  return (
    <div className="min-h-dvh bg-[#0B0F17] text-[#F3F5F8]">
      <header className="h-14 px-4 border-b border-[#1F2937] bg-[#0E131D] flex items-center justify-between">
        <span className="font-display text-2xl font-bold">Wingotto</span>
        <button type="button" className="min-h-[44px] text-sm text-[#94A3B8] cursor-pointer" onClick={onManual}>
          Manual tools
        </button>
      </header>
      <main className="max-w-[760px] mx-auto px-4 py-6 space-y-8">
        <section className="space-y-3">
          {!mine.length && (
            <>
              <h1 className="text-2xl font-bold leading-tight">Add videos of yourself</h1>
              <p className="text-[#CBD5E1] max-w-[60ch]">
                Wingotto finds you by your long black socks, picks out your shots and tells you what to work on.
              </p>
              {wanted.length > 0 && (
                <p className="text-[#CBD5E1] max-w-[60ch]">
                  Your issues in Maximus: <strong>{wanted.map((k) => MAXIMUS_FOCUS[k].label).join(', ')}</strong>. Film those shots if you can.
                </p>
              )}
            </>
          )}
          <Pick label={mine.length ? 'Add more videos of me' : 'Choose my videos'} main={!mine.length} disabled={busy} onFiles={(f) => add('me', f)} />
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
              <p className="text-sm text-[#94A3B8] flex-1">Keep this screen open.</p>
              {working?.state === 'following' && (
                <button type="button" className="tool" onClick={() => (stop.current = true)}>
                  Stop here and use this
                </button>
              )}
            </div>
          </section>
        )}

        {results.map((r, i) => (
          <Result key={r.kind} advice={r} first={i === 0} mine={mine} pros={pros} proUrls={proUrls} />
        ))}
        {!busy && results.length > 0 && (
          <div className="space-y-2">
            <a
              href={maximusLink(results, myShots)}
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

        {mine.map((c) => (
          <ClipCard
            key={c.id}
            clip={c}
            question="Tap yourself"
            busy={busy}
            onChoose={(i) => choose('me', c, i)}
            onEdit={(edit) => editShots('me', c.id, edit)}
          />
        ))}

        <section className="space-y-3 border-t border-[#1F2937] pt-6">
          <h2 className="text-xl font-bold">Pro examples</h2>
          <p className="text-[#CBD5E1] max-w-[60ch]">
            Add short clips of pros. Wingotto sorts them by shot, keeps them on this phone and compares you with them every time.
          </p>
          <ul className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-1 text-sm">
            {KINDS.map((k) => (
              <li key={k.id} className="flex justify-between border-b border-[#1F2937] py-1.5">
                {k.plural}
                <span className="tabular-nums text-[#CBD5E1]">{proShots.filter((s) => s.kind === k.id).length}</span>
              </li>
            ))}
          </ul>
          <Pick label="Add pro videos" disabled={busy} onFiles={(f) => add('pro', f)} />
          {incoming
            .filter((c) => !pros.some((p) => p.id === c.id))
            .map((c) => (
              <ClipCard key={c.id} clip={c} question="Tap the pro" busy={busy} onChoose={(i) => choose('pro', c, i)} />
            ))}
          {pros.map((p) => {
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
                        {KINDS.map((k) => (
                          <button
                            key={k.id}
                            type="button"
                            className="tool"
                            aria-pressed={p.shots.every((s) => s.kind === k.id)}
                            onClick={() => updatePro({ ...p, shots: p.shots.map((s) => ({ ...s, kind: k.id })) })}
                          >
                            {k.plural}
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

function Result({
  advice,
  first,
  mine,
  pros,
  proUrls,
}: {
  advice: Advice;
  first: boolean;
  mine: Clip[];
  pros: ProClip[];
  proUrls: Map<string, string>;
}) {
  const { kind, focus, good } = advice;
  const plural = KINDS.find((k) => k.id === kind)!.plural;
  const own = mine.flatMap((c) => c.shots.map((shot) => ({ shot, url: c.url }))).filter((s) => s.shot.kind === kind);
  const examples = examplesFor(own.map((o) => o.shot), pros.flatMap((p) => p.shots), kind);
  // Show the shot where the point is easiest to see.
  const m = focus?.rule.measure;
  const shown = [...own].sort((a, b) =>
    m ? ((b.shot.measures[m] ?? 0) - (a.shot.measures[m] ?? 0)) * (focus!.rule.worse === 'higher' ? 1 : -1) : b.shot.reach - a.shot.reach
  )[0];
  const example = examples.find((s) => s.side === shown.shot.side) ?? examples[0];
  const examplePro = example && pros.find((p) => p.shots.includes(example));

  return (
    <section className={`space-y-3 ${first ? '' : 'border-t border-[#1F2937] pt-6'}`}>
      <p className="text-sm text-[#94A3B8]">
        {plural}, {count(advice.shots)}
      </p>
      <h2 className={`font-bold leading-tight text-balance ${first ? 'text-2xl' : 'text-xl'}`}>
        {focus ? focus.rule.cue : 'Nothing big to fix here'}
      </h2>
      <div className="flex gap-3">
        <ShotLoop url={shown.url} shot={shown.shot} label="You" />
        {examplePro && <ShotLoop url={proUrls.get(examplePro.id)!} shot={example} label="Pro" />}
      </div>
      {focus && (
        <>
          <p className="text-[#CBD5E1]">
            You: {describe(focus.rule.measure, focus.mine)}. {advice.proShots ? 'Pro' : 'Rule of thumb'}:{' '}
            {describe(focus.rule.measure, focus.target)}.
          </p>
          <p>
            <strong>Practise:</strong> {focus.rule.drill}
          </p>
        </>
      )}
      {good && <p className="text-[#CBD5E1]">{good.rule.good}.</p>}
      {(!advice.proShots || advice.shots < 3) && (
        <p className="text-sm text-[#94A3B8]">
          {[
            advice.shots < 3 && `Based on only ${count(advice.shots)}, so take it as a hint.`,
            !advice.proShots && `Add a pro clip of ${plural.toLowerCase()} below to compare.`,
          ]
            .filter(Boolean)
            .join(' ')}
        </p>
      )}
    </section>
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
  onEdit,
}: {
  clip: Clip;
  question: string;
  busy: boolean;
  onChoose: (i: number) => void;
  onEdit?: (edit: (shots: Shot[]) => Shot[]) => void;
}) {
  const ask = clip.state === 'nobody' && clip.players.length > 0;
  return (
    <section className="space-y-3 border-t border-[#1F2937] pt-4">
      <div className="flex justify-between gap-3">
        <h3 className="font-semibold truncate">{clip.name}</h3>
        <span className="shrink-0 text-sm text-[#94A3B8]">
          {clip.state === 'done'
            ? count(clip.shots.length)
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
      {clip.players.length > 0 && (
        <Players
          clip={clip}
          question={clip.chosen >= 0 ? `Wrong player? ${question}` : question}
          busy={busy}
          onChoose={onChoose}
        />
      )}
      {onEdit && clip.shots.length > 0 && <Shots shots={clip.shots} onEdit={onEdit} />}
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
          <select
            aria-label="Shot"
            className="tool flex-[4] min-w-0"
            value={s.kind}
            onChange={(e) => set(s, { kind: e.target.value as ShotKind })}
          >
            {KINDS.map((k) => (
              <option key={k.id} value={k.id}>
                {k.label}
              </option>
            ))}
          </select>
          {(s.kind === 'groundstroke' || s.kind === 'volley') && (
            <select
              aria-label="Side"
              className="tool flex-[3] min-w-0"
              value={s.side}
              onChange={(e) => set(s, { side: e.target.value as Side })}
            >
              <option value="forehand">Forehand</option>
              <option value="backhand">Backhand</option>
            </select>
          )}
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
