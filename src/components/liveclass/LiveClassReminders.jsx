// Student dashboard reminder: "<topic> live class is at <time>", with Join
// when it's live. LiveClassRemindersView is presentational (also used by the
// dev demo); LiveClassReminders loads from the live-class edge function.
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { VideoIcon } from "../ui/icons";
import { classLabel, pickReminders, whenLabel } from "../../services/liveClassTime";

function timeLabel(value) {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

export function LiveClassRemindersView({ upcoming, onJoin, onOpenAll, now = new Date() }) {
  const items = pickReminders(upcoming, now);
  if (items.length === 0) return null;
  return (
    <section aria-label="Live class reminders" className="rounded-3xl bg-white p-4 shadow-[0_18px_40px_-28px_rgba(15,17,21,0.35)] ring-1 ring-(--lp-line) sm:p-5">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-(--lp-ink)">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-(--lp-blue-soft) text-(--lp-blue-deep)"><VideoIcon className="h-4 w-4" /></span>
          Live classes
        </h2>
        <button type="button" onClick={onOpenAll} className="text-sm font-semibold text-(--lp-blue-deep) hover:text-(--lp-ink)">See all</button>
      </div>
      <ul className="space-y-2">
        {items.map((s) => {
          const live = s.status === "live";
          return (
            <li key={s.id} className={`flex flex-col gap-3 rounded-2xl px-4 py-3 sm:flex-row sm:items-center sm:justify-between ${live ? "bg-(--lp-ink) text-white" : "bg-(--lp-blue-tint,#eef3ff)"}`}>
              <div className="min-w-0">
                <p className={`text-xs font-semibold uppercase tracking-wide ${live ? "text-white/60" : "text-(--lp-muted)"}`}>{s.grade ? classLabel(s) : s.course_title || "Live class"}</p>
                <p className="truncate font-semibold">
                  {live ? <>Live now: {s.title}</> : <>{s.title} live class at {timeLabel(s.scheduled_start)}</>}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {live ? (
                  <>
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#ea4335] px-2.5 py-1 text-[11px] font-bold uppercase"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />Live</span>
                    <button type="button" onClick={() => onJoin(s)} className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-(--lp-ink)">Join now</button>
                  </>
                ) : (
                  <span className="rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-(--lp-blue-deep)">{whenLabel(s, now)}</span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export default function LiveClassReminders() {
  const navigate = useNavigate();
  const [upcoming, setUpcoming] = useState([]);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let alive = true;
    const load = () => import("../../services/liveClassApi")
      .then(({ listLiveClasses }) => listLiveClasses("student"))
      .then((data) => { if (alive) { setUpcoming(data?.upcoming || []); setNow(new Date()); } })
      .catch(() => { /* reminders are optional: the dashboard works without them */ });
    load();
    const timer = window.setInterval(load, 60000); // a class going live shows up without a reload
    return () => { alive = false; window.clearInterval(timer); };
  }, []);
  return (
    <LiveClassRemindersView upcoming={upcoming} now={now}
      onJoin={(s) => navigate(`/student/live-class/${s.id}`)} onOpenAll={() => navigate("/student/live-class")} />
  );
}
