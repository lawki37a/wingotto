export type PlayerSlot = 'my' | 'pro';

export type Handedness = 'right' | 'left';

export type PlaybackSpeed = 0.25 | 0.5 | 1;

export interface NormalizedLandmark {
  x: number;
  y: number;
  z?: number;
  visibility?: number;
}

export interface RoiBox {
  /** Normalized left coordinate [0..1] */
  x: number;
  /** Normalized top coordinate [0..1] */
  y: number;
  /** Normalized width [0..1] */
  width: number;
  /** Normalized height [0..1] */
  height: number;
}

export interface BiomechanicsMetrics {
  /** Bilateral stance knee angle in degrees (180 = straight, lower = deeper bend) */
  kneeBend: number | null;
  leftKneeBend: number | null;
  rightKneeBend: number | null;
  /** Racket-arm elbow angle (shoulder-elbow-wrist) in degrees */
  racketElbowAngle: number | null;
  /** Absolute shoulder line tilt from horizontal in degrees [0..90] */
  shoulderTilt: number | null;
  /** Signed shoulder tilt: positive = right shoulder lower, negative = left shoulder lower */
  shoulderTiltSigned: number | null;
}

export interface ComparisonDelta {
  kneeDelta: number | null;
  elbowDelta: number | null;
  shoulderTiltDelta: number | null;
  kneeSummary: string;
  elbowSummary: string;
  shoulderSummary: string;
  kneeStatus: 'neutral' | 'aligned' | 'notice' | 'alert';
  elbowStatus: 'neutral' | 'aligned' | 'notice' | 'alert';
  shoulderStatus: 'neutral' | 'aligned' | 'notice' | 'alert';
}

export interface ABLoopState {
  enabled: boolean;
  pointA: number | null;
  pointB: number | null;
  /** Pro reference timestamp captured when Point A was locked so both videos loop in sync */
  proPointA: number | null;
}

export interface VideoSlotInfo {
  slot: PlayerSlot;
  title: string;
  subtitle: string;
  accentColor: string;
  fileName: string | null;
  videoUrl: string | null;
  isDemo: boolean;
}

export type PoseEngineStatus = 'idle' | 'loading' | 'ready' | 'offline-fallback' | 'error';
