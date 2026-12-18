import React, { useEffect } from 'react';
import { X } from 'lucide-react';

interface ShortcutsDialogProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUTS = [
  { keys: 'Space', action: 'Play / Pause both videos together' },
  { keys: 'C', action: 'Auto-Sync Contact (jump to peak swing/contact frame)' },
  { keys: ', / .', action: 'Synced frame step (-1 frame / +1 frame at 30fps)' },
  { keys: 'A / D', action: 'Nudge My Video (-1f / +1f) · Hold Shift for ±0.5s' },
  { keys: 'J / L', action: 'Nudge Pro Reference (-1f / +1f) · Hold Shift for ±0.5s' },
  { keys: '[ / ]', action: 'Set A-B loop start (A) and end (B) markers' },
  { keys: 'S', action: 'Toggle pose skeleton overlay on/off' },
];

export const ShortcutsDialog: React.FC<ShortcutsDialogProps> = ({ open, onClose }) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="shortcuts-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
    >
      <div className="w-full max-w-md rounded-xl bg-[#121824] border border-[#1F2937] overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#1F2937]">
          <h3 id="shortcuts-title" className="font-display text-xl font-bold tracking-wide text-[#F3F5F8]">
            Keyboard Shortcuts
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close keyboard shortcuts"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-[#94A3B8] hover:text-white hover:bg-[#1C2536] cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="divide-y divide-[#1F2937] px-5 py-2">
          {SHORTCUTS.map((item) => (
            <div key={item.keys} className="py-3 flex items-center justify-between gap-4">
              <span className="text-xs sm:text-sm text-[#CBD5E1]">{item.action}</span>
              <kbd className="font-mono text-xs font-semibold px-2 py-1 rounded bg-[#0B0F17] border border-[#2A364B] text-[#C6F135] whitespace-nowrap shrink-0">
                {item.keys}
              </kbd>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
