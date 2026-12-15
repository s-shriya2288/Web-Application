// Live class extras on 100ms, used by LiveClassRoom's Room:
//   ReactionPicker + ReactionsOverlay  emoji reactions (broadcast messages)
//   PollsPanel                         polls and quizzes (100ms interactivity center)
//   DeviceSettings                     choose camera / microphone / speaker
// Raise hand and "be right back" are plain hmsActions calls in LiveClassRoom.
import { useEffect, useMemo, useRef, useState } from "react";
import { selectDevices, selectHMSMessages, selectLocalMediaSettings, selectLocalPeer, selectPollsMap } from "@100mslive/hms-video-store";
import Button from "../ui/Button";
import Modal from "../ui/Modal";
import { hmsActions, useHmsStore } from "../../services/hms/hmsClient";
import { buildPoll, correctOption, isReaction, myAnswer, optionResults, REACTION_TYPE, REACTIONS } from "../../services/hms/classExtras";

// ---------- emoji reactions ----------

export function ReactionPicker({ onClose, onError }) {
  async function send(emoji) {
    onClose();
    try { await hmsActions().sendBroadcastMessage(emoji, REACTION_TYPE); } catch { onError?.("Couldn't send the reaction."); }
  }
  return (
    <div className="fixed bottom-24 left-1/2 z-[65] flex -translate-x-1/2 gap-1 rounded-full bg-[#3c4043] p-1.5 shadow-xl" role="menu" aria-label="Send a reaction">
      {REACTIONS.map((e) => (
        <button key={e} type="button" role="menuitem" onClick={() => send(e)} aria-label={`React ${e}`}
          className="flex h-10 w-10 items-center justify-center rounded-full text-xl hover:bg-white/10">{e}</button>
      ))}
    </div>
  );
}

// Floats each new reaction up the left side of the stage for a few seconds.
export function ReactionsOverlay() {
  const messages = useHmsStore(selectHMSMessages);
  const seen = useRef(null);
  const [floating, setFloating] = useState([]);

  useEffect(() => {
    if (!seen.current) { seen.current = new Set(messages.map((m) => m.id)); return undefined; } // ignore history
    const fresh = messages.filter((m) => !seen.current.has(m.id));
    fresh.forEach((m) => seen.current.add(m.id));
    const added = fresh.filter(isReaction).map((m, i) => ({ id: m.id, emoji: m.message, name: m.senderName || "", left: 4 + ((m.id.length * 7 + i * 13) % 22) }));
    if (!added.length) return undefined;
    setFloating((list) => [...list, ...added].slice(-20));
    const t = window.setTimeout(() => setFloating((list) => list.filter((r) => !added.some((a) => a.id === r.id))), 3200);
    return () => window.clearTimeout(t);
  }, [messages]);

  return (
    <div className="pointer-events-none fixed inset-0 z-[62] overflow-hidden" aria-hidden="true">
      {floating.map((r) => (
        <div key={r.id} className="ul-reaction-float absolute bottom-24 flex flex-col items-center" style={{ left: `${r.left}%` }}>
          <span className="text-4xl">{r.emoji}</span>
          {r.name && <span className="mt-0.5 max-w-[120px] truncate rounded-full bg-black/60 px-2 py-0.5 text-[11px] text-white">{r.name}</span>}
        </div>
      ))}
    </div>
  );
}

// ---------- polls and quizzes ----------

