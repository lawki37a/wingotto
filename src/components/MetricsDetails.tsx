import React from 'react';
import type { BiomechanicsMetrics } from '../types/padel';

interface MetricsDetailsProps {
  my: BiomechanicsMetrics;
  pro: BiomechanicsMetrics;
}

const FACE_DE: Record<string, string> = { Open: 'offen', Flat: 'gerade', Closed: 'geschlossen' };

function fmt(v: number | null, unit: string, signed = false): string {
  if (v === null) return '–';
  return `${signed && v >= 0 ? '+' : ''}${v}${unit}`;
}

/** Side-by-side numbers at the analysed contact frame, for those who want them. */
export const MetricsDetails: React.FC<MetricsDetailsProps> = ({ my, pro }) => {
  const rows: { label: string; my: string; pro: string; delta: string }[] = [
    { label: 'Knie links', my: fmt(my.leftKneeBend, '°'), pro: fmt(pro.leftKneeBend, '°'), delta: d(my.leftKneeBend, pro.leftKneeBend, '°') },
    { label: 'Knie rechts', my: fmt(my.rightKneeBend, '°'), pro: fmt(pro.rightKneeBend, '°'), delta: d(my.rightKneeBend, pro.rightKneeBend, '°') },
    { label: 'Ellbogen (Schlagarm)', my: fmt(my.racketElbowAngle, '°'), pro: fmt(pro.racketElbowAngle, '°'), delta: d(my.racketElbowAngle, pro.racketElbowAngle, '°') },
    { label: 'Schulter-Neigung', my: fmt(my.shoulderTilt, '°'), pro: fmt(pro.shoulderTilt, '°'), delta: d(my.shoulderTilt, pro.shoulderTilt, '°') },
    { label: 'Kontaktpunkt vor dem Körper', my: fmt(my.contactPointCm, ' cm', true), pro: fmt(pro.contactPointCm, ' cm', true), delta: d(my.contactPointCm, pro.contactPointCm, ' cm') },
    {
      label: 'Schlägerfläche',
      my: my.racketOrientation ? FACE_DE[my.racketOrientation] : '–',
      pro: pro.racketOrientation ? FACE_DE[pro.racketOrientation] : '–',
      delta: '',
    },
  ];
  return (
    <table className="w-full text-sm" data-testid="metrics-details">
      <thead>
        <tr className="text-[11px] uppercase tracking-wide text-[#94A3B8]">
          <th className="text-left font-semibold py-1.5">Wert</th>
          <th className="text-right font-semibold py-1.5 text-[#C6F135]">Ich</th>
          <th className="text-right font-semibold py-1.5 text-[#38BDF8]">Pro</th>
          <th className="text-right font-semibold py-1.5">Δ</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-[#1F2937]">
        {rows.map((r) => (
          <tr key={r.label}>
            <td className="py-2 text-[#CBD5E1]">{r.label}</td>
            <td className="py-2 text-right font-mono tabular-nums text-[#F3F5F8]">{r.my}</td>
            <td className="py-2 text-right font-mono tabular-nums text-[#F3F5F8]">{r.pro}</td>
            <td className="py-2 text-right font-mono tabular-nums text-[#94A3B8]">{r.delta}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
};

function d(a: number | null, b: number | null, unit: string): string {
  if (a === null || b === null) return '';
  return fmt(a - b, unit, true);
}
