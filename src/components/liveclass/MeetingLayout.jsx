// Full-screen meeting layout (Meet / Zoom style) for a live class, shared by
// LiveClassRoom (100ms) and the dev demo. Presentational only: the caller
// passes the stage, the chat / people panels and the control buttons.
// Rendered into document.body so no portal layout (navbar, z-index wrappers)
// sits on top of it; dialogs go in `children` so they open above the meeting.
//   controls: [{ key, label, icon, onClick, off, danger, disabled }]
//   off = a device that is turned off (shown red, like Meet); badge = small count.
//   panels: extra side panels besides chat / people: [{ key, title, icon, content, badge }]
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ChatBubbleIcon, HangUpIcon, PeopleIcon } from "./meetingIcons";
import { AUTH_THEME_VARS } from "../../auth/components/AuthKit";

function useElapsed(startedAt) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const start = new Date(startedAt || 0).getTime();
  if (!startedAt || Number.isNaN(start)) return "";
  const s = Math.max(0, Math.floor((now - start) / 1000));
  const hh = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return hh ? `${hh}:${mm}:${ss}` : `${mm}:${ss}`;
}

function RoundButton({ control }) {
  const Icon = control.icon;
  const tone = control.danger
    ? "bg-[#ea4335] text-white hover:bg-[#d33426]"
    : control.off
      ? "bg-[#ea4335] text-white hover:bg-[#d33426]"
      : control.active
        ? "bg-[#8ab4f8] text-[#062e6f] hover:bg-[#aecbfa]"
        : "bg-[#3c4043] text-white hover:bg-[#4a4e51]";
  return (
    <button type="button" onClick={control.onClick} disabled={control.disabled} aria-label={control.label} title={control.label} aria-pressed={control.active || undefined}
      className={`relative flex h-12 items-center justify-center rounded-full transition-colors disabled:opacity-40 ${control.wide ? "gap-2 px-5" : "w-12"} ${tone}`}>
      <Icon />
      {control.wide && <span className="text-sm font-semibold">{control.text || control.label}</span>}
      {control.badge ? <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#fbbc04] px-1 text-[11px] font-bold text-black">{control.badge}</span> : null}
    </button>
  );
}

// Same width as Tailwind's md: breakpoint, where the panel sits beside the stage.
const isWideScreen = () => typeof window === "undefined" || typeof window.matchMedia !== "function" || window.matchMedia("(min-width: 768px)").matches;

export default function MeetingLayout({
  title, subtitle, startedAt, watching, youLabel, stage, chat, people, panels = [], peopleBadge, controls = [], leave, notice, banner, defaultPanel = "chat", children,
}) {
  // On phone-sized screens the side panel covers the class and its controls
  // (End class, Leave), so it starts closed there; the chat button opens it.
  const [panel, setPanel] = useState(() => (isWideScreen() ? defaultPanel : null)); // "chat" | "people" | null
  const elapsed = useElapsed(startedAt);
  const toggle = (name) => setPanel((p) => (p === name ? null : name));
  const sideControls = [
    { key: "chat", label: panel === "chat" ? "Hide chat" : "Show chat", icon: ChatBubbleIcon, onClick: () => toggle("chat"), active: panel === "chat" },
    ...(people ? [{ key: "people", label: panel === "people" ? "Hide people" : "Show people", icon: PeopleIcon, onClick: () => toggle("people"), active: panel === "people", badge: peopleBadge }] : []),
    ...panels.map((p) => ({ key: p.key, label: panel === p.key ? `Hide ${p.title.toLowerCase()}` : `Show ${p.title.toLowerCase()}`, icon: p.icon, onClick: () => toggle(p.key), active: panel === p.key, badge: p.badge })),
  ];
  const extra = panels.find((p) => p.key === panel);

  return createPortal(
    <div style={AUTH_THEME_VARS} data-modal-root className="fixed inset-0 z-[60] flex flex-col bg-[#202124] font-body text-white" role="region" aria-label="Live class">
      {banner}
      <header className="flex flex-wrap items-center justify-between gap-2 px-4 pb-2 pt-3 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex shrink-0 items-center gap-1.5 rounded-md bg-[#ea4335] px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />Live
          </span>
          <div className="min-w-0">
            <h1 className="truncate text-base font-semibold sm:text-lg">{title || "Live class"}</h1>
            {subtitle && <p className="truncate text-xs text-white/60">{subtitle}</p>}
          </div>
        </div>
        <div className="flex items-center gap-2 text-xs text-white/75">
          {elapsed && <span className="rounded-full bg-white/10 px-2.5 py-1 tabular-nums">{elapsed}</span>}
          {watching != null && <span className="flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1"><PeopleIcon className="h-3.5 w-3.5" />{watching} watching</span>}
          {youLabel && <span className="hidden rounded-full bg-white/10 px-2.5 py-1 sm:inline">{youLabel}</span>}
        </div>
      </header>

      <div className="flex min-h-0 flex-1 gap-3 px-3 sm:px-4">
        <main className="flex min-w-0 flex-1 items-center justify-center">{stage}</main>
        {panel && (
          <aside className="absolute inset-x-3 bottom-20 top-16 z-10 flex flex-col overflow-hidden rounded-2xl bg-white text-[#202124] shadow-2xl md:static md:inset-auto md:w-[340px] md:shadow-none lg:w-[360px]">
            <div className="flex items-center justify-between border-b border-black/10 px-4 py-3">
              <h2 className="text-base font-semibold">{extra ? extra.title : panel === "people" ? "People" : "In-call messages"}</h2>
              <button type="button" onClick={() => setPanel(null)} aria-label="Close panel" className="rounded-full p-1.5 text-black/60 hover:bg-black/5">✕</button>
            </div>
            {extra ? extra.content : panel === "people" ? people : chat}
          </aside>
        )}
      </div>

      <footer className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 px-4 py-3 sm:px-6">
        <div className="hidden min-w-0 truncate text-sm text-white/80 md:block">
          {new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} <span className="mx-1 text-white/40">|</span> {title}
        </div>
        <nav className="col-span-3 flex flex-wrap items-center justify-center gap-2 sm:gap-3 md:col-span-1" aria-label="Class controls">
          {controls.filter(Boolean).map((c) => <RoundButton key={c.key} control={c} />)}
          {leave && <RoundButton control={{ key: "leave", danger: true, wide: true, icon: HangUpIcon, ...leave }} />}
        </nav>
        <div className="hidden items-center justify-end gap-2 md:flex">
          {sideControls.map((c) => <RoundButton key={c.key} control={c} />)}
        </div>
        <div className="col-span-3 flex justify-center gap-2 md:hidden">
          {sideControls.map((c) => <RoundButton key={c.key} control={c} />)}
        </div>
      </footer>

      {notice && <div className="fixed bottom-24 left-1/2 z-[70] max-w-[90vw] -translate-x-1/2 rounded-lg bg-[#3c4043] px-4 py-2.5 text-center text-sm text-white shadow-lg" role="status">{notice}</div>}
      {children}
    </div>,
    document.body,
  );
}
