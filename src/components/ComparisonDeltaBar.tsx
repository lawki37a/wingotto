import React from 'react';
import { AlertTriangle, CheckCircle2, Minus } from 'lucide-react';
import type { CoachingCue, CueTone } from '../types/padel';

interface ComparisonDeltaBarProps {
  cues: CoachingCue[];
}

function getToneClasses(tone: CueTone): string {
  switch (tone) {
    case 'good':
      return 'text-[#4ADE80]';
    case 'adjust':
      return 'text-[#FBBF24]';
    default:
      return 'text-[#94A3B8]';
  }
}

function CueIcon({ tone }: { tone: CueTone }) {
  const colorClass = getToneClasses(tone);
  if (tone === 'good') {
    return <CheckCircle2 className={`w-4 h-4 shrink-0 mt-0.5 ${colorClass}`} aria-hidden="true" />;
  }
  if (tone === 'adjust') {
    return <AlertTriangle className={`w-4 h-4 shrink-0 mt-0.5 ${colorClass}`} aria-hidden="true" />;
  }
  return <Minus className={`w-4 h-4 shrink-0 mt-0.5 ${colorClass}`} aria-hidden="true" />;
}

export const ComparisonDeltaBar: React.FC<ComparisonDeltaBarProps> = ({ cues }) => {
  return (
    <section
      aria-label="Automatic Coaching Cues"
      data-testid="coaching-cues-bar"
      className="bg-[#121824] border border-[#1F2937] rounded-xl overflow-hidden"
    >
      <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-[#1F2937]">
        {cues.map((cue) => (
          <div key={cue.id} className="px-4 py-3 flex items-start gap-2.5">
            <CueIcon tone={cue.tone} />
            <p
              data-testid={`cue-${cue.id}`}
              className={`text-xs sm:text-sm font-semibold leading-snug ${getToneClasses(cue.tone)}`}
            >
              {cue.headline}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
};
