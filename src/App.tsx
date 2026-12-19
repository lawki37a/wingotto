import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Check, ChevronDown, Crosshair, Film, Hand, Keyboard, Loader2 } from 'lucide-react';
import type {
  ABLoopState,
  Handedness,
  NormalizedLandmark,
  PlaybackSpeed,
  PlayerSlot,
  PoseEngineStatus,
  RoiBox,
} from './types/padel';
import {
  extractBiomechanics,
  generateCoachingCues,
} from './utils/biomechanics';
import { detectPeakContactInVideo } from './utils/contactDetector';
import { generateDemoVideoBlobUrl, getDemoPoseForTime } from './utils/demoClips';
import { poseEngine } from './utils/poseEngine';
import { smoothPose, type SmoothingState } from './utils/poseSmoothing';
import { exportComparisonSnapshot } from './utils/snapshotExporter';
import {
  clampTime,
  evaluateABLoopReset,
  nudgeTime,
  stepFrame,
} from './utils/timeSync';
import { ComparisonDeltaBar } from './components/ComparisonDeltaBar';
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
import { CoachView, type AnalysisStatus } from './components/CoachView';
import { MetricsDetails } from './components/MetricsDetails';
import type { BiomechanicsMetrics } from './types/padel';
import { buildCoachPlan, getStroke, STROKES, type StrokeId } from './utils/coach';
import { buildMaximusExport, buildMaximusText, copyToClipboard } from './utils/maximusExport';
import {
  compareWithPrevious,
  createProgressEntry,
  entriesForStroke,
  loadProgress,
  saveProgressEntry,
  type ProgressEntry,
} from './utils/progress';
import { loadProClip, saveProClip } from './utils/proLibrary';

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

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface AnalysisSnapshot {
  key: string;
  my: BiomechanicsMetrics;
  pro: BiomechanicsMetrics;
}

