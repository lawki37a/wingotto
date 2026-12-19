import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Check, ChevronDown, Film, Hand, Keyboard, Loader2, Target } from 'lucide-react';
import type {
  ABLoopState,
  Handedness,
  NormalizedLandmark,
  PlaybackSpeed,
  PlayerSlot,
  PoseEngineStatus,
  RoiBox,
} from './types/padel';
import { extractBiomechanics, EMPTY_METRICS } from './utils/biomechanics';
import { withReader } from './utils/videoEvidence';
import { ContactPanel } from './components/ContactPanel';
import type { RecordPractice } from './components/PracticeTest';
import { ExchangePanel } from './components/ExchangePanel';
import { newExchange, sameRep, validReview, type Review, type Contact, type Exchange } from './utils/review';
import { detectPeakContactInVideo } from './utils/contactDetector';
import { generateDemoVideoBlobUrl, getDemoPoseForTime } from './utils/demoClips';
import { poseEngine } from './utils/poseEngine';
import { smoothPose, type SmoothingState } from './utils/poseSmoothing';
import { exportComparisonSnapshot } from './utils/snapshotExporter';
import { clampTime, evaluateABLoopReset, nudgeTime } from './utils/timeSync';

import { GripCheckDialog } from './components/GripCheckDialog';
import { MovementPanel } from './components/MovementPanel';
import { PhasePanel } from './components/PhasePanel';
import { analyzeMovement, compareMovement, type MovementSummary } from './utils/movement';
import { scanMovement } from './utils/movementScanner';
import { EMPTY_PHASE_MARKS, type PhaseId, type PhaseMarks } from './utils/strokePhases';
import { MasterTransportBar } from './components/MasterTransportBar';
import { OfflineReadyBadge } from './components/OfflineReadyBadge';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { ShortcutsDialog } from './components/ShortcutsDialog';
import { VideoComparePane } from './components/VideoComparePane';
import { ClipStrokePicker } from './components/ClipStrokePicker';
import { CoachView, ReviewHistory } from './components/CoachView';
import { MetricsDetails } from './components/MetricsDetails';

import { buildCoachPlan, getStroke, STROKES, type StrokeId } from './utils/coach';
import {
  createProgressEntry,
  entriesForStroke,
  loadProgress,
  saveProgressEntry,
  recordPractice,
  type ProgressEntry,
  type VerifiedEntry,
} from './utils/progress';
import { loadProClip, saveProClip, type ProClipRecord } from './utils/proLibrary';

const STROKE_KEY = 'wingotto.stroke';
const HAND_KEY = 'wingotto.myHandedness';

function readPref<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = localStorage.getItem(key) as T | null;
    return v && allowed.includes(v) ? v : fallback;
  } catch {
    return fallback;
  }
}

function writePref(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // private mode: preference just isn't remembered
  }
}

const NO_POSE = { landmarks: null, worldLandmarks: null, aspectRatio: null };

function mediaId(f: Blob, name: string) {
  return JSON.stringify([name, f.size, f instanceof File ? f.lastModified : 0]);
}

interface SlotMediaState {
  fileId: string;
  fileName: string | null;
  videoUrl: string | null;
  isDemo: boolean;
  currentTime: number;
  duration: number;
  roi: RoiBox | null;
  landmarks: NormalizedLandmark[] | null;
  /** 3D world landmarks (metres) from MediaPipe; null for demo clips */
  worldLandmarks: NormalizedLandmark[] | null;
  /** Video width / height, used to correct 2D measurements */
  aspectRatio: number | null;
}

const INITIAL_SLOT: SlotMediaState = {
  fileId: '',
  fileName: null,
  videoUrl: null,
  isDemo: false,
  currentTime: 0,
  duration: 0,
  roi: null,
  landmarks: null,
  worldLandmarks: null,
  aspectRatio: null,
};

