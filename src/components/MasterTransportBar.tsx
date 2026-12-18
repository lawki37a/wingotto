import React from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Loader2,
  Pause,
  Play,
  Repeat,
  Target,
  X,
} from 'lucide-react';
import type { ABLoopState, Handedness, PlaybackSpeed, PlayerSlot } from '../types/padel';
import { formatTimestamp } from '../utils/timeSync';

interface MasterTransportBarProps {
  hasAnyVideo: boolean;
  isPlaying: boolean;
  isAutoSyncing: boolean;
  speed: PlaybackSpeed;
  myHandedness: Handedness;
  proHandedness: Handedness;
  showSkeleton: boolean;
  abLoop: ABLoopState;
  onTogglePlay: () => void;
  onSyncedStep: (frames: number) => void;
  onAutoSyncContact: () => void;
  onChangeSpeed: (speed: PlaybackSpeed) => void;
  onChangeHandedness: (slot: PlayerSlot, hand: Handedness) => void;
  onToggleSkeleton: () => void;
  onSetPointA: () => void;
  onSetPointB: () => void;
  onToggleABLoop: () => void;
  onClearABLoop: () => void;
}

const SPEEDS: PlaybackSpeed[] = [0.25, 0.5, 1];

export const MasterTransportBar: React.FC<MasterTransportBarProps> = ({
  hasAnyVideo,
  isPlaying,
  isAutoSyncing,
  speed,
  myHandedness,
  proHandedness,
  showSkeleton,
  abLoop,
  onTogglePlay,
  onSyncedStep,
  onAutoSyncContact,
  onChangeSpeed,
  onChangeHandedness,
  onToggleSkeleton,
  onSetPointA,
  onSetPointB,
  onToggleABLoop,
  onClearABLoop,
}) => {
  const hasLoopPoints = abLoop.pointA !== null || abLoop.pointB !== null;

  return (
    <section
      aria-label="Master Playback and Analysis Controls"
      className="bg-[#121824] border border-[#1F2937] rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3"
    >
      {/* Synced Playback Group */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!hasAnyVideo}
          onClick={() => onSyncedStep(-1)}
          aria-label="Step both videos back 1 frame"
          title="Step both -1 frame (,)"
          className="min-h-[44px] px-3 rounded-lg bg-[#182030] hover:bg-[#222D42] active:scale-95 text-xs font-mono font-semibold text-[#E2E8F0] flex items-center gap-1 transition disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#C6F135]"
        >
          <ChevronLeft className="w-4 h-4" aria-hidden="true" />
          <span>-1f</span>
        </button>

        <button
          type="button"
          disabled={!hasAnyVideo}
          onClick={onTogglePlay}
          aria-label={isPlaying ? 'Pause both videos' : 'Play both videos'}
          title="Play / Pause both (Space)"
          className="min-h-[44px] min-w-[116px] px-5 rounded-lg bg-[#C6F135] hover:bg-[#D5F85B] active:scale-[0.98] text-[#0B0F17] text-sm font-bold flex items-center justify-center gap-2 transition disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-white"
        >
          {isPlaying ? (
            <>
              <Pause className="w-4 h-4 fill-current" aria-hidden="true" />
              <span>Pause</span>
            </>
          ) : (
            <>
              <Play className="w-4 h-4 fill-current" aria-hidden="true" />
              <span>Play Both</span>
            </>
          )}
        </button>

        <button
          type="button"
          disabled={!hasAnyVideo}
          onClick={() => onSyncedStep(1)}
          aria-label="Step both videos forward 1 frame"
          title="Step both +1 frame (.)"
          className="min-h-[44px] px-3 rounded-lg bg-[#182030] hover:bg-[#222D42] active:scale-95 text-xs font-mono font-semibold text-[#E2E8F0] flex items-center gap-1 transition disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#C6F135]"
        >
          <span>+1f</span>
          <ChevronRight className="w-4 h-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          disabled={!hasAnyVideo || isAutoSyncing}
          onClick={onAutoSyncContact}
          aria-label="Auto-Sync Contact frame for both videos"
          title="Auto-detect and jump to peak contact frame (C)"
          className="min-h-[44px] px-3.5 rounded-lg bg-[#19283B] hover:bg-[#223650] border border-[#38BDF8]/50 active:scale-[0.98] text-xs font-semibold text-[#E0F2FE] flex items-center gap-1.5 transition disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#C6F135]"
        >
          {isAutoSyncing ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#38BDF8]" aria-hidden="true" />
          ) : (
            <Target className="w-3.5 h-3.5 text-[#38BDF8]" aria-hidden="true" />
          )}
          <span>{isAutoSyncing ? 'Syncing…' : 'Auto-Sync Contact'}</span>
        </button>
      </div>

      {/* Speed Selector */}
      <div
        role="group"
        aria-label="Playback speed"
        className="flex items-center p-1 rounded-lg bg-[#0B0F17] border border-[#1F2937]"
      >
        {SPEEDS.map((s) => {
          const active = speed === s;
          return (
            <button
              key={s}
              type="button"
              onClick={() => onChangeSpeed(s)}
              aria-pressed={active}
              className={`min-h-[36px] px-3 rounded-md font-mono tabular-nums text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#C6F135] ${
                active
                  ? 'bg-[#222D42] text-[#F3F5F8]'
                  : 'text-[#94A3B8] hover:text-[#F3F5F8]'
              }`}
            >
              {s === 1 ? '1.0x' : `${s}x`}
            </button>
          );
        })}
      </div>

      {/* A-B Loop Controls */}
      <div
        role="group"
        aria-label="A-B rally loop controls"
        className="flex flex-wrap items-center gap-1.5"
      >
        <button
          type="button"
          disabled={!hasAnyVideo}
          onClick={onSetPointA}
          aria-label="Set loop start point A"
          title="Set loop point A ([)"
          className="min-h-[44px] px-2.5 rounded-lg bg-[#182030] hover:bg-[#222D42] text-xs font-mono font-medium text-[#E2E8F0] transition disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
        >
          {abLoop.pointA !== null ? `A ${formatTimestamp(abLoop.pointA, false)}` : 'Set A'}
        </button>

        <button
          type="button"
          disabled={!hasAnyVideo}
          onClick={onSetPointB}
          aria-label="Set loop end point B"
          title="Set loop point B (])"
          className="min-h-[44px] px-2.5 rounded-lg bg-[#182030] hover:bg-[#222D42] text-xs font-mono font-medium text-[#E2E8F0] transition disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
        >
          {abLoop.pointB !== null ? `B ${formatTimestamp(abLoop.pointB, false)}` : 'Set B'}
        </button>

        <button
          type="button"
          disabled={!hasAnyVideo}
          onClick={onToggleABLoop}
          aria-pressed={abLoop.enabled}
          aria-label="Toggle A-B loop playback"
          className={`min-h-[44px] px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#C6F135] ${
            abLoop.enabled
              ? 'bg-[#38BDF8] text-[#0B0F17]'
              : 'bg-[#182030] hover:bg-[#222D42] text-[#E2E8F0]'
          }`}
        >
          <Repeat className="w-3.5 h-3.5" aria-hidden="true" />
          <span>A-B Loop</span>
        </button>

        {hasLoopPoints && (
          <button
            type="button"
            onClick={onClearABLoop}
            aria-label="Clear A-B loop points"
            title="Clear A-B loop"
            className="min-h-[44px] min-w-[40px] flex items-center justify-center rounded-lg bg-[#182030] hover:bg-[#222D42] text-[#94A3B8] hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Handedness & Skeleton Controls */}
      <div className="flex flex-wrap items-center gap-2">
        {([
          ['my', 'You', myHandedness],
          ['pro', 'Pro', proHandedness],
        ] as const).map(([slot, label, hand]) => (
          <div
            key={slot}
            role="group"
            aria-label={`${label} racket hand`}
            className="flex items-center gap-1 p-1 rounded-lg bg-[#0B0F17] border border-[#1F2937]"
          >
            <span className="pl-1.5 pr-0.5 text-[11px] font-medium text-[#94A3B8]">{label}</span>
            {(['right', 'left'] as const).map((h) => (
              <button
                key={h}
                type="button"
                onClick={() => onChangeHandedness(slot, h)}
                aria-pressed={hand === h}
                aria-label={`${label} ${h}-handed`}
                className={`min-h-[36px] px-2.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  hand === h
                    ? 'bg-[#222D42] text-[#F3F5F8]'
                    : 'text-[#94A3B8] hover:text-[#F3F5F8]'
                }`}
              >
                {h === 'right' ? 'Right' : 'Left'}
              </button>
            ))}
          </div>
        ))}

        <button
          type="button"
          onClick={onToggleSkeleton}
          aria-pressed={showSkeleton}
          aria-label="Toggle pose skeleton overlay"
          className={`min-h-[44px] px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#C6F135] ${
            showSkeleton
              ? 'bg-[#1F2C3D] text-[#F3F5F8] border border-[#38BDF8]/60'
              : 'bg-[#182030] text-[#94A3B8] hover:text-[#F3F5F8] border border-transparent'
          }`}
        >
          {showSkeleton ? (
            <Eye className="w-3.5 h-3.5 text-[#38BDF8]" aria-hidden="true" />
          ) : (
            <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          <span>Skeleton {showSkeleton ? 'On' : 'Off'}</span>
        </button>
      </div>
    </section>
  );
};
