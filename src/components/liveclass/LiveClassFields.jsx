// Form controls shared by the teacher and admin schedule / edit forms.
//   ClassPicker: pick a class (Pre-K, Kindergarten, Class 1-12, College /
//     University, Competitive Exams) or "Other" and type one.
//   DurationInput: minutes, typed freely (15-60, a class is at most 1 hour) with common values suggested.
import { useId, useState } from "react";
import { CLASS_OPTIONS } from "../../services/liveClassEligibility";
import { DURATIONS, MAX_DURATION, MIN_DURATION } from "../../services/liveClassTime";

const OTHER = "__other";

export function ClassPicker({ value = "", onChange, disabled = false, className = "", inputClassName = className }) {
  const [typing, setTyping] = useState(() => Boolean(value) && !CLASS_OPTIONS.includes(value));
  const choose = (e) => {
    const next = e.target.value;
    setTyping(next === OTHER);
    onChange(next === OTHER ? "" : next);
  };
  return (
    <>
      <select value={typing ? OTHER : value} onChange={choose} disabled={disabled} aria-label="Class" className={className}>
        <option value="">Choose a class</option>
        {CLASS_OPTIONS.map((c) => <option key={c} value={c}>{c}</option>)}
        <option value={OTHER}>Other (type it)</option>
      </select>
      {typing && (
        <input value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} maxLength={60}
          aria-label="Type the class" placeholder="e.g. JEE batch, Class 10 Science" className={`${inputClassName} mt-2`} />
      )}
    </>
  );
}

export function DurationInput({ value, onChange, className = "" }) {
  const listId = `lc-durations-${useId().replace(/:/g, "")}`;
  return (
    <>
      <input type="number" inputMode="numeric" min={MIN_DURATION} max={MAX_DURATION} step={5} list={listId}
        value={value} onChange={(e) => onChange(e.target.value)} aria-label="Duration (minutes)" className={className} />
      <datalist id={listId}>{DURATIONS.map((m) => <option key={m} value={m} />)}</datalist>
    </>
  );
}