interface SlotMediaState {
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
    readPref<StrokeId>(STROKE_KEY, STROKES.map((x) => x.id), 'forehand-volley')
  );
  const [proIsSaved, setProIsSaved] = useState(false);
  const [isLoadingPro, setIsLoadingPro] = useState(false);
  const [analysisStatus, setAnalysisStatus] = useState<AnalysisStatus>('waiting');
  const [snapshot, setSnapshot] = useState<AnalysisSnapshot | null>(null);
  const [progress, setProgress] = useState<ProgressEntry[]>(() => loadProgress());
  const [currentEntry, setCurrentEntry] = useState<ProgressEntry | null>(null);
  const [fineOpen, setFineOpen] = useState(false);
  const strokeRef = useRef(stroke);
  strokeRef.current = stroke;
  const [proHandedness, setProHandedness] = useState<Handedness>('right');
  const smoothingRef = useRef<Record<PlayerSlot, SmoothingState | null>>({ my: null, pro: null });
  const [showSkeleton, setShowSkeleton] = useState(true);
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

  // Revoke object URLs on unmount
  useEffect(() => {
    return () => {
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

    if (!video || !state.videoUrl) return;

    const activeRoi = roiOverride !== undefined ? roiOverride : state.roi;

    if (state.isDemo) {
      const demoPose = getDemoPoseForTime(slot, video.currentTime, activeRoi);
      setSlot((prev) => ({ ...prev, landmarks: demoPose }));
      return;
    }

    const detected = poseEngine.detectPoseFromVideo(video, activeRoi);
    if (detected !== null) {
      const smoothed = smoothPose(
        smoothingRef.current[slot],
        video.currentTime,
        detected.landmarks,
        detected.worldLandmarks
      );
      smoothingRef.current[slot] = smoothed;
      setSlot((prev) => ({
        ...prev,
        landmarks: smoothed.landmarks,
        worldLandmarks: smoothed.worldLandmarks,
        aspectRatio: detected.aspectRatio,
      }));
    }
  }, []);

  // Ensure MediaPipe model is loaded whenever a real user video is loaded (metrics need it even with the skeleton hidden)
  useEffect(() => {
    const hasRealVideo =
      (mySlot.videoUrl && !mySlot.isDemo) || (proSlot.videoUrl && !proSlot.isDemo);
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
      if (now - lastPoseMs >= 55) {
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
    (slot: PlayerSlot, file: Blob, name: string = (file as File).name ?? 'clip') => {
      const url = URL.createObjectURL(file);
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
          fileName: name,
          videoUrl: url,
          isDemo: false,
          currentTime: 0,
          duration: 0,
          roi: null,
          landmarks: null,
          worldLandmarks: null,
          aspectRatio: null,
        };
      });

      if (slot === 'my') {
        setAbLoop({ enabled: false, pointA: null, pointB: null, proPointA: null });
      }
    },
    []
  );

  const handleLoadDemoClips = useCallback(async () => {
    if (isLoadingDemo) return;
    setIsLoadingDemo(true);
    setIsPlaying(false);
    myVideoRef.current?.pause();
    proVideoRef.current?.pause();

    try {
      const [myUrl, proUrl] = await Promise.all([
        generateDemoVideoBlobUrl('my'),
        generateDemoVideoBlobUrl('pro'),
      ]);

      setMySlot((prev) => {
        if (prev.videoUrl) URL.revokeObjectURL(prev.videoUrl);
        return {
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
          fileName: 'chingotto-forehand-volley.webm',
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
  }, [isLoadingDemo]);

  const seekSlot = useCallback(
    (slot: PlayerSlot, targetSec: number) => {
      const video = slot === 'my' ? myVideoRef.current : proVideoRef.current;
      const state = slot === 'my' ? mySlotRef.current : proSlotRef.current;
      const setSlot = slot === 'my' ? setMySlot : setProSlot;
      if (!video || !state.videoUrl) return;

      const dur = video.duration && Number.isFinite(video.duration) ? video.duration : state.duration;
      const next = clampTime(targetSec, dur);
      video.currentTime = next;
      setSlot((prev) => ({
        ...prev,
        currentTime: next,
        landmarks: prev.isDemo ? getDemoPoseForTime(slot, next, prev.roi) : prev.landmarks,
      }));
      if (!state.isDemo) {
        requestAnimationFrame(() => runPoseForSlot(slot));
      }
    },
    [runPoseForSlot]
  );

  const pauseAll = useCallback(() => {
    myVideoRef.current?.pause();
    proVideoRef.current?.pause();
    setIsPlaying(false);
  }, []);

  const handleTogglePlay = useCallback(() => {
    const myVid = myVideoRef.current;
    const proVid = proVideoRef.current;
    const hasMy = !!mySlotRef.current.videoUrl && !!myVid;
    const hasPro = !!proSlotRef.current.videoUrl && !!proVid;
    if (!hasMy && !hasPro) return;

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
    setIsPlaying(true);
    void Promise.all(playPromises);
  }, [pauseAll]);

  const handleStepSlotFrames = useCallback(
    (slot: PlayerSlot, frames: number) => {
      pauseAll();
      const video = slot === 'my' ? myVideoRef.current : proVideoRef.current;
      const state = slot === 'my' ? mySlotRef.current : proSlotRef.current;
      if (!video || !state.videoUrl) return;
      const dur = video.duration && Number.isFinite(video.duration) ? video.duration : state.duration;
      const next = stepFrame(video.currentTime, frames, dur);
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
        seekSlot('my', stepFrame(myVideoRef.current.currentTime, frames, dur));
      }
      if (proSlotRef.current.videoUrl && proVideoRef.current) {
        const dur = proVideoRef.current.duration || proSlotRef.current.duration;
        seekSlot('pro', stepFrame(proVideoRef.current.currentTime, frames, dur));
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
      const startA = prev.pointA !== null && prev.pointA < myTime - 0.1 ? prev.pointA : Math.max(0, Number((myTime - 2.0).toFixed(2)));
      const proStart = prev.proPointA !== null ? prev.proPointA : Number((proVideoRef.current?.currentTime ?? 0).toFixed(2));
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
      smoothingRef.current[slot] = null;
      setSlot((prev) => ({ ...prev, roi }));
      setSelectingRoiSlot(null);
      requestAnimationFrame(() => runPoseForSlot(slot, roi));
    },
    [runPoseForSlot]
  );

  // Compute live biomechanical metrics & 3 plain-language coaching cues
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
  const coachingCues = useMemo(
    () => generateCoachingCues(myMetrics, proMetrics),
    [myMetrics, proMetrics]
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
    if (isAnalyzingMovement) return;
    pauseAll();
    setIsAnalyzingMovement(true);
    try {
      const run = async (slot: PlayerSlot) => {
        const state = slot === 'my' ? mySlotRef.current : proSlotRef.current;
        if (!state.videoUrl) return null;
        const video = slot === 'my' ? myVideoRef.current : proVideoRef.current;
        const samples = await scanMovement({
          video,
          slot,
          isDemo: state.isDemo,
          duration: state.duration,
          currentTime: video?.currentTime ?? state.currentTime,
          roi: state.roi,
          abLoop: slot === 'my' ? abLoopRef.current : undefined,
        });
        smoothingRef.current[slot] = null;
        return analyzeMovement(samples, slot === 'my' ? myHandedness : proHandedness);
      };
      setMyMovement(await run('my'));
      setProMovement(await run('pro'));
    } finally {
      setIsAnalyzingMovement(false);
    }
  }, [isAnalyzingMovement, pauseAll, myHandedness, proHandedness]);

  const movementCues = useMemo(
    () => (myMovement && proMovement ? compareMovement(myMovement, proMovement) : []),
    [myMovement, proMovement]
  );

  const handleAutoSyncContact = useCallback(async () => {
    if (isAutoSyncing) return;
    pauseAll();
    setShowSkeleton(true);
    setIsAutoSyncing(true);

    try {
      const hasMy = !!mySlotRef.current.videoUrl;
      const hasPro = !!proSlotRef.current.videoUrl;

      const myPeak = hasMy
        ? await detectPeakContactInVideo({
            video: myVideoRef.current,
            slot: 'my',
            isDemo: mySlotRef.current.isDemo,
            duration: mySlotRef.current.duration,
            currentTime: myVideoRef.current?.currentTime ?? mySlotRef.current.currentTime,
            roi: mySlotRef.current.roi,
            handedness: myHandedness,
            abLoop: abLoopRef.current,
            contactStyle: getStroke(strokeRef.current).contactStyle,
          })
        : null;

      const proPeak = hasPro
        ? await detectPeakContactInVideo({
            video: proVideoRef.current,
            slot: 'pro',
            isDemo: proSlotRef.current.isDemo,
            duration: proSlotRef.current.duration,
            currentTime: proVideoRef.current?.currentTime ?? proSlotRef.current.currentTime,
            roi: proSlotRef.current.roi,
            handedness: proHandedness,
            contactStyle: getStroke(strokeRef.current).contactStyle,
          })
        : null;

      if (myPeak !== null) seekSlot('my', myPeak);
      if (proPeak !== null) seekSlot('pro', proPeak);
    } finally {
      setIsAutoSyncing(false);
    }
  }, [isAutoSyncing, pauseAll, myHandedness, proHandedness, seekSlot]);

  // ---- Simple 3-step flow: clip & stroke -> automatic analysis -> coach view ----

  const isAutoSyncingRef = useRef(isAutoSyncing);
  isAutoSyncingRef.current = isAutoSyncing;
  const handleAutoSyncContactRef = useRef(handleAutoSyncContact);
  handleAutoSyncContactRef.current = handleAutoSyncContact;

  const handleSelectProFile = useCallback(
    (file: File) => {
      const forStroke = strokeRef.current;
      handleSelectFile('pro', file);
      setProIsSaved(false);
      void saveProClip({
        stroke: forStroke,
        name: file.name,
        blob: file,
        handedness: proHandedness,
        savedAt: new Date().toISOString(),
      }).then((ok) => {
        if (ok && strokeRef.current === forStroke) setProIsSaved(true);
      });
    },
    [handleSelectFile, proHandedness]
  );

  // Suggest the saved pro clip for the chosen stroke (or clear a clip that belongs to another stroke)
  useEffect(() => {
    let cancelled = false;
    setIsLoadingPro(true);
    void loadProClip(stroke).then((record) => {
      if (cancelled) return;
      setIsLoadingPro(false);
      if (record) {
        handleSelectFile('pro', record.blob, record.name);
        setProHandedness(record.handedness);
        setProIsSaved(true);
      } else {
        setProIsSaved(false);
        if (!proSlotRef.current.isDemo) {
          setProSlot((prev) => {
            if (prev.videoUrl) URL.revokeObjectURL(prev.videoUrl);
            return INITIAL_SLOT;
          });
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, [stroke, handleSelectFile]);

  const handleChangeStroke = useCallback((next: StrokeId) => {
    setStroke(next);
    writePref(STROKE_KEY, next);
  }, []);

  const handleChangeMyHandedness = useCallback((hand: Handedness) => {
    setMyHandedness(hand);
    writePref(HAND_KEY, hand);
  }, []);

  /** Stores the analysed frame as this clip's result (demo clips are not logged). */
  const commitResult = useCallback(
    (key: string, my: BiomechanicsMetrics, pro: BiomechanicsMetrics, reuseId: string | null) => {
      setSnapshot({ key, my, pro });
      const plan = buildCoachPlan(strokeRef.current, my, pro);
      const entry = createProgressEntry(
        plan,
        my,
        mySlotRef.current.fileName,
        proSlotRef.current.fileName
      );
      if (reuseId) entry.id = reuseId;
      setCurrentEntry(entry);
      if (!mySlotRef.current.isDemo && plan.hasData) {
        setProgress(saveProgressEntry(entry));
      }
    },
    []
  );

  const analysisKey =
    mySlot.videoUrl && proSlot.videoUrl && mySlot.duration > 0 && proSlot.duration > 0
      ? `${mySlot.videoUrl}|${proSlot.videoUrl}|${stroke}|${myHandedness}`
      : null;
  const runningKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!analysisKey) {
      runningKeyRef.current = null;
      setAnalysisStatus('waiting');
      setSnapshot(null);
      setCurrentEntry(null);
      return;
    }
    if (runningKeyRef.current === analysisKey) return;
    runningKeyRef.current = analysisKey;
    setAnalysisStatus('analyzing');
    setSnapshot(null);
    setCurrentEntry(null);

    void (async () => {
      // Wait until a previous scan has finished, then find and sync both contact frames
      while (isAutoSyncingRef.current) await wait(150);
      if (runningKeyRef.current !== analysisKey) return;
      await handleAutoSyncContactRef.current();
      // Let the seeked frames decode and the pose model read them
      await wait(450);
      runPoseForSlot('my');
      runPoseForSlot('pro');
      await wait(350);
      if (runningKeyRef.current !== analysisKey) return;
      commitResult(analysisKey, myMetricsRef.current, proMetricsRef.current, null);
      setAnalysisStatus('done');
    })();
  }, [analysisKey, commitResult, runPoseForSlot]);

  const handleUseCurrentFrame = useCallback(() => {
    if (!analysisKey) return;
    commitResult(analysisKey, myMetricsRef.current, proMetricsRef.current, currentEntry?.id ?? null);
    setAnalysisStatus('done');
  }, [analysisKey, commitResult, currentEntry]);

  const coachPlan = useMemo(
    () => (snapshot ? buildCoachPlan(stroke, snapshot.my, snapshot.pro) : null),
    [snapshot, stroke]
  );
  const strokeHistory = useMemo(() => entriesForStroke(progress, stroke), [progress, stroke]);
  const progressComparison = useMemo(() => {
    if (!coachPlan || !coachPlan.hasData) return null;
    const previous = strokeHistory.find((e) => e.id !== currentEntry?.id);
    return compareWithPrevious(coachPlan, previous);
  }, [coachPlan, strokeHistory, currentEntry]);

  const handleCopyJson = useCallback(async () => {
    if (!currentEntry) return false;
    return copyToClipboard(JSON.stringify(buildMaximusExport(currentEntry), null, 2));
  }, [currentEntry]);
  const handleCopyText = useCallback(async () => {
    if (!currentEntry) return false;
    return copyToClipboard(buildMaximusText(currentEntry));
  }, [currentEntry]);

  const handleSaveSnapshot = useCallback(async () => {
    if (snapshotStatus === 'saving') return;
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
      myMetrics,
      proMetrics,
      myRoi: mySlotRef.current.roi,
      proRoi: proSlotRef.current.roi,
      cues: coachingCues,
      myHandedness,
      proHandedness,
      speed,
      showSkeleton,
    });
    setSnapshotStatus(ok ? 'saved' : 'idle');
    if (ok) {
      setTimeout(() => setSnapshotStatus('idle'), 2200);
    }
  }, [snapshotStatus, myMetrics, proMetrics, coachingCues, myHandedness, proHandedness, speed, showSkeleton]);

  // Laptop keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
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

  const step = !mySlot.videoUrl || !proSlot.videoUrl ? 1 : analysisStatus === 'done' ? 3 : 2;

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

        <nav aria-label="Weitere Werkzeuge" className="flex items-center gap-1 sm:gap-4 text-xs font-medium text-[#94A3B8]">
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
          {['Clip & Schlag', 'Analyse', 'Coach'].map((label, i) => {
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

        {/* Step 3 first once ready: the coach view */}
        <CoachView
          status={analysisStatus}
          plan={coachPlan}
          comparison={progressComparison}
          history={strokeHistory}
          currentEntryId={currentEntry?.id ?? null}
          canExport={!!currentEntry}
          onCopyJson={handleCopyJson}
          onCopyText={handleCopyText}
        />

        {/* Step 1: clip & stroke (moves below the videos once the coach view is ready) */}
        {step !== 3 && clipStrokePicker}
        {hasAnyVideo && (
          <div className={`grid ${fineOpen ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-2'} gap-2 sm:gap-4 items-stretch`}>
              <VideoComparePane
                slot="my"
                title="Ich"
                accentColor="#C6F135"
                fileName={mySlot.fileName}
                videoUrl={mySlot.videoUrl}
                isDemo={mySlot.isDemo}
                videoRef={myVideoRef}
                currentTime={mySlot.currentTime}
                duration={mySlot.duration}
                landmarks={mySlot.landmarks}
                metrics={myMetrics}
                handedness={myHandedness}
                showSkeleton={showSkeleton}
                roi={mySlot.roi}
                isSelectingRoi={selectingRoiSlot === 'my'}
                abLoop={abLoop}
                onSelectFile={(f) => handleSelectFile('my', f)}
                showFineControls={fineOpen}
                showMetrics={false}
                onSeek={(t) => seekSlot('my', t)}
                onStepFrames={(f) => handleStepSlotFrames('my', f)}
                onNudgeSeconds={(s) => handleNudgeSlotSeconds('my', s)}
                onToggleSelectRoi={() =>
                  setSelectingRoiSlot((prev) => (prev === 'my' ? null : 'my'))
                }
                onCommitRoi={(roi) => handleCommitRoi('my', roi)}
                onTimeUpdate={(t) => {
                  setMySlot((prev) => ({
                    ...prev,
                    currentTime: t,
                    landmarks: prev.isDemo ? getDemoPoseForTime('my', t, prev.roi) : prev.landmarks,
                  }));
                  if (!isPlayingRef.current && !mySlotRef.current.isDemo) {
                    runPoseForSlot('my');
                  }
                }}
                onLoadedMetadata={(dur) => {
                  setMySlot((prev) => ({
                    ...prev,
                    duration: Number.isFinite(dur) && dur > 0 ? dur : prev.duration,
                  }));
                  requestAnimationFrame(() => runPoseForSlot('my'));
                }}
                onEnded={() => {
                  if (!abLoopRef.current.enabled) {
                    setIsPlaying(false);
                  }
                }}
              />

              <VideoComparePane
                slot="pro"
                title="Pro"
                accentColor="#38BDF8"
                fileName={proSlot.fileName}
                videoUrl={proSlot.videoUrl}
                isDemo={proSlot.isDemo}
                videoRef={proVideoRef}
                currentTime={proSlot.currentTime}
                duration={proSlot.duration}
                landmarks={proSlot.landmarks}
                metrics={proMetrics}
                handedness={proHandedness}
                showSkeleton={showSkeleton}
                roi={proSlot.roi}
                isSelectingRoi={selectingRoiSlot === 'pro'}
                onSelectFile={handleSelectProFile}
                showFineControls={fineOpen}
                showMetrics={false}
                onSeek={(t) => seekSlot('pro', t)}
                onStepFrames={(f) => handleStepSlotFrames('pro', f)}
                onNudgeSeconds={(s) => handleNudgeSlotSeconds('pro', s)}
                onToggleSelectRoi={() =>
                  setSelectingRoiSlot((prev) => (prev === 'pro' ? null : 'pro'))
                }
                onCommitRoi={(roi) => handleCommitRoi('pro', roi)}
                onTimeUpdate={(t) => {
                  setProSlot((prev) => ({
                    ...prev,
                    currentTime: t,
                    landmarks: prev.isDemo ? getDemoPoseForTime('pro', t, prev.roi) : prev.landmarks,
                  }));
                  if (!isPlayingRef.current && !proSlotRef.current.isDemo) {
                    runPoseForSlot('pro');
                  }
                }}
                onLoadedMetadata={(dur) => {
                  setProSlot((prev) => ({
                    ...prev,
                    duration: Number.isFinite(dur) && dur > 0 ? dur : prev.duration,
                  }));
                  requestAnimationFrame(() => runPoseForSlot('pro'));
                }}
                onEnded={() => {
                  if (!abLoopRef.current.enabled && !mySlotRef.current.videoUrl) {
                    setIsPlaying(false);
                  }
                }}
              />
          </div>
        )}

        {step === 3 && clipStrokePicker}
        {/* Optional fine-tuning, collapsed by default */}
        <details
          className="group bg-[#121824] border border-[#1F2937] rounded-xl"
          open={fineOpen}
          onToggle={(e) => setFineOpen((e.currentTarget as HTMLDetailsElement).open)}
        >
          <summary className="min-h-[48px] px-4 flex items-center justify-between cursor-pointer list-none text-sm font-semibold text-[#E2E8F0]">
            <span>Feinjustieren (optional)</span>
            <ChevronDown className="w-4 h-4 text-[#94A3B8] transition-transform group-open:rotate-180" aria-hidden="true" />
          </summary>
          <div className="px-3 pb-3 space-y-3">
            <p className="text-xs text-[#94A3B8] px-1">
              Falls der Treffpunkt nicht stimmt: Frames verschieben und dann den aktuellen Frame übernehmen.
            </p>
            <button
              type="button"
              disabled={!analysisKey}
              onClick={handleUseCurrentFrame}
              className="w-full min-h-[44px] px-4 rounded-lg bg-[#182030] border border-[#334155] text-sm font-semibold text-[#F3F5F8] flex items-center justify-center gap-2 disabled:opacity-40 cursor-pointer hover:bg-[#222D42]"
            >
              <Crosshair className="w-4 h-4 text-[#C6F135]" aria-hidden="true" />
              Diesen Frame als Treffpunkt nehmen
            </button>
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
          onAutoSyncContact={handleAutoSyncContact}
          onChangeSpeed={setSpeed}
          onChangeHandedness={(slot, hand) =>
            slot === 'my' ? setMyHandedness(hand) : setProHandedness(hand)
          }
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
            <ChevronDown className="w-4 h-4 text-[#94A3B8] transition-transform group-open:rotate-180" aria-hidden="true" />
          </summary>
          <div className="px-4 pb-4 space-y-3">
            <p className="text-xs text-[#94A3B8]">
              {snapshot ? 'Werte im erkannten Treffpunkt.' : 'Live-Werte im aktuellen Frame.'}
            </p>
            <MetricsDetails my={snapshot?.my ?? myMetrics} pro={snapshot?.pro ?? proMetrics} />
            <ComparisonDeltaBar cues={coachingCues} />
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
              disabled={!hasAnyVideo || snapshotStatus === 'saving'}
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

        {/* Quiet Inline Contextual Footer / Model Notice */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 pt-1 text-xs text-[#64748B]">
          <div className="flex flex-wrap items-center gap-2">
            <span>100% Client-Side & Offline</span>
            <span aria-hidden="true">·</span>
            <span>Local MediaPipe PoseLandmarker</span>
            {poseStatus === 'loading' && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[#CBD5E1]">Loading pose model...</span>
              </>
            )}
            {poseStatus === 'offline-fallback' && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[#FBBF24]">
                  Connect once to cache MediaPipe pose weights for custom videos
                </span>
              </>
            )}
          </div>

          <div className="hidden md:flex items-center gap-3 font-mono text-[11px] text-[#64748B]">
            <span>Space Play/Pause</span>
            <span>, / . Sync ±1f</span>
            <span>A / D My ±1f</span>
            <span>J / L Pro ±1f</span>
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
