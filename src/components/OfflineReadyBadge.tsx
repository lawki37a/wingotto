import React from 'react';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { useOfflineReadiness } from '../hooks/useOfflineReadiness';

export const OfflineReadyBadge: React.FC = () => {
  const { phase, snapshot, warmNow } = useOfflineReadiness();

  if (phase === 'offline-ready') {
    return (
      <span
        data-testid="offline-ready-badge"
        data-offline-state="ready"
        title="App shell, MediaPipe WASM, and PoseLandmarker model are cached for 100% offline use"
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#0E241C] border border-[#22C55E]/35 text-[11px] font-semibold text-[#4ADE80] whitespace-nowrap shrink-0"
      >
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>Offline Ready</span>
      </span>
    );
  }

  if (phase === 'caching') {
    return (
      <span
        data-testid="offline-ready-badge"
        data-offline-state="caching"
        title="Caching app shell, MediaPipe WASM, and pose model for offline use"
        className="inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-medium text-[#94A3B8] whitespace-nowrap shrink-0"
      >
        <Loader2 className="w-3 h-3 animate-spin text-[#C6F135] shrink-0" aria-hidden="true" />
        <span className="hidden md:inline">Caching Offline…</span>
      </span>
    );
  }

  if (phase === 'partial' && snapshot.swActive) {
    return (
      <button
        type="button"
        onClick={warmNow}
        data-testid="offline-ready-badge"
        data-offline-state="partial"
        title="Retry caching the MediaPipe pose model for offline tracking"
        className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] font-medium text-[#94A3B8] hover:text-[#F3F5F8] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <span>Cache Model</span>
      </button>
    );
  }

  return null;
};
