import React, { useRef } from 'react';
import { CheckCircle2, Hand, Loader2, Upload } from 'lucide-react';
import type { Handedness } from '../types/padel';
import { STROKES, type StrokeId } from '../utils/coach';
import { mayBeVideo, videoAccept } from '../utils/videoFiles';

interface ClipStrokePickerProps {
  stroke: StrokeId;
  myFileName: string | null;
  proFileName: string | null;
  proIsSaved: boolean;
  isLoadingPro: boolean;
  myHandedness: Handedness;
  onChangeStroke: (stroke: StrokeId) => void;
  onSelectMyFile: (file: File) => void;
  onSelectProFile: (file: File) => void;
  onChangeMyHandedness: (hand: Handedness) => void;
}

function FilePick({
  label,
  fileName,
  hint,
  onSelect,
  primary,
  testId,
}: {
  label: string;
  fileName: string | null;
  hint: React.ReactNode;
  onSelect: (file: File) => void;
  primary?: boolean;
  testId: string;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={() => inputRef.current?.click()}
      className={`w-full min-h-[64px] px-3.5 py-2.5 rounded-xl border text-left flex items-center gap-3 transition-colors cursor-pointer ${
        fileName
          ? 'bg-[#0E1420] border-[#263245] hover:bg-[#141C2B]'
          : primary
            ? 'bg-[#C6F135] border-[#C6F135] text-[#0B0F17] hover:bg-[#D4F75C]'
            : 'bg-[#0E1420] border-dashed border-[#334155] hover:bg-[#141C2B]'
      }`}
    >
      {fileName ? (
        <CheckCircle2 className="w-5 h-5 shrink-0 text-[#4ADE80]" aria-hidden="true" />
      ) : (
        <Upload className={`w-5 h-5 shrink-0 ${primary ? 'text-[#0B0F17]' : 'text-[#94A3B8]'}`} aria-hidden="true" />
      )}
      <span className="min-w-0 flex-1">
        <span className={`block text-sm font-semibold ${fileName ? 'text-[#F3F5F8]' : ''}`}>{label}</span>
        <span className={`block text-xs truncate ${fileName ? 'text-[#94A3B8]' : primary ? 'text-[#0B0F17]/70' : 'text-[#94A3B8]'}`}>
          {fileName ?? hint}
        </span>
      </span>
      <input
        ref={inputRef}
        type="file"
        accept={videoAccept()}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f && mayBeVideo(f)) onSelect(f);
          else if (f) window.alert('Das ist kein Video. Bitte eine Videodatei wählen.');
          e.target.value = '';
        }}
      />
    </button>
  );
}

export const ClipStrokePicker: React.FC<ClipStrokePickerProps> = ({
  stroke,
  myFileName,
  proFileName,
  proIsSaved,
  isLoadingPro,
  myHandedness,
  onChangeStroke,
  onSelectMyFile,
  onSelectProFile,
  onChangeMyHandedness,
}) => {
  return (
    <section
      aria-label="Clip und Schlagart wählen"
      data-testid="step-clip-stroke"
      className="bg-[#121824] border border-[#1F2937] rounded-xl px-4 py-4 space-y-3.5"
    >
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-wide text-[#94A3B8] mb-2">Schlagart</p>
        <div role="radiogroup" aria-label="Schlagart" className="flex flex-wrap gap-2">
          {STROKES.map((s) => {
            const active = s.id === stroke;
            return (
              <button
                key={s.id}
                type="button"
                role="radio"
                aria-checked={active}
                data-testid={`stroke-${s.id}`}
                onClick={() => onChangeStroke(s.id)}
                className={`min-h-[42px] px-3 rounded-full text-sm font-semibold border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#C6F135] text-[#0B0F17] border-[#C6F135]'
                    : 'bg-[#0E1420] text-[#E2E8F0] border-[#263245] hover:bg-[#182030]'
                }`}
              >
                {s.label}
              </button>
            );
          })}
        </div>
      </div>

      <FilePick
        testId="pick-my-clip"
        label="Mein Clip"
        fileName={myFileName}
        hint="Video vom Handy wählen"
        onSelect={onSelectMyFile}
        primary
      />

      <FilePick
        testId="pick-pro-clip"
        label={proIsSaved && proFileName ? 'Vergleich (gespeichert)' : 'Vergleich (optional)'}
        fileName={proFileName}
        hint={
          isLoadingPro ? (
            <span className="inline-flex items-center gap-1.5">
              <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" /> Lade Vergleich …
            </span>
          ) : (
            'Eigener guter Ball oder Vorbild'
          )
        }
        onSelect={onSelectProFile}
      />

      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-[#94A3B8] flex items-center gap-1.5">
          <Hand className="w-3.5 h-3.5" aria-hidden="true" />
          Ich spiele mit
        </span>
        <div role="radiogroup" aria-label="Meine Schlaghand" className="flex rounded-lg border border-[#263245] overflow-hidden">
          {(['right', 'left'] as Handedness[]).map((h) => (
            <button
              key={h}
              type="button"
              role="radio"
              aria-checked={myHandedness === h}
              onClick={() => onChangeMyHandedness(h)}
              className={`min-h-[36px] px-3 text-xs font-semibold cursor-pointer ${
                myHandedness === h ? 'bg-[#1F2A3E] text-[#F3F5F8]' : 'bg-[#0E1420] text-[#94A3B8]'
              }`}
            >
              {h === 'right' ? 'Rechts' : 'Links'}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
};
