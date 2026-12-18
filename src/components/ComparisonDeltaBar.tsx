import React from 'react';
import { ArrowDownRight, ArrowUpRight, Check, Minus } from 'lucide-react';
import type { ComparisonDelta } from '../types/padel';

interface ComparisonDeltaBarProps {
  deltas: ComparisonDelta;
}

function getStatusColor(status: 'neutral' | 'aligned' | 'notice' | 'alert'): string {
  switch (status) {
    case 'aligned':
      return 'text-[#4ADE80]';
    case 'notice':
      return 'text-[#FBBF24]';
    case 'alert':
      return 'text-[#FB7185]';
    default:
      return 'text-[#94A3B8]';
  }
}

function DeltaIcon({
  delta,
  status,
}: {
  delta: number | null;
  status: 'neutral' | 'aligned' | 'notice' | 'alert';
}) {
  const colorClass = getStatusColor(status);
  if (delta === null) {
    return <Minus className={`w-4 h-4 shrink-0 ${colorClass}`} aria-hidden="true" />;
  }
  if (status === 'aligned') {
    return <Check className={`w-4 h-4 shrink-0 ${colorClass}`} aria-hidden="true" />;
  }
  if (delta > 0) {
    return <ArrowUpRight className={`w-4 h-4 shrink-0 ${colorClass}`} aria-hidden="true" />;
  }
  return <ArrowDownRight className={`w-4 h-4 shrink-0 ${colorClass}`} aria-hidden="true" />;
}

export const ComparisonDeltaBar: React.FC<ComparisonDeltaBarProps> = ({ deltas }) => {
  const items = [
    {
      id: 'knee',
      summary: deltas.kneeSummary,
      delta: deltas.kneeDelta,
      status: deltas.kneeStatus,
      cue: 'Stance depth',
    },
    {
      id: 'elbow',
      summary: deltas.elbowSummary,
      delta: deltas.elbowDelta,
      status: deltas.elbowStatus,
      cue: 'Volley prep compactness',
    },
    {
      id: 'shoulder',
      summary: deltas.shoulderSummary,
      delta: deltas.shoulderTiltDelta,
      status: deltas.shoulderStatus,
      cue: 'Torso balance',
    },
  ];

  return (
    <section
      aria-label="Biomechanical Comparison Deltas"
      data-testid="comparison-delta-bar"
      className="bg-[#121824] border border-[#1F2937] rounded-xl overflow-hidden"
    >
      <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-[#1F2937]">
        {items.map((item) => (
          <div key={item.id} className="px-4 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <DeltaIcon delta={item.delta} status={item.status} />
                <span
                  data-testid={`delta-${item.id}`}
                  className={`font-mono tabular-nums text-xs sm:text-sm font-semibold truncate ${getStatusColor(
                    item.status
                  )}`}
                >
                  {item.summary}
                </span>
              </div>
              <p className="mt-0.5 pl-6 text-[11px] text-[#64748B]">{item.cue}</p>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
};