function CreatePoll({ onCancel, onCreated }) {
  const [type, setType] = useState("poll");
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(["", ""]);
  const [correct, setCorrect] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function launch(event) {
    event.preventDefault();
    const { error: problem, params } = buildPoll({ type, question, options, correct });
    if (problem) { setError(problem); return; }
    setSaving(true); setError("");
    try {
      await hmsActions().interactivityCenter.startPoll(params);
      onCreated();
    } catch (err) {
      setError(err?.message ? `Couldn't start it (${err.message}).` : "Couldn't start it. Your role may not be allowed to create polls.");
    } finally { setSaving(false); }
  }

  const field = "w-full rounded-lg border border-black/15 px-3 py-2 text-sm outline-none focus:border-[#1a73e8] focus:ring-2 focus:ring-[#1a73e8]/25";
  return (
    <form onSubmit={launch} className="space-y-3 px-4 py-3" noValidate>
      <div className="inline-flex rounded-full bg-black/5 p-1 text-sm font-semibold" role="radiogroup" aria-label="Type">
        {["poll", "quiz"].map((t) => (
          <button key={t} type="button" role="radio" aria-checked={type === t} onClick={() => setType(t)}
            className={`rounded-full px-4 py-1.5 ${type === t ? "bg-white shadow-sm" : "text-black/55"}`}>{t === "poll" ? "Poll" : "Quiz"}</button>
        ))}
      </div>
      <label className="block text-sm font-semibold">Question
        <textarea value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={250} rows={2} className={`mt-1 ${field}`}
          placeholder={type === "quiz" ? "e.g. What is the value of the discriminant for x² + 2x + 1?" : "e.g. Did you understand this topic?"} />
      </label>
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">Options{type === "quiz" ? " (tick the correct one)" : ""}</legend>
        {options.map((o, i) => (
          <div key={i} className="flex items-center gap-2">
            {type === "quiz" && <input type="radio" name="correct" checked={correct === i} onChange={() => setCorrect(i)} aria-label={`Option ${i + 1} is correct`} className="h-4 w-4 accent-[#1a73e8]" />}
            <input value={o} onChange={(e) => setOptions((list) => list.map((x, j) => (j === i ? e.target.value : x)))} maxLength={100}
              aria-label={`Option ${i + 1}`} placeholder={`Option ${i + 1}`} className={field} />
            {options.length > 2 && (
              <button type="button" aria-label={`Remove option ${i + 1}`} className="rounded-full p-1.5 text-black/45 hover:bg-black/5"
                onClick={() => { setOptions((list) => list.filter((_, j) => j !== i)); setCorrect((c) => (c === i ? null : c != null && c > i ? c - 1 : c)); }}>✕</button>
            )}
          </div>
        ))}
        {options.length < 6 && <button type="button" onClick={() => setOptions((list) => [...list, ""])} className="text-sm font-semibold text-[#1a73e8]">+ Add option</button>}
      </fieldset>
      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={saving} className="rounded-full bg-[#1a73e8] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{saving ? "Starting…" : type === "quiz" ? "Start quiz" : "Start poll"}</button>
        <button type="button" onClick={onCancel} className="rounded-full px-4 py-2 text-sm font-semibold text-black/60 hover:bg-black/5">Cancel</button>
      </div>
    </form>
  );
}

function Leaderboard({ pollId }) {
  const [board, setBoard] = useState(null);
  useEffect(() => {
    let alive = true;
    hmsActions().interactivityCenter.fetchLeaderboard(pollId, 0, 10)
      .then((res) => { if (alive) setBoard(res); })
      .catch(() => { if (alive) setBoard({ entries: [] }); });
    return () => { alive = false; };
  }, [pollId]);
  if (!board) return <p className="text-xs text-black/45">Loading leaderboard…</p>;
  if (!board.entries?.length) return <p className="text-xs text-black/45">No answers yet.</p>;
  return (
    <ol className="space-y-1 text-sm">
      {board.entries.map((e) => (
        <li key={`${e.position}-${e.peer?.peerid || e.peer?.username}`} className="flex items-center justify-between gap-2 rounded-lg bg-black/[0.03] px-3 py-1.5">
          <span className="truncate"><b className="mr-2 text-black/45">{e.position}.</b>{e.peer?.username || "Student"}</span>
          <span className="shrink-0 text-xs font-semibold text-black/60">{e.correctResponses}/{e.totalResponses} correct</span>
        </li>
      ))}
    </ol>
  );
}

