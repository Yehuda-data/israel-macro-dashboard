import { START_PRESETS, type StartSpec } from '../charts/rebased';

interface Props {
  spec: StartSpec;
  start: number;
  min?: number;
  max?: number;
  onChange: (spec: StartSpec) => void;
}

function isoDate(ms: number | undefined): string | undefined {
  if (ms === undefined || !Number.isFinite(ms)) return undefined;
  return new Date(ms).toISOString().slice(0, 10);
}

/** Start-date selector for rebased / period-return charts. */
export default function StartPicker({ spec, start, min, max, onChange }: Props) {
  return (
    <div className="start-picker">
      <div className="range-buttons" role="group" aria-label="נקודת התחלה">
        {START_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            className={spec.kind === 'preset' && spec.id === p.id ? 'active' : ''}
            onClick={() => onChange({ kind: 'preset', id: p.id })}
          >
            {p.label}
          </button>
        ))}
      </div>
      <input
        type="date"
        className={`date-input${spec.kind === 'custom' ? ' active' : ''}`}
        aria-label="תאריך התחלה"
        value={isoDate(start) ?? ''}
        min={isoDate(min)}
        max={isoDate(max)}
        onChange={(e) => {
          const v = e.target.value;
          if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
            const [y, m, d] = v.split('-').map(Number);
            onChange({ kind: 'custom', date: Date.UTC(y, m - 1, d) });
          }
        }}
      />
    </div>
  );
}