export default function App() {
  const myVideoRef = useRef<HTMLVideoElement | null>(null);
  const proVideoRef = useRef<HTMLVideoElement | null>(null);

  const [mySlot, setMySlot] = useState<SlotMediaState>(INITIAL_SLOT);
  const [proSlot, setProSlot] = useState<SlotMediaState>(INITIAL_SLOT);

  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState<PlaybackSpeed>(0.5);
  const [myHandedness, setMyHandedness] = useState<Handedness>(() =>
    readPref<Handedness>(HAND_KEY, ['right', 'left'], 'right')
  );
  const [stroke, setStroke] = useState<StrokeId>(() =>
    readPref<StrokeId>(
      STROKE_KEY,
      STROKES.map((x) => x.id),
      'forehand-volley'
    )
  );
  const [proIsSaved, setProIsSaved] = useState(false);
  const [isLoadingPro, setIsLoadingPro] = useState(false);
  const [progress, setProgress] = useState<ProgressEntry[]>(() => loadProgress());
  const [currentEntry, setCurrentEntry] = useState<VerifiedEntry | null>(null);
  const [myMark, setMyMark] = useState<Contact | null>(null);
  const [proMark, setProMark] = useState<Contact | null>(null);
  const [exchange, setExchange] = useState<Exchange>(newExchange);
  const [issue, setIssue] = useState('');
  const [scanNote, setScanNote] = useState('');
  const [refKind, setRefKind] = useState<Review['referenceKind']>('personal');
  const [reference, setReference] = useState<ProClipRecord | null>(null);
  const referenceRequest = useRef(0);
  const demoRequest = useRef(0);
  const scan = useRef<AbortController | null>(null);
  const results = useRef<HTMLDivElement>(null);
  const strokeRef = useRef(stroke);
  strokeRef.current = stroke;
  const [proHandedness, setProHandedness] = useState<Handedness>('right');
  const smoothingRef = useRef<Record<PlayerSlot, SmoothingState | null>>({ my: null, pro: null });
  const [showSkeleton, setShowSkeleton] = useState(false);
  const [selectingRoiSlot, setSelectingRoiSlot] = useState<PlayerSlot | null>(null);

  const [abLoop, setAbLoop] = useState<ABLoopState>({
    enabled: false,
    pointA: null,
    pointB: null,
    proPointA: null,
  });

  const [poseStatus, setPoseStatus] = useState<PoseEngineStatus>('idle');
  const [isLoadingDemo, setIsLoadingDemo] = useState(false);
  const [isAutoSyncing, setIsAutoSyncing] = useState(false);
  const [snapshotStatus, setSnapshotStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showGripCheck, setShowGripCheck] = useState(false);
  const [myPhases, setMyPhases] = useState<PhaseMarks>(EMPTY_PHASE_MARKS);
  const [proPhases, setProPhases] = useState<PhaseMarks>(EMPTY_PHASE_MARKS);
  const [isAnalyzingMovement, setIsAnalyzingMovement] = useState(false);
  const [myMovement, setMyMovement] = useState<MovementSummary | null>(null);
  const [proMovement, setProMovement] = useState<MovementSummary | null>(null);

  // Refs for RAF loop & keyboard handlers so they never read stale state
  const mySlotRef = useRef(mySlot);
  const proSlotRef = useRef(proSlot);
  const abLoopRef = useRef(abLoop);
  const isPlayingRef = useRef(isPlaying);
  const showSkeletonRef = useRef(showSkeleton);
  const speedRef = useRef(speed);

  mySlotRef.current = mySlot;
  proSlotRef.current = proSlot;
  abLoopRef.current = abLoop;
  isPlayingRef.current = isPlaying;
  showSkeletonRef.current = showSkeleton;
  speedRef.current = speed;

  useEffect(() => {
    return poseEngine.subscribe(setPoseStatus);
  }, []);

  const invalidate = useCallback((slot?: PlayerSlot) => {
    scan.current?.abort();
    setScanNote('');
    setIssue('');
    setSnapshotStatus('idle');
    setCurrentEntry(null);
    setAbLoop({ enabled: false, pointA: null, pointB: null, proPointA: null });
    if (slot !== 'pro') {
      setMyMark(null);
      setExchange(newExchange());
      setMyPhases(EMPTY_PHASE_MARKS);
      setMyMovement(null);
    }
    if (slot !== 'my') {
      setProMark(null);
      setProPhases(EMPTY_PHASE_MARKS);
      setProMovement(null);
    }
  }, []);

  // Revoke object URLs on unmount
  useEffect(() => {
    return () => {
      scan.current?.abort();
      if (mySlotRef.current.videoUrl) URL.revokeObjectURL(mySlotRef.current.videoUrl);
      if (proSlotRef.current.videoUrl) URL.revokeObjectURL(proSlotRef.current.videoUrl);
    };
  }, []);

  // Sync playbackRate onto video elements whenever speed or video URL changes
  useEffect(() => {
    if (myVideoRef.current) myVideoRef.current.playbackRate = speed;
    if (proVideoRef.current) proVideoRef.current.playbackRate = speed;
  }, [speed, mySlot.videoUrl, proSlot.videoUrl]);

  const runPoseForSlot = useCallback((slot: PlayerSlot, roiOverride?: RoiBox | null) => {
    const video = slot === 'my' ? myVideoRef.current : proVideoRef.current;
    const state = slot === 'my' ? mySlotRef.current : proSlotRef.current;
    const setSlot = slot === 'my' ? setMySlot : setProSlot;

    if (
      !video ||
      !state.videoUrl ||
      video.seeking ||
      video.readyState < 2 ||
      video.currentSrc !== state.videoUrl
    )
      return;
    const time = video.currentTime;
    const activeRoi = roiOverride !== undefined ? roiOverride : state.roi;

    if (state.isDemo) {
      const demoPose = getDemoPoseForTime(slot, video.currentTime, activeRoi);
      setSlot((prev) => ({ ...prev, landmarks: demoPose }));
      return;
    }

    if (video.paused) smoothingRef.current[slot] = null;
    const detected = poseEngine.detectPoseFromVideo(video, activeRoi);
    if (detected !== null) {
      const smoothed = smoothPose(
        smoothingRef.current[slot],
        video.currentTime,
        detected.landmarks,
        detected.worldLandmarks
      );
      smoothingRef.current[slot] = smoothed;
      setSlot((prev) =>
        prev.videoUrl === state.videoUrl && prev.roi === activeRoi
          ? {
              ...prev,
              currentTime: time,
              landmarks: smoothed.landmarks,
              worldLandmarks: smoothed.worldLandmarks,
              aspectRatio: detected.aspectRatio,
            }
          : prev
      );
    } else {
      smoothingRef.current[slot] = null;
      setSlot((prev) =>
        prev.videoUrl === state.videoUrl && prev.roi === activeRoi ? { ...prev, ...NO_POSE } : prev
      );
    }
  }, []);

  // Ensure MediaPipe model is loaded whenever a real user video is loaded (metrics need it even with the skeleton hidden)
  useEffect(() => {
    const hasRealVideo = (mySlot.videoUrl && !mySlot.isDemo) || (proSlot.videoUrl && !proSlot.isDemo);
    if (hasRealVideo && poseStatus === 'idle') {
      poseEngine.ensureLoaded().then((ready) => {
        if (ready) {
          runPoseForSlot('my');
          runPoseForSlot('pro');
        }
      });
    }
  }, [mySlot.videoUrl, mySlot.isDemo, proSlot.videoUrl, proSlot.isDemo, poseStatus, runPoseForSlot]);

  // Trigger immediate pose refresh when skeleton is toggled back on
  useEffect(() => {
    if (showSkeleton) {
      runPoseForSlot('my');
      runPoseForSlot('pro');
    }
  }, [showSkeleton, runPoseForSlot]);

  // High-precision playback & pose inference loop while playing
  useEffect(() => {
    if (!isPlaying) return;

    let rafId = 0;
    let lastPoseMs = 0;

    const tick = (now: number) => {
      const myVid = myVideoRef.current;
      const proVid = proVideoRef.current;

      const myT = myVid ? myVid.currentTime : mySlotRef.current.currentTime;
      const proT = proVid ? proVid.currentTime : proSlotRef.current.currentTime;

      // Check A-B loop boundary
      const loopCheck = evaluateABLoopReset(myT, proT, abLoopRef.current);
      if (loopCheck.shouldLoop) {
        if (myVid) myVid.currentTime = loopCheck.myTarget;
        if (proVid && abLoopRef.current.proPointA !== null) {
          proVid.currentTime = loopCheck.proTarget;
        }
      }

      if (myVid && mySlotRef.current.videoUrl) {
        setMySlot((prev) =>
          Math.abs(prev.currentTime - myVid.currentTime) > 0.008
            ? { ...prev, currentTime: myVid.currentTime }
            : prev
        );
      }
      if (proVid && proSlotRef.current.videoUrl) {
        setProSlot((prev) =>
          Math.abs(prev.currentTime - proVid.currentTime) > 0.008
            ? { ...prev, currentTime: proVid.currentTime }
            : prev
        );
      }

      // Throttle pose inference to ~18fps during live playback for smooth mobile/laptop framerate
      if (showSkeletonRef.current && now - lastPoseMs >= 55) {
        lastPoseMs = now;
        runPoseForSlot('my');
        runPoseForSlot('pro');
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, runPoseForSlot]);

  const handleSelectFile = useCallback(
    (slot: PlayerSlot, file: Blob, name: string = (file as File).name ?? 'clip', saved?: ProClipRecord) => {
      demoRequest.current++;
      invalidate(slot);
      const url = URL.createObjectURL(file);
      if (slot === 'my' && proSlotRef.current.isDemo) {
        URL.revokeObjectURL(proSlotRef.current.videoUrl!);
        setProSlot(INITIAL_SLOT);
        invalidate('pro');
      }
      setIsPlaying(false);
      myVideoRef.current?.pause();
      proVideoRef.current?.pause();
      setSelectingRoiSlot((prev) => (prev === slot ? null : prev));

      const setSlot = slot === 'my' ? setMySlot : setProSlot;
      smoothingRef.current[slot] = null;
      (slot === 'my' ? setMyPhases : setProPhases)(EMPTY_PHASE_MARKS);
      (slot === 'my' ? setMyMovement : setProMovement)(null);
      setSlot((prev) => {
        if (prev.videoUrl) URL.revokeObjectURL(prev.videoUrl);
        return {
          fileId: saved?.fileId ?? mediaId(file, name),
          fileName: name,
          videoUrl: url,
          isDemo: false,
          currentTime: 0,
          duration: 0,
          roi: saved?.crop ?? null,
          landmarks: null,
          worldLandmarks: null,
          aspectRatio: null,
        };
      });
    },
    [invalidate]
  );

  const handleLoadDemoClips = useCallback(async () => {
    if (isLoadingDemo) return;
    const request = ++referenceRequest.current;
    const demo = ++demoRequest.current;
    invalidate();
    setReference(null);
    setProIsSaved(false);
    setIsLoadingPro(false);
    setShowSkeleton(true);
    setIsLoadingDemo(true);
    setIsPlaying(false);
    myVideoRef.current?.pause();
    proVideoRef.current?.pause();

    try {
      const [myUrl, proUrl] = await Promise.all([
        generateDemoVideoBlobUrl('my'),
        generateDemoVideoBlobUrl('pro'),
      ]);

      if (request !== referenceRequest.current || demo !== demoRequest.current) {
        URL.revokeObjectURL(myUrl);
        URL.revokeObjectURL(proUrl);
        return;
      }
      setMySlot((prev) => {
        if (prev.videoUrl) URL.revokeObjectURL(prev.videoUrl);
        return {
          fileId: 'demo-my',
          fileName: 'club-volley-session.webm',
          videoUrl: myUrl,
          isDemo: true,
          currentTime: 0,
          duration: 3.0,
          roi: null,
          landmarks: getDemoPoseForTime('my', 0, null),
          worldLandmarks: null,
          aspectRatio: null,
        };
      });

      setProSlot((prev) => {
        if (prev.videoUrl) URL.revokeObjectURL(prev.videoUrl);
        return {
          fileId: 'demo-pro',
          fileName: 'demo-forehand-volley.webm',
          videoUrl: proUrl,
          isDemo: true,
          currentTime: 0,
          duration: 3.0,
          roi: null,
          landmarks: getDemoPoseForTime('pro', 0, null),
          worldLandmarks: null,
          aspectRatio: null,
        };
      });

      setAbLoop({ enabled: false, pointA: null, pointB: null, proPointA: null });
      setMyPhases(EMPTY_PHASE_MARKS);
      setProPhases(EMPTY_PHASE_MARKS);
      setMyMovement(null);
      setProMovement(null);
    } finally {
      setIsLoadingDemo(false);
    }
  }, [isLoadingDemo, invalidate]);

  const seekSlot = useCallback((slot: PlayerSlot, targetSec: number) => {
    const video = slot === 'my' ? myVideoRef.current : proVideoRef.current;
    const state = slot === 'my' ? mySlotRef.current : proSlotRef.current;
    const setSlot = slot === 'my' ? setMySlot : setProSlot;
    if (!video || !state.videoUrl) return;

    const dur = video.duration && Number.isFinite(video.duration) ? video.duration : state.duration;
    scan.current?.abort();
    myVideoRef.current?.pause();
    proVideoRef.current?.pause();
    setIsPlaying(false);
    const next = clampTime(targetSec, dur);
    smoothingRef.current[slot] = null;
    setSlot((prev) => ({
      ...prev,
      ...NO_POSE,
      currentTime: next,
      landmarks: prev.isDemo ? getDemoPoseForTime(slot, next, prev.roi) : null,
    }));
    video.currentTime = next;
  }, []);

  const pauseAll = useCallback(() => {
    myVideoRef.current?.pause();
    proVideoRef.current?.pause();
    setIsPlaying(false);
    requestAnimationFrame(() => {
      runPoseForSlot('my');
      runPoseForSlot('pro');
    });
  }, [runPoseForSlot]);

  const handleTogglePlay = useCallback(() => {
    const myVid = myVideoRef.current;
    const proVid = proVideoRef.current;
    const hasMy = !!mySlotRef.current.videoUrl && !!myVid;
    const hasPro = !!proSlotRef.current.videoUrl && !!proVid;
    if (!hasMy && !hasPro) return;
    scan.current?.abort();

    if (isPlayingRef.current) {
      pauseAll();
      return;
    }

    // If A-B loop is active and My Video is outside [A, B), snap both to A before playing
    const loop = abLoopRef.current;
    if (loop.enabled && loop.pointA !== null && loop.pointB !== null && hasMy && myVid) {
      if (myVid.currentTime >= loop.pointB - 0.02 || myVid.currentTime < loop.pointA) {
        myVid.currentTime = loop.pointA;
        if (hasPro && proVid && loop.proPointA !== null) {
          proVid.currentTime = loop.proPointA;
        }
      }
    }

    const playPromises: Promise<void>[] = [];
    if (hasMy && myVid) {
      myVid.playbackRate = speedRef.current;
      if (myVid.ended) myVid.currentTime = 0;
      playPromises.push(myVid.play().catch(() => undefined));
    }
    if (hasPro && proVid) {
      proVid.playbackRate = speedRef.current;
      if (proVid.ended) proVid.currentTime = 0;
      playPromises.push(proVid.play().catch(() => undefined));
    }
    setMySlot((s) => (s.isDemo ? s : { ...s, ...NO_POSE }));
    setProSlot((s) => (s.isDemo ? s : { ...s, ...NO_POSE }));
    setIsPlaying(true);
    void Promise.all(playPromises).then(() => {
      if ((!myVid || myVid.paused) && (!proVid || proVid.paused)) setIsPlaying(false);
    });
  }, [pauseAll]);

  const handleStepSlotFrames = useCallback(
    (slot: PlayerSlot, frames: number) => {
      pauseAll();
      const video = slot === 'my' ? myVideoRef.current : proVideoRef.current;
      const state = slot === 'my' ? mySlotRef.current : proSlotRef.current;
      if (!video || !state.videoUrl) return;
      const dur = video.duration && Number.isFinite(video.duration) ? video.duration : state.duration;
      const next = nudgeTime(video.currentTime, frames / 60, dur);
      seekSlot(slot, next);
    },
    [pauseAll, seekSlot]
  );

  const handleNudgeSlotSeconds = useCallback(
    (slot: PlayerSlot, deltaSeconds: number) => {
      pauseAll();
      const video = slot === 'my' ? myVideoRef.current : proVideoRef.current;
      const state = slot === 'my' ? mySlotRef.current : proSlotRef.current;
      if (!video || !state.videoUrl) return;
      const dur = video.duration && Number.isFinite(video.duration) ? video.duration : state.duration;
      const next = nudgeTime(video.currentTime, deltaSeconds, dur);
      seekSlot(slot, next);
    },
    [pauseAll, seekSlot]
  );

  const handleSyncedStep = useCallback(
    (frames: number) => {
      pauseAll();
      if (mySlotRef.current.videoUrl && myVideoRef.current) {
        const dur = myVideoRef.current.duration || mySlotRef.current.duration;
        seekSlot('my', nudgeTime(myVideoRef.current.currentTime, frames / 60, dur));
      }
      if (proSlotRef.current.videoUrl && proVideoRef.current) {
        const dur = proVideoRef.current.duration || proSlotRef.current.duration;
        seekSlot('pro', nudgeTime(proVideoRef.current.currentTime, frames / 60, dur));
      }
    },
    [pauseAll, seekSlot]
  );

  const handleSetPointA = useCallback(() => {
    const myTime = myVideoRef.current?.currentTime ?? mySlotRef.current.currentTime;
    const proTime = proVideoRef.current?.currentTime ?? proSlotRef.current.currentTime;
    setAbLoop((prev) => ({
      enabled: prev.pointB !== null && prev.pointB > myTime + 0.1 ? prev.enabled : false,
      pointA: Number(myTime.toFixed(2)),
      pointB: prev.pointB !== null && prev.pointB > myTime + 0.1 ? prev.pointB : null,
      proPointA: Number(proTime.toFixed(2)),
    }));
  }, []);

  const handleSetPointB = useCallback(() => {
    const myTime = myVideoRef.current?.currentTime ?? mySlotRef.current.currentTime;
    setAbLoop((prev) => {
      const startA =
        prev.pointA !== null && prev.pointA < myTime - 0.1
          ? prev.pointA
          : Math.max(0, Number((myTime - 2.0).toFixed(2)));
      const proStart =
        prev.proPointA !== null ? prev.proPointA : Number((proVideoRef.current?.currentTime ?? 0).toFixed(2));
      return {
        enabled: true,
        pointA: startA,
        pointB: Number(myTime.toFixed(2)),
        proPointA: proStart,
      };
    });
  }, []);

  const handleToggleABLoop = useCallback(() => {
    setAbLoop((prev) => {
      if (prev.enabled) {
        return { ...prev, enabled: false };
      }
      const myTime = myVideoRef.current?.currentTime ?? mySlotRef.current.currentTime;
      const myDur = myVideoRef.current?.duration || mySlotRef.current.duration || 10;
      const proTime = proVideoRef.current?.currentTime ?? proSlotRef.current.currentTime;

      const pointA = prev.pointA !== null ? prev.pointA : Number(myTime.toFixed(2));
      const pointB =
        prev.pointB !== null && prev.pointB > pointA + 0.1
          ? prev.pointB
          : Number(Math.min(myDur, pointA + 2.5).toFixed(2));
      const proPointA = prev.proPointA !== null ? prev.proPointA : Number(proTime.toFixed(2));

      return {
        enabled: pointB > pointA + 0.05,
        pointA,
        pointB,
        proPointA,
      };
    });
  }, []);

  const handleCommitRoi = useCallback(
    (slot: PlayerSlot, roi: RoiBox | null) => {
      const setSlot = slot === 'my' ? setMySlot : setProSlot;
      invalidate(slot);
      smoothingRef.current[slot] = null;
      setSlot((prev) => ({ ...prev, ...NO_POSE, roi }));
      setSelectingRoiSlot(null);
      requestAnimationFrame(() => runPoseForSlot(slot, roi));
    },
    [runPoseForSlot, invalidate]
  );

  // Live metrics are kept separate from manually confirmed contacts.
  const myMetrics = useMemo(
    () =>
      extractBiomechanics(mySlot.landmarks, myHandedness, {
        worldLandmarks: mySlot.worldLandmarks,
        aspectRatio: mySlot.aspectRatio,
      }),
    [mySlot.landmarks, mySlot.worldLandmarks, mySlot.aspectRatio, myHandedness]
  );
  const proMetrics = useMemo(
    () =>
      extractBiomechanics(proSlot.landmarks, proHandedness, {
        worldLandmarks: proSlot.worldLandmarks,
        aspectRatio: proSlot.aspectRatio,
      }),
    [proSlot.landmarks, proSlot.worldLandmarks, proSlot.aspectRatio, proHandedness]
  );
  const myMetricsRef = useRef(myMetrics);
  const proMetricsRef = useRef(proMetrics);
  myMetricsRef.current = myMetrics;
  proMetricsRef.current = proMetrics;

  const handleMarkPhase = useCallback((slot: PlayerSlot, phase: PhaseId) => {
    const video = slot === 'my' ? myVideoRef.current : proVideoRef.current;
    const state = slot === 'my' ? mySlotRef.current : proSlotRef.current;
    const metrics = slot === 'my' ? myMetricsRef.current : proMetricsRef.current;
    const timeSec = video?.currentTime ?? state.currentTime;
    (slot === 'my' ? setMyPhases : setProPhases)((prev) => ({
      ...prev,
      [phase]: { timeSec, metrics },
    }));
  }, []);

  const handleClearPhase = useCallback((slot: PlayerSlot, phase: PhaseId) => {
    (slot === 'my' ? setMyPhases : setProPhases)((prev) => ({ ...prev, [phase]: null }));
  }, []);

  const myPhasesRef = useRef(myPhases);
  const proPhasesRef = useRef(proPhases);
  myPhasesRef.current = myPhases;
  proPhasesRef.current = proPhases;

  const handleJumpToPhase = useCallback(
    (phase: PhaseId) => {
      pauseAll();
      const my = myPhasesRef.current[phase];
      const pro = proPhasesRef.current[phase];
      if (my) seekSlot('my', my.timeSec);
      if (pro) seekSlot('pro', pro.timeSec);
    },
    [pauseAll, seekSlot]
  );

  const handleAnalyzeMovement = useCallback(async () => {
    if (isAnalyzingMovement || isAutoSyncing) return;
    pauseAll();
    const controller = new AbortController();
    scan.current = controller;
    setIsAnalyzingMovement(true);
    setScanNote('');
    try {
      for (const slot of ['my', 'pro'] as const) {
        const s = slot === 'my' ? mySlotRef.current : proSlotRef.current;
        if (!s.videoUrl) continue;
        const sample = (video: HTMLVideoElement | null) =>
          scanMovement({
            ...s,
            slot,
            video,
            signal: controller.signal,
            abLoop: slot === 'my' ? abLoopRef.current : undefined,
          });
        const samples = s.isDemo
          ? await sample(null)
          : await withReader(s.videoUrl, sample, controller.signal);
        controller.signal.throwIfAborted();
        (slot === 'my' ? setMyMovement : setProMovement)(
          analyzeMovement(samples, slot === 'my' ? myHandedness : proHandedness)
        );
      }
    } catch {
      if (!controller.signal.aborted)
        setScanNote('Bewegungsanalyse nicht verfügbar. Wähle eine kürzere Szene.');
    } finally {
      setIsAnalyzingMovement(false);
    }
  }, [isAnalyzingMovement, isAutoSyncing, pauseAll, myHandedness, proHandedness]);

  const movementCues = useMemo(
    () => (myMovement && proMovement ? compareMovement(myMovement, proMovement) : []),
    [myMovement, proMovement]
  );

  // A local suggestion only. The reader has its own decoder and can never publish a review.
  const handleAutoSyncContact = useCallback(
    async (only?: PlayerSlot) => {
      if (isAutoSyncing || isAnalyzingMovement) return;
      pauseAll();
      const controller = new AbortController();
      scan.current = controller;
      setIsAutoSyncing(true);
      setScanNote('Suche Armbewegung in der gewählten Szene …');
      try {
        const suggestions: [PlayerSlot, number][] = [];
        for (const slot of ['my', 'pro'] as const) {
          const state = slot === 'my' ? mySlotRef.current : proSlotRef.current;
          if (!state.videoUrl || (only && slot !== only) || (!state.isDemo && state.currentTime === 0))
            continue;
          const find = (video: HTMLVideoElement | null) =>
            detectPeakContactInVideo({
              ...state,
              slot,
              video,
              handedness: slot === 'my' ? myHandedness : proHandedness,
              signal: controller.signal,
              contactStyle: getStroke(strokeRef.current).contactStyle,
            });
          const t = state.isDemo
            ? await find(null)
            : await withReader(state.videoUrl, find, controller.signal);
          if (t !== null) suggestions.push([slot, t]);
        }
        controller.signal.throwIfAborted();
        scan.current = null;
        for (const [slot, t] of suggestions) seekSlot(slot, t);
        setScanNote(
          suggestions.length
            ? 'Vorschlag nach Armbewegung. Bitte den Ballkontakt selbst prüfen.'
            : 'Kein Vorschlag. Gehe im Video zum Schlag und wähle den Treffpunkt selbst.'
        );
      } catch {
        setScanNote(
          controller.signal.aborted ? '' : 'Keine Auswertung möglich. Du kannst das Video selbst prüfen.'
        );
      } finally {
        setIsAutoSyncing(false);
      }
    },
    [isAutoSyncing, isAnalyzingMovement, pauseAll, myHandedness, proHandedness, seekSlot]
  );

  const handleSelectProFile = useCallback(
    (file: File) => {
      referenceRequest.current++;
      setIsLoadingPro(false);
      const record = {
        stroke: strokeRef.current,
        name: file.name,
        blob: file,
        handedness: proHandedness,
        fileId: mediaId(file, file.name),
        savedAt: new Date().toISOString(),
      };
      setReference(record);
      setProIsSaved(false);
      setRefKind('personal');
      handleSelectFile('pro', file);
    },
    [handleSelectFile, proHandedness]
  );

  function removeReference() {
    referenceRequest.current++;
    setIsLoadingPro(false);
    pauseAll();
    invalidate('pro');
    setReference(null);
    setProIsSaved(false);
    if (proSlot.videoUrl) URL.revokeObjectURL(proSlot.videoUrl);
    setProSlot(INITIAL_SLOT);
  }

  useEffect(() => {
    const request = ++referenceRequest.current;
    setIsLoadingPro(true);
    void loadProClip(stroke).then((record) => {
      if (request !== referenceRequest.current) return;
      setIsLoadingPro(false);
      if (!record) return;
      setReference(record);
      setProHandedness(record.handedness);
      setRefKind(record.kind ?? 'example');
      setProIsSaved(true);
      handleSelectFile('pro', record.blob, record.name, record);
    });
    return () => {
      referenceRequest.current++;
    };
  }, [stroke, handleSelectFile]);

  function changeHand(slot: PlayerSlot, hand: Handedness) {
    if (hand === (slot === 'my' ? myHandedness : proHandedness)) return;
    invalidate(slot);
    if (slot === 'my') {
      setMyHandedness(hand);
      writePref(HAND_KEY, hand);
    } else setProHandedness(hand);
  }

  const handleChangeStroke = (next: StrokeId) => {
    if (next === stroke) return;
    removeReference();
    invalidate();
    setStroke(next);
    writePref(STROKE_KEY, next);
  };
  const handleChangeMyHandedness = (hand: Handedness) => changeHand('my', hand);
  const strokeHistory = useMemo(() => entriesForStroke(progress, stroke), [progress, stroke]);
  const review: Review | null =
    myMark && (!proSlot.videoUrl || proMark) && !mySlot.isDemo && !proSlot.isDemo
      ? { my: myMark, reference: proMark, referenceKind: refKind, exchange }
      : null;
  const onFrame = (v: HTMLVideoElement | null, c: Contact | null) =>
    !!v && !!c && v.paused && !v.seeking && v.readyState >= 2 && Math.abs(v.currentTime - c.time) < 0.005;
  const atContacts =
    !!review &&
    !isPlaying &&
    Math.abs(mySlot.currentTime - review.my.time) < 0.005 &&
    (!proMark || Math.abs(proSlot.currentTime - proMark.time) < 0.005);
  const returnToContacts = () => {
    if (myMark) seekSlot('my', myMark.time);
    if (proMark) seekSlot('pro', proMark.time);
  };
  const playExchange = () => {
    if (!myMark) return;
    const lead = Math.min(myMark.time, proMark?.time ?? Infinity, 1);
    const tail = Math.min(
      mySlot.duration - myMark.time,
      proMark ? proSlot.duration - proMark.time : Infinity,
      1.25
    );
    if (lead + tail < 0.1) return;
    const start = myMark.time - lead;
    const proStart = proMark ? proMark.time - lead : null;
    setAbLoop({ enabled: true, pointA: start, pointB: myMark.time + tail, proPointA: proStart });
    setSpeed(0.5);
    seekSlot('my', start);
    if (proStart !== null) seekSlot('pro', proStart);
    requestAnimationFrame(() => {
      if (myVideoRef.current?.paused) handleTogglePlay();
    });
    scrollToClip();
  };
  const scrollToClip = () =>
    requestAnimationFrame(() => {
      document.querySelector('[data-testid="video-pane-my"]')?.scrollIntoView({ block: 'start' });
    });

  function changeMark(slot: PlayerSlot, c: Contact | null) {
    invalidate(slot);
    if (slot === 'my')
      setExchange({
        ...newExchange(),
        session: exchange.session,
        match: exchange.match,
        court: exchange.court,
        view: exchange.view,
      });
    if (!c) return;
    if (slot === 'my') {
      setMyMark(c);
      const old = strokeHistory.find((e) => sameRep(e.review.my, c));
      if (old && old.review.my.hand === c.hand && validReview({ ...old.review, my: c }, stroke)) {
        setExchange(old.review.exchange);
      }
    } else {
      setProMark(c);
      if (reference) {
        const revision = ++referenceRequest.current;
        const updated = {
          ...reference,
          kind: refKind,
          handedness: c.hand,
          crop: c.crop,
          time: c.time,
          fileId: c.fileId,
          savedAt: new Date().toISOString(),
        };
        setReference(updated);
        void saveProClip(updated).then((ok) => {
          if (revision === referenceRequest.current) setProIsSaved(ok);
        });
      }
    }
  }

  const record: RecordPractice = (id, pairs) => {
    const rows = recordPractice(id, pairs);
    if (!rows) return false;
    setProgress(rows);
    setCurrentEntry((old) => (old?.id === id ? { ...old, pairs } : old));
    return true;
  };

  function saveReview() {
    if (!review || !validReview(review, stroke) || isPlaying || isLoadingPro) return;
    const x = review.exchange;
    if (
      x.firstVolley &&
      progress.filter(
        (e) =>
          e.review?.exchange.firstVolley &&
          e.review.exchange.match.trim() === x.match.trim() &&
          !sameRep(e.review.my, review.my)
      ).length >= 10
    ) {
      setIssue('Für dieses Match sind bereits zehn erste Volleys markiert.');
      return;
    }
    const plan = buildCoachPlan(stroke, review.my.metrics, review.reference?.metrics ?? null, x);
    const entry = createProgressEntry(
      plan,
      review.my.metrics,
      mySlot.fileName,
      proSlot.fileName,
      new Date(),
      review
    );
    const updated = saveProgressEntry({ ...entry, review });
    if (!updated) {
      setIssue('Lokaler Speicher nicht verfügbar. Bitte Platz auf dem Gerät prüfen.');
      return;
    }
    setIssue('');
    setProgress(updated);
    setCurrentEntry({ ...updated[0], review });
    setAbLoop({ enabled: false, pointA: null, pointB: null, proPointA: null });
    returnToContacts();
    requestAnimationFrame(() => results.current?.scrollIntoView({ block: 'start' }));
  }
  const handleSaveSnapshot = useCallback(async () => {
    if (
      snapshotStatus === 'saving' ||
      !currentEntry ||
      !atContacts ||
      !onFrame(myVideoRef.current, myMark) ||
      (proMark && !onFrame(proVideoRef.current, proMark))
    )
      return;
    setSnapshotStatus('saving');
    const ok = await exportComparisonSnapshot({
      myVideo: myVideoRef.current,
      proVideo: proVideoRef.current,
      myIsDemo: mySlotRef.current.isDemo,
      proIsDemo: proSlotRef.current.isDemo,
      myFileName: mySlotRef.current.fileName,
      proFileName: proSlotRef.current.fileName,
      myTime: mySlotRef.current.currentTime,
      proTime: proSlotRef.current.currentTime,
      myLandmarks: mySlotRef.current.landmarks,
      proLandmarks: proSlotRef.current.landmarks,
      myMetrics: myMark!.metrics,
      proMetrics: proMark?.metrics ?? EMPTY_METRICS,
      myRoi: mySlotRef.current.roi,
      proRoi: proSlotRef.current.roi,
      cues: [{ id: 'contact', category: 'Fokus', headline: currentEntry.cues[0], tone: 'neutral' }],
      myHandedness,
      proHandedness,
      speed,
      showSkeleton,
    });
    setSnapshotStatus(ok ? 'saved' : 'idle');
    if (ok) {
      setTimeout(() => setSnapshotStatus('idle'), 2200);
    }
  }, [
    snapshotStatus,
    currentEntry,
    atContacts,
    myMark,
    proMark,
    myHandedness,
    proHandedness,
    speed,
    showSkeleton,
  ]);

  // Laptop keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'BUTTON' ||
          target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (showShortcuts || showGripCheck) return;

      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlay();
      } else if (e.key === ',') {
        e.preventDefault();
        handleSyncedStep(-1);
      } else if (e.key === '.') {
        e.preventDefault();
        handleSyncedStep(1);
      } else if (e.key.toLowerCase() === 'a') {
        e.preventDefault();
        if (e.shiftKey) handleNudgeSlotSeconds('my', -0.5);
        else handleStepSlotFrames('my', -1);
      } else if (e.key.toLowerCase() === 'd') {
        e.preventDefault();
        if (e.shiftKey) handleNudgeSlotSeconds('my', 0.5);
        else handleStepSlotFrames('my', 1);
      } else if (e.key.toLowerCase() === 'j') {
        e.preventDefault();
        if (e.shiftKey) handleNudgeSlotSeconds('pro', -0.5);
        else handleStepSlotFrames('pro', -1);
      } else if (e.key.toLowerCase() === 'l') {
        e.preventDefault();
        if (e.shiftKey) handleNudgeSlotSeconds('pro', 0.5);
        else handleStepSlotFrames('pro', 1);
      } else if (e.key === '[') {
        e.preventDefault();
        handleSetPointA();
      } else if (e.key === ']') {
        e.preventDefault();
        handleSetPointB();
      } else if (e.key.toLowerCase() === 's' && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        setShowSkeleton((v) => !v);
      } else if (e.key.toLowerCase() === 'c' && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        void handleAutoSyncContact();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    showShortcuts,
    showGripCheck,
    handleTogglePlay,
    handleSyncedStep,
    handleNudgeSlotSeconds,
    handleStepSlotFrames,
    handleSetPointA,
    handleSetPointB,
    handleAutoSyncContact,
  ]);

  const hasAnyVideo = !!mySlot.videoUrl || !!proSlot.videoUrl;

  const step = currentEntry ? 3 : !mySlot.videoUrl ? 1 : 2;

  const clipStrokePicker = (
    <ClipStrokePicker
      stroke={stroke}
      myFileName={mySlot.fileName}
      proFileName={proSlot.fileName}
      proIsSaved={proIsSaved}
      isLoadingPro={isLoadingPro}
      myHandedness={myHandedness}
      onChangeStroke={handleChangeStroke}
      onSelectMyFile={(f) => handleSelectFile('my', f)}
      onSelectProFile={handleSelectProFile}
      onChangeMyHandedness={handleChangeMyHandedness}
    />
  );

  return (
    <div className="min-h-dvh flex flex-col bg-[#0B0F17] text-[#F3F5F8]">
      <header className="h-14 px-3 sm:px-6 border-b border-[#1F2937] bg-[#0E131D] flex items-center justify-between gap-2 sm:gap-4">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <span className="font-display text-xl sm:text-2xl font-bold tracking-wide text-[#F3F5F8] whitespace-nowrap shrink-0">
            Wingotto
          </span>
          <OfflineReadyBadge />
        </div>

        <nav
          aria-label="Weitere Werkzeuge"
          className="flex items-center gap-1 sm:gap-4 text-xs font-medium text-[#94A3B8]"
        >
          <button
            type="button"
            disabled={isLoadingDemo}
            onClick={handleLoadDemoClips}
            aria-label="Beispiel laden"
            className="min-h-[40px] px-2 hover:text-[#F3F5F8] transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            {isLoadingDemo ? (
              <Loader2 className="w-4 h-4 animate-spin text-[#C6F135]" aria-hidden="true" />
            ) : (
              <Film className="w-4 h-4" aria-hidden="true" />
            )}
            <span className="hidden sm:inline">Beispiel</span>
          </button>
          <button
            type="button"
            onClick={() => setShowGripCheck(true)}
            aria-label="Griff-Check"
            className="min-h-[40px] px-2 hover:text-[#F3F5F8] transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Hand className="w-4 h-4" aria-hidden="true" />
            <span className="hidden sm:inline">Griff-Check</span>
          </button>
          <button
            type="button"
            onClick={() => setShowShortcuts(true)}
            className="hidden md:flex min-h-[40px] px-2 hover:text-[#F3F5F8] transition-colors items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Keyboard className="w-4 h-4" aria-hidden="true" />
            <span>Shortcuts</span>
          </button>
          <PWAInstallButton />
        </nav>
      </header>

      <main className="flex-1 w-full max-w-[1100px] mx-auto px-3 sm:px-6 py-4 space-y-3.5">
        {/* Step indicator */}
        <ol aria-label="Ablauf" className="grid grid-cols-3 gap-2 text-[11px] sm:text-xs font-semibold">
          {['Video', 'Kontakt', 'Training'].map((label, i) => {
            const n = i + 1;
            const state = n < step ? 'done' : n === step ? 'active' : 'todo';
            return (
              <li
                key={label}
                aria-current={state === 'active' ? 'step' : undefined}
                className={`rounded-lg px-2 py-2 flex items-center justify-center gap-1.5 border ${
                  state === 'active'
                    ? 'border-[#C6F135] text-[#C6F135] bg-[#C6F135]/10'
                    : state === 'done'
                      ? 'border-[#1F2937] text-[#4ADE80] bg-[#121824]'
                      : 'border-[#1F2937] text-[#64748B] bg-[#121824]'
                }`}
              >
                {state === 'done' ? <Check className="w-3.5 h-3.5" aria-hidden="true" /> : <span>{n}</span>}
                <span className="truncate">{label}</span>
              </li>
            );
          })}
        </ol>

        {!hasAnyVideo && (
          <section className="relative overflow-hidden rounded-2xl bg-[#141f2b] border border-[#263649] p-5 sm:p-6">
            <div
              className="absolute right-0 inset-y-0 w-1/3 opacity-60 pointer-events-none"
              aria-hidden="true"
            >
              <svg viewBox="0 0 120 180" className="h-full w-full" preserveAspectRatio="xMaxYMid meet">
                <g transform="rotate(-24 85 90)" stroke="#4b7693" strokeWidth="1.5" fill="#163245">
                  <rect x="34" y="-44" width="147" height="294" rx="3" />
                  <path d="M34 10h147 M34 189h147 M107 10v179 M34 98h147 M34 103h147" fill="none" />
                  <path d="M18 158 Q80 124 85 48" stroke="#C6F135" strokeDasharray="4 5" fill="none" />
                  <circle cx="85" cy="48" r="7" stroke="none" fill="#C6F135" />
                </g>
              </svg>
            </div>
            <div className="relative max-w-[74%] space-y-2">
              <div className="flex items-center gap-2 text-[#c6f135] text-xs font-bold">
                <Target size={15} /> VIDEO-TRAINING
              </div>
              <h1 className="text-xl sm:text-2xl font-bold leading-tight">
                Bist du für den nächsten Ball bereit?
              </h1>
              <p className="helper">
                Wähle einen Schlag, prüfe den Kontakt und nimm einen Fokus mit auf den Platz.
              </p>
            </div>
          </section>
        )}
        {clipStrokePicker}
        {hasAnyVideo && (
          <>
            <div className="flex flex-wrap justify-between items-center gap-2">
              <p className="helper flex-1 min-w-40">Gehe zum Schlag und pausiere beim Ballkontakt.</p>
              <button className="tool" aria-pressed={showSkeleton} onClick={() => setShowSkeleton((v) => !v)}>
                Skelett {showSkeleton ? 'an' : 'aus'}
              </button>
            </div>
            {scanNote && (
              <p className="helper" role="status">
                {scanNote}
              </p>
            )}
            <div
              className={
                'grid grid-cols-1 gap-3 items-start ' +
                (mySlot.videoUrl && proSlot.videoUrl ? 'lg:grid-cols-2' : 'max-w-3xl mx-auto')
              }
            >
              {(['my', 'pro'] as const).map((slot) => {
                const mine = slot === 'my';
                const state = mine ? mySlot : proSlot;
                const video = mine ? myVideoRef : proVideoRef;
                const hand = mine ? myHandedness : proHandedness;
                const setState = mine ? setMySlot : setProSlot;
                const mark = mine ? myMark : proMark;
                if (!state.videoUrl) return null;
                const url = state.videoUrl;
                return (
                  <div key={url} className="rounded-xl bg-[#121824] min-w-0 overflow-hidden space-y-2">
                    {!mine && (
                      <div className="flex gap-2 flex-wrap px-3 pt-3">
                        {(['personal', 'example'] as const).map((kind) => (
                          <button
                            key={kind}
                            aria-pressed={kind === refKind}
                            className="tool"
                            onClick={() => {
                              if (kind !== refKind) {
                                setRefKind(kind);
                                invalidate('pro');
                              }
                            }}
                          >
                            {kind === 'personal' ? 'Eigener Ball' : 'Vorbild'}
                          </button>
                        ))}
                        <button className="tool" onClick={removeReference}>
                          Ohne Vergleich
                        </button>
                      </div>
                    )}
                    <VideoComparePane
                      slot={slot}
                      title={mine ? 'Ich' : 'Vergleich'}
                      accentColor={mine ? '#C6F135' : '#38BDF8'}
                      fileName={state.fileName}
                      videoUrl={url}
                      isDemo={state.isDemo}
                      videoRef={video}
                      currentTime={state.currentTime}
                      duration={state.duration}
                      landmarks={state.landmarks}
                      metrics={mine ? myMetrics : proMetrics}
                      handedness={hand}
                      showSkeleton={showSkeleton}
                      roi={state.roi}
                      isSelectingRoi={selectingRoiSlot === slot}
                      abLoop={mine ? abLoop : undefined}
                      onSelectFile={mine ? (f) => handleSelectFile('my', f) : handleSelectProFile}
                      showFineControls
                      showMetrics={false}
                      onSeek={(t) => seekSlot(slot, t)}
                      onStepFrames={(f) => handleStepSlotFrames(slot, f)}
                      onNudgeSeconds={(s) => handleNudgeSlotSeconds(slot, s)}
                      onToggleSelectRoi={() => {
                        pauseAll();
                        setSelectingRoiSlot((prev) => (prev === slot ? null : slot));
                      }}
                      onCommitRoi={(roi) => handleCommitRoi(slot, roi)}
                      onTimeUpdate={(t) => {
                        setState((prev) =>
                          prev.videoUrl !== url
                            ? prev
                            : {
                                ...prev,
                                currentTime: t,
                                landmarks: prev.isDemo
                                  ? getDemoPoseForTime(slot, t, prev.roi)
                                  : prev.landmarks,
                              }
                        );
                        if (video.current?.paused && !state.isDemo) runPoseForSlot(slot);
                      }}
                      onLoadedMetadata={(dur) => {
                        setState((prev) =>
                          prev.videoUrl !== url ? prev : { ...prev, duration: Number.isFinite(dur) ? dur : 0 }
                        );
                        if (!mine && reference?.time != null && video.current)
                          video.current.currentTime = reference.time;
                      }}
                      onEnded={() => {
                        if (!abLoopRef.current.enabled && (mine || !mySlotRef.current.videoUrl)) pauseAll();
                      }}
                    />
                    {!mine && !state.isDemo && (
                      <div className="px-3 space-y-1">
                        <div className="flex gap-2 items-center text-xs text-slate-300">
                          Schlaghand
                          {(['right', 'left'] as const).map((h) => (
                            <button
                              key={h}
                              className="tool"
                              aria-pressed={hand === h}
                              onClick={() => changeHand('pro', h)}
                            >
                              {h === 'right' ? 'Rechts' : 'Links'}
                            </button>
                          ))}
                        </div>
                        <p className="helper">
                          Bestätigen speichert diesen Vergleich für die Schlagart auf diesem Gerät.
                        </p>
                      </div>
                    )}
                    <ContactPanel
                      key={JSON.stringify([url, hand, stroke, state.roi, mine ? null : refKind])}
                      slot={slot}
                      fileId={state.fileId}
                      url={url}
                      demo={state.isDemo}
                      video={video}
                      crop={state.roi}
                      time={state.currentTime}
                      hand={hand}
                      playing={isPlaying}
                      speed={speed}
                      busy={isAutoSyncing || isAnalyzingMovement || !!selectingRoiSlot}
                      mark={mark}
                      onMark={(c) => changeMark(slot, c)}
                      onSeek={(t) => seekSlot(slot, t)}
                      onSearch={() => void handleAutoSyncContact(slot)}
                      onToggle={handleTogglePlay}
                      onSpeed={setSpeed}
                    />
                  </div>
                );
              })}
            </div>
            {myMark && proSlot.videoUrl && !proMark && (
              <p className="helper">Bestätige auch den Vergleich oder wähle „Ohne Vergleich“.</p>
            )}
            {myMark && proMark && sameRep(myMark, proMark) && (
              <p className="text-amber-300 text-sm">
                Gleicher Ball auf beiden Seiten. Wähle eine andere Wiederholung oder „Ohne Vergleich“.
              </p>
            )}
            {review && (
              <div className="flex items-center flex-wrap gap-2">
                {abLoop.enabled ? (
                  <button
                    className="tool"
                    onClick={() => {
                      pauseAll();
                      setAbLoop({ enabled: false, pointA: null, pointB: null, proPointA: null });
                      returnToContacts();
                    }}
                  >
                    Schleife beenden · zum Kontakt
                  </button>
                ) : (
                  <button className="tool" onClick={playExchange}>
                    {proMark ? 'Beide Kontakte synchron wiederholen' : 'Szene um den Kontakt wiederholen'}
                  </button>
                )}
                <span className="helper">0,5× · Vorbereitung bis Rückkehr</span>
              </div>
            )}
            {review && (
              <ExchangePanel
                review={review}
                stroke={stroke}
                time={mySlot.currentTime}
                paused={!isPlaying && !isLoadingPro}
                update={(x) => {
                  setExchange(x);
                  setCurrentEntry(null);
                  setIssue('');
                }}
                seek={(t) => {
                  seekSlot('my', t);
                  scrollToClip();
                }}
                save={saveReview}
                issue={issue}
                saved={!!currentEntry}
              />
            )}
            <div ref={results} className="scroll-mt-3">
              {currentEntry && (
                <CoachView
                  record={record}
                  key={currentEntry.id}
                  entry={currentEntry}
                  history={strokeHistory}
                  onNext={() => {
                    const next = currentEntry.review.my.time + 0.5;
                    setAbLoop({ enabled: false, pointA: null, pointB: null, proPointA: null });
                    setMyMark(null);
                    setCurrentEntry(null);
                    setIssue('');
                    setExchange({
                      ...newExchange(),
                      session: exchange.session,
                      court: exchange.court,
                      view: exchange.view,
                      match: exchange.match,
                    });
                    seekSlot('my', next);
                    scrollToClip();
                  }}
                />
              )}
            </div>
          </>
        )}
        {hasAnyVideo && (
          <>
            <details className="review-card">
              <summary className="cursor-pointer font-semibold">Wiederholung und Schlagphasen</summary>
              <div className="space-y-3 mt-3">
                <MasterTransportBar
                  hasAnyVideo={hasAnyVideo}
                  isPlaying={isPlaying}
                  isAutoSyncing={isAutoSyncing}
                  speed={speed}
                  myHandedness={myHandedness}
                  proHandedness={proHandedness}
                  showSkeleton={showSkeleton}
                  abLoop={abLoop}
                  onTogglePlay={handleTogglePlay}
                  onSyncedStep={handleSyncedStep}
                  onAutoSyncContact={() => void handleAutoSyncContact()}
                  onChangeSpeed={setSpeed}
                  onChangeHandedness={(slot, hand) => changeHand(slot, hand)}
                  onToggleSkeleton={() => setShowSkeleton((v) => !v)}
                  onSetPointA={handleSetPointA}
                  onSetPointB={handleSetPointB}
                  onToggleABLoop={handleToggleABLoop}
                  onClearABLoop={() =>
                    setAbLoop({ enabled: false, pointA: null, pointB: null, proPointA: null })
                  }
                />
                <PhasePanel
                  myMarks={myPhases}
                  proMarks={proPhases}
                  hasMy={!!mySlot.videoUrl}
                  hasPro={!!proSlot.videoUrl}
                  onMark={handleMarkPhase}
                  onClear={handleClearPhase}
                  onJump={handleJumpToPhase}
                />
              </div>
            </details>

            {/* Numbers for those who want them */}
            <details className="group bg-[#121824] border border-[#1F2937] rounded-xl">
              <summary className="min-h-[48px] px-4 flex items-center justify-between cursor-pointer list-none text-sm font-semibold text-[#E2E8F0]">
                <span>Details: alle Werte</span>
                <ChevronDown
                  className="w-4 h-4 text-[#94A3B8] transition-transform group-open:rotate-180"
                  aria-hidden="true"
                />
              </summary>
              <div className="px-4 pb-4 space-y-3">
                <p className="helper">
                  {review ? 'Bestätigte Kontakte' : 'Aktuelles Bild · noch kein bestätigter Vergleich'} · Der
                  Abstand des Handgelenks zur Schulter ist eine Schätzung. Ball und Schlägerfläche werden
                  nicht gemessen.
                </p>
                <MetricsDetails
                  my={review?.my.metrics ?? myMetrics}
                  pro={review?.reference?.metrics ?? proMetrics}
                />
                {currentEntry && !atContacts && (
                  <button className="tool" onClick={returnToContacts}>
                    Bestätigte Kontakte zeigen
                  </button>
                )}
                <MovementPanel
                  hasAnyVideo={hasAnyVideo}
                  isAnalyzing={isAnalyzingMovement}
                  my={myMovement}
                  pro={proMovement}
                  cues={movementCues}
                  onAnalyze={handleAnalyzeMovement}
                />
                <button
                  type="button"
                  disabled={!currentEntry || !atContacts || snapshotStatus === 'saving'}
                  onClick={handleSaveSnapshot}
                  className="min-h-[44px] px-4 rounded-lg bg-[#1C2638] hover:bg-[#26344C] border border-[#334155] text-sm font-semibold text-[#F3F5F8] flex items-center gap-2 transition-colors disabled:opacity-40 cursor-pointer"
                >
                  {snapshotStatus === 'saved' ? (
                    <Check className="w-4 h-4 text-[#C6F135]" aria-hidden="true" />
                  ) : (
                    <Camera className="w-4 h-4 text-[#C6F135]" aria-hidden="true" />
                  )}
                  <span>{snapshotStatus === 'saved' ? 'Gespeichert' : 'Bild speichern'}</span>
                </button>
              </div>
            </details>
          </>
        )}
        <ReviewHistory
          stroke={stroke}
          record={record}
          currentId={currentEntry?.id}
          history={strokeHistory}
          all={progress}
          fileId={mySlot.fileId}
          onJump={(entry) => {
            handleCommitRoi('my', entry.review.my.crop);
            setMyHandedness(entry.review.my.hand);
            seekSlot('my', entry.review.my.time);
            scrollToClip();
          }}
        />
        {/* Quiet Inline Contextual Footer / Model Notice */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 pt-1 text-xs text-[#64748B]">
          <div className="flex flex-wrap items-center gap-2">
            <span>Video bleibt auf deinem Gerät</span>
            <span aria-hidden="true">·</span>
            <span>Lokale Bewegungsanalyse</span>
            {poseStatus === 'loading' && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[#CBD5E1]">Modell wird geladen …</span>
              </>
            )}
            {poseStatus === 'offline-fallback' && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[#FBBF24]">Für die Messung einmal mit dem Internet verbinden</span>
              </>
            )}
          </div>

          <div className="hidden md:flex items-center gap-3 font-mono text-[11px] text-[#64748B]">
            <span>Space Play/Pause</span>
            <span>, / . Sync ±17 ms</span>
            <span>A / D My ±17 ms</span>
            <span>J / L Pro ±17 ms</span>
          </div>
        </div>
      </main>

      <ShortcutsDialog open={showShortcuts} onClose={() => setShowShortcuts(false)} />
      <GripCheckDialog
        open={showGripCheck}
        handedness={myHandedness}
        onClose={() => setShowGripCheck(false)}
      />
      <OfflineIndicator />
    </div>
  );
}