function PollCard({ poll, isHost, localPeerId }) {
  const question = poll.questions?.[0];
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState(null);
  const answered = myAnswer(question, localPeerId) ?? picked;
  const live = poll.state === "started";
  const isQuiz = poll.type === "quiz";
  const correct = correctOption(question);
  const showResults = isHost || !live || answered != null;
  const showCorrect = isQuiz && (isHost || !live);

  async function vote(option) {
    setSubmitting(true); setError("");
    try {
      await hmsActions().interactivityCenter.addResponsesToPoll(poll.id, [{ questionIndex: question.index, option }]);
      setPicked(option);
    } catch { setError("Your answer wasn't sent. Try again."); } finally { setSubmitting(false); }
  }
  async function stop() {
    try { await hmsActions().interactivityCenter.stopPoll(poll.id); } catch { setError("Couldn't end it. Try again."); }
  }

  if (!question) return null;
  return (
    <li className="rounded-xl border border-black/10 p-3">
      <div className="mb-1 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide">
        <span className={isQuiz ? "text-[#a142f4]" : "text-[#1a73e8]"}>{isQuiz ? "Quiz" : "Poll"}</span>
        <span className={live ? "text-[#ea4335]" : "text-black/40"}>{live ? "● Live" : "Ended"}</span>
      </div>
      <p className="text-sm font-semibold text-black/85">{question.text}</p>
      <ul className="mt-2 space-y-1.5">
        {optionResults(question).map((o) => {
          const mine = answered === o.index;
          const right = showCorrect && correct === o.index;
          const canVote = !isHost && live && answered == null;
          return (
            <li key={o.index}>
              <button type="button" disabled={!canVote || submitting} onClick={() => vote(o.index)}
                className={`relative w-full overflow-hidden rounded-lg border px-3 py-2 text-left text-sm ${canVote ? "border-black/15 hover:border-[#1a73e8] hover:bg-[#e8f0fe]" : "cursor-default"} ${mine ? "border-[#1a73e8]" : "border-black/10"} ${right ? "border-emerald-500" : ""}`}>
                {showResults && <span className={`absolute inset-y-0 left-0 ${right ? "bg-emerald-100" : "bg-[#e8f0fe]"}`} style={{ width: `${o.percent}%` }} aria-hidden="true" />}
                <span className="relative flex items-center justify-between gap-2">
                  <span>{o.text}{mine ? " · your answer" : ""}{right ? " ✓" : ""}</span>
                  {showResults && <span className="shrink-0 text-xs font-semibold text-black/55">{o.votes} · {o.percent}%</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {!isHost && live && answered == null && <p className="mt-2 text-xs text-black/45">Tap an option to answer.</p>}
      {!isHost && answered != null && live && <p className="mt-2 text-xs text-emerald-700">Answer sent.</p>}
      {error && <p className="mt-2 text-xs text-red-600" role="alert">{error}</p>}
      {isHost && live && <button type="button" onClick={stop} className="mt-3 rounded-full border border-black/15 px-3 py-1.5 text-xs font-semibold hover:bg-black/5">End {isQuiz ? "quiz" : "poll"}</button>}
      {isQuiz && !live && <div className="mt-3"><p className="mb-1 text-xs font-semibold uppercase tracking-wide text-black/45">Leaderboard</p><Leaderboard pollId={poll.id} /></div>}
    </li>
  );
}

export function PollsPanel({ isHost }) {
  // selectPolls builds a new array on every read, which makes useSyncExternalStore
  // loop forever; the map is stable, so read that and build the list here.
  const pollsMap = useHmsStore(selectPollsMap);
  const polls = useMemo(() => Object.values(pollsMap || {}), [pollsMap]);
  const localPeer = useHmsStore(selectLocalPeer);
  const [creating, setCreating] = useState(false);

  useEffect(() => { hmsActions().interactivityCenter.getPolls().catch(() => {}); }, []); // polls started before you joined

  const visible = polls.filter((p) => p.state === "started" || p.state === "stopped")
    .sort((a, b) => (a.state === b.state ? new Date(b.startedAt || 0) - new Date(a.startedAt || 0) : a.state === "started" ? -1 : 1));

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      {isHost && !creating && (
        <div className="px-4 pt-3"><button type="button" onClick={() => setCreating(true)} className="w-full rounded-full bg-[#1a73e8] px-4 py-2 text-sm font-semibold text-white">+ New poll or quiz</button></div>
      )}
      {isHost && creating && <CreatePoll onCancel={() => setCreating(false)} onCreated={() => setCreating(false)} />}
      {visible.length === 0 && !creating && (
        <p className="px-6 pt-8 text-center text-sm text-black/45">{isHost ? "Ask the class a question. Students answer here and you see the results live." : "No polls yet. When your teacher asks a question, it shows up here."}</p>
      )}
      <ul className="space-y-3 p-4">{visible.map((p) => <PollCard key={p.id} poll={p} isHost={isHost} localPeerId={localPeer?.id} />)}</ul>
    </div>
  );
}

// ---------- device settings ----------

export function DeviceSettings({ open, onClose, isHost }) {
  const devices = useHmsStore(selectDevices) || {};
  const settings = useHmsStore(selectLocalMediaSettings) || {};
  const [error, setError] = useState("");
  const select = "mt-1.5 w-full rounded-xl border border-text/15 px-3 py-2.5 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/30";

  async function change(kind, deviceId) {
    setError("");
    try {
      if (kind === "camera") await hmsActions().setVideoSettings({ deviceId });
      else if (kind === "mic") await hmsActions().setAudioSettings({ deviceId });
      else await hmsActions().setAudioOutputDevice(deviceId);
    } catch { setError("Couldn't switch to that device. Check it's connected and allowed."); }
  }
  const list = (items, kind, current, label) => (
    <label className="block text-sm font-semibold text-text">{label}
      <select className={select} value={current || ""} onChange={(e) => change(kind, e.target.value)} disabled={!items?.length}>
        {!items?.length && <option value="">No {label.toLowerCase()} found</option>}
        {items?.map((d, i) => <option key={d.deviceId || i} value={d.deviceId}>{d.label || `${label} ${i + 1}`}</option>)}
      </select>
    </label>
  );

  return (
    <Modal open={open} onClose={onClose} title="Settings" footer={<div className="flex flex-wrap justify-end gap-2"><Button size="sm" fullWidth={false} onClick={onClose}>Done</Button></div>}>
      <div className="space-y-4">
        {isHost && list(devices.videoInput, "camera", settings.videoInputDeviceId, "Camera")}
        {isHost && list(devices.audioInput, "mic", settings.audioInputDeviceId, "Microphone")}
        {devices.audioOutput?.length
          ? list(devices.audioOutput, "speaker", settings.audioOutputDeviceId, "Speaker")
          : <p className="text-sm text-text/55">Your browser picks the speaker. Change it in your computer's sound settings.</p>}
        {error && <p className="rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}
