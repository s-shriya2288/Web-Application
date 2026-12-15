// Dev-only demo of the live class flow inside the portals
// (dev/live-class-demo.html, `npm run dev`). Sample data, simulated students;
// talks to neither 100ms nor Supabase. Uses the real portal navbar, the real
// list views (LiveClassLists.jsx) and the real meeting layout (MeetingLayout.jsx).
//   Student: Dashboard -> Live Class (Upcoming / My live classes) -> Join -> meeting
//   Teacher: Dashboard -> Live Class (schedule / start) -> meeting
import { useEffect, useMemo, useRef, useState } from "react";
import { MemoryRouter, NavLink, Route, Routes, useLocation, useNavigate, useParams } from "react-router-dom";
import Navbar from "../common/Navbar";
import Button from "../ui/Button";
import Modal from "../ui/Modal";
import { AUTH_THEME_VARS, BrandMark } from "../../auth/components/AuthKit";
import { CheckCircleIcon, ClockIcon, CompassIcon, FileTextIcon, HomeIcon, PencilIcon, UsersIcon, VideoIcon } from "../ui/icons";
import { StudentLiveClassesView, TeacherLiveClassesView } from "./LiveClassLists";
import { LiveClassRemindersView } from "./LiveClassReminders";
import MeetingLayout from "./MeetingLayout";
import { CameraIcon, CameraOffIcon, FullscreenIcon, MicIcon, MicOffIcon, ScreenShareIcon } from "./meetingIcons";
import { ChatView, PeopleList } from "./RoomSidePanel";
import { classLabel } from "../../services/liveClassTime";

const STUDENT = { name: "Asha Rao", email: "asha@example.com" };
const TEACHER = "Ms. Priya Sharma";
const COURSES = [{ id: "c1", title: "Class 10 Mathematics", grade: 10 }, { id: "c2", title: "Class 10 Science", grade: 10 }];
const CLASSMATES = ["Aarav Mehta", "Diya Iyer", "Kabir Singh", "Meera Nair", "Rohan Das", "Isha Kapoor", "Vivaan Gupta", "Ananya Reddy"];

const at = (min) => new Date(Date.now() + min * 60000).toISOString();
const make = (id, title, course, startMin, extra = {}) => ({
  id, title, grade: course.grade, course_title: course.title, scheduled_start: at(startMin), scheduled_end: at(startMin + 60), status: "scheduled", ...extra,
});
const SAMPLE = {
  upcoming: [
    make("u1", "Quadratic equations: live problem solving", COURSES[0], -8, { status: "live", actual_start: at(-8) }),
    make("u2", "Light: reflection and refraction", COURSES[1], 25),
    make("u3", "Arithmetic progressions", COURSES[0], 60 * 26),
  ],
  mine: [
    make("m1", "Polynomials: zeroes and coefficients", COURSES[0], -60 * 48, { status: "ended", attended_at: at(-60 * 48) }),
    make("m2", "Chemical reactions and equations", COURSES[1], -60 * 24, { status: "ended", attended_at: at(-60 * 24) }),
  ],
};

function DemoBar({ portal, setPortal }) {
  const btn = (p, label) => (
    <button type="button" onClick={() => setPortal(p)} className={`rounded-full px-3 py-1 text-xs font-semibold ${portal === p ? "bg-white text-black" : "text-white/80"}`}>{label}</button>
  );
  return (
    <div className="relative z-[80] flex flex-wrap items-center justify-center gap-2 bg-amber-400 px-3 py-1.5 text-xs font-semibold text-black">
      Demo: sample data, no 100ms or Supabase.
      <span className="flex gap-1 rounded-full bg-black/80 p-1">{btn("student", "Student portal")}{btn("teacher", "Teacher portal")}</span>
    </div>
  );
}

// ---------- the meeting (simulated) ----------

// Also used by the real pages in local demo mode (LiveClassRoom.jsx), with the
// signed-in user's name.
export function DemoMeeting({ role, session, onExit, demoBar, teacherName = TEACHER, userName }) {
  const isHost = role === "teacher";
  const teacher = isHost && userName ? userName : teacherName;
  const myName = isHost ? teacher : userName || STUDENT.name;
  const teacherInitials = teacher.split(/\s+/).filter((w) => /^[A-Za-z]/.test(w) && !/^(mr|ms|mrs|dr)\.?$/i.test(w)).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "T";
  const [audioOn, setAudioOn] = useState(true);
  const [videoOn, setVideoOn] = useState(true);
  const [presenting, setPresenting] = useState(!isHost);
  const [camera, setCamera] = useState(null);
  const [messages, setMessages] = useState([]);
  const [notice, setNotice] = useState("");
  const [confirm, setConfirm] = useState(false);
  const videoRef = useRef(null);

  useEffect(() => {
    if (!notice) return undefined;
    const t = window.setTimeout(() => setNotice(""), 3500);
    return () => window.clearTimeout(t);
  }, [notice]);

  // Teacher's real camera, if the browser allows it.
  useEffect(() => {
    if (!isHost || !videoOn || !navigator.mediaDevices?.getUserMedia) return undefined;
    let stream; let cancelled = false;
    navigator.mediaDevices.getUserMedia({ video: true })
      .then((s) => { if (cancelled) s.getTracks().forEach((t) => t.stop()); else { stream = s; setCamera(s); } })
      .catch(() => {});
    return () => { cancelled = true; stream?.getTracks().forEach((t) => t.stop()); };
  }, [isHost, videoOn]);
  useEffect(() => { if (videoRef.current) videoRef.current.srcObject = videoOn ? camera : null; }, [camera, videoOn]);

  // Simulated class chat.
  useEffect(() => {
    const script = [
      [1500, "Diya Iyer", "Good morning ma'am!"],
      [4000, "Kabir Singh", "Ma'am, can you repeat the formula for the roots?"],
      ...(isHost ? [] : [[6500, teacher, "Sure Kabir: x = (−b ± √(b² − 4ac)) / 2a"]]),
      [9000, "Meera Nair", "Got it, thank you 👍"],
    ];
    const timers = script.map(([ms, who, text]) => window.setTimeout(() => setMessages((list) => [...list, {
      id: `${ms}`, senderName: who, message: text, time: new Date(), isTeacher: who === teacher,
    }]), ms));
    return () => timers.forEach(window.clearTimeout);
  }, [isHost, teacher]);

  const send = (text) => setMessages((list) => [...list, { id: `me-${Date.now()}`, senderName: myName, message: text, time: new Date(), isTeacher: isHost }]);

  const slide = (
    <div className="flex h-full w-full items-center justify-center rounded-xl bg-white p-6 text-[#202124] sm:p-12">
      <div className="max-w-2xl">
        <p className="text-xs font-semibold uppercase tracking-wide text-black/45">Chapter 4 · {session.course_title}</p>
        <p className="mt-1 text-2xl font-bold sm:text-4xl">Quadratic equations</p>
        <p className="mt-6 font-mono text-xl sm:text-3xl">ax² + bx + c = 0</p>
        <p className="mt-3 font-mono text-xl sm:text-3xl">x = (−b ± √(b² − 4ac)) / 2a</p>
        <p className="mt-6 text-sm text-black/50">Discriminant D = b² − 4ac decides the nature of the roots.</p>
      </div>
    </div>
  );
  const teacherTile = (small) => (
    <div className={`relative flex items-center justify-center overflow-hidden rounded-xl bg-[#3c4043] ${small ? "aspect-video w-44 shrink-0 sm:w-56" : "aspect-video w-full max-w-[1100px]"}`}>
      <video ref={videoRef} autoPlay muted playsInline className={`h-full w-full -scale-x-100 object-cover ${isHost && videoOn && camera ? "" : "hidden"}`} />
      {!(isHost && videoOn && camera) && (
        <span className={`flex items-center justify-center rounded-full bg-[#1a73e8] font-semibold text-white ${small ? "h-14 w-14 text-xl" : "h-28 w-28 text-4xl"}`}>{teacherInitials}</span>
      )}
      <span className="absolute bottom-2 left-2 rounded bg-black/50 px-2 py-0.5 text-xs">{teacher}{isHost ? " (You)" : ""}</span>
      {isHost && !audioOn && <span className="absolute right-2 top-2 rounded-full bg-black/60 p-1.5"><MicOffIcon className="h-4 w-4" /></span>}
    </div>
  );
  const stage = presenting ? (
    <div className="flex h-full w-full flex-col gap-3 py-1 lg:flex-row">
      <div className="min-h-0 flex-1">{slide}</div>
      <div className="flex justify-center lg:flex-col lg:justify-start">{teacherTile(true)}</div>
    </div>
  ) : teacherTile(false);

  const people = [{ id: "t", name: teacher, isTeacher: true, isLocal: isHost }, ...(isHost ? [] : [{ id: "me", name: myName, isLocal: true }]),
    ...CLASSMATES.map((n) => ({ id: n, name: n }))];

  return (
    <>
      <MeetingLayout
        banner={demoBar}
        title={session.title}
        subtitle={session.course_title}
        startedAt={session.actual_start || at(-8)}
        watching={CLASSMATES.length + (isHost ? 0 : 1)}
        youLabel={`You: ${myName} · ${isHost ? "teacher" : "student"}`}
        stage={stage}
        chat={<ChatView messages={messages} onSend={send} placeholder={isHost ? "Send a message to everyone" : "Ask a question…"} />}
        people={isHost ? <PeopleList people={people} /> : null}
        controls={isHost ? [
          { key: "mic", label: audioOn ? "Turn off microphone" : "Turn on microphone", icon: audioOn ? MicIcon : MicOffIcon, off: !audioOn, onClick: () => setAudioOn((v) => !v) },
          { key: "cam", label: videoOn ? "Turn off camera" : "Turn on camera", icon: videoOn ? CameraIcon : CameraOffIcon, off: !videoOn, onClick: () => setVideoOn((v) => !v) },
          { key: "share", label: presenting ? "Stop presenting" : "Present screen", icon: ScreenShareIcon, active: presenting, onClick: () => { setPresenting((v) => !v); setNotice(presenting ? "You stopped presenting." : "You're presenting to everyone."); } },
          { key: "full", label: "Full screen", icon: FullscreenIcon, onClick: () => setNotice("Full screen works in a normal browser tab.") },
        ] : [
          { key: "full", label: "Full screen", icon: FullscreenIcon, onClick: () => setNotice("Full screen works in a normal browser tab.") },
        ]}
        leave={isHost ? { label: "End class", text: "End class", onClick: () => setConfirm(true) } : { label: "Leave class", text: "Leave", onClick: () => setConfirm(true) }}
        notice={notice}
      >
        <Modal open={confirm} onClose={() => setConfirm(false)} title={isHost ? "End the class?" : "Leave the class?"}
        footer={isHost ? <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" size="sm" fullWidth={false} onClick={() => onExit("left")}>Just leave</Button>
          <Button size="sm" fullWidth={false} onClick={() => onExit("ended")}>End for everyone</Button>
        </div> : <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" size="sm" fullWidth={false} onClick={() => setConfirm(false)}>Stay</Button>
          <Button size="sm" fullWidth={false} onClick={() => onExit("left")}>Leave</Button>
        </div>}>
        <p className="text-sm text-text/60">{isHost ? "End for everyone removes all students from the class. Just leave keeps it running, and you can rejoin." : "You can rejoin while the class is running."}</p>
      </Modal>
      </MeetingLayout>
    </>
  );
}

// Pre-join screen, like LiveClassRoom's setup step for a scheduled class.
function PreJoin({ portal, session, name, onJoin, onBack }) {
  const isTeacher = portal === "teacher";
  return (
    <div className="mx-auto max-w-xl px-4 py-10 sm:px-6">
      <div className="rounded-3xl bg-white p-6 shadow-sm sm:p-8">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary"><VideoIcon /></span>
        <p className="mt-4 text-xs font-semibold uppercase tracking-wide text-text/45">{session.course_title}</p>
        <h1 className="mt-1 font-display text-2xl font-bold text-text">{session.title}</h1>
        <p className="mt-2 text-sm leading-6 text-text/60">
          {isTeacher
            ? "You'll go live as the teacher. Students watch and can chat. You can present your screen and end the class for everyone."
            : "You'll watch your teacher's lecture and can ask questions in the chat. Your camera and microphone stay off."}
        </p>
        <label className="mt-6 block">
          <span className="text-sm font-semibold text-text">Your name</span>
          <input defaultValue={name} className="mt-1.5 w-full rounded-xl border border-text/15 px-4 py-2.5 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/30" />
        </label>
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <Button onClick={onJoin}>{isTeacher ? "Start class" : "Join class"}</Button>
          <button type="button" onClick={onBack} className="text-sm font-semibold text-primary">Back to live classes</button>
        </div>
      </div>
    </div>
  );
}

function ClassRoute({ portal, sessions, onAttended, onEnded, demoBar }) {
  const { sessionId } = useParams();
  const navigate = useNavigate();
  const [inRoom, setInRoom] = useState(false);
  const session = sessions.find((s) => s.id === sessionId);
  if (!session) return <p className="p-10 text-center text-sm text-text/60">Class not found.</p>;
  const back = () => navigate(`/${portal}/live-class`);
  if (!inRoom) return <PreJoin portal={portal} session={session} name={portal === "teacher" ? TEACHER : STUDENT.name} onJoin={() => setInRoom(true)} onBack={back} />;
  return (
    <DemoMeeting role={portal} session={session} demoBar={demoBar}
      onExit={(how) => { if (portal === "student") onAttended(session); if (how === "ended") onEnded(session); navigate(`/${portal}/live-class`, { state: { tab: "mine" } }); }} />
  );
}

function NotInDemo() {
  return <p className="mx-auto max-w-xl px-4 py-16 text-center text-sm text-text/55">This page isn't part of the live class demo. Open <b>Live Class</b> in the menu.</p>;
}

// ---------- student portal ----------

const STUDENT_NAV = [
  { href: "/student/dashboard", label: "Dashboard", icon: HomeIcon },
  { href: "/student/test-series", label: "Test Series", icon: CompassIcon },
  { href: "/student/my-tests", label: "My Tests", icon: FileTextIcon },
  { href: "/student/history", label: "History", icon: ClockIcon },
  { href: "/student/live-class", label: "Live Class", icon: VideoIcon },
  { href: "/student/account", label: "Account", icon: UsersIcon },
];

function StudentDashboard({ upcoming }) {
  const navigate = useNavigate();
  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-text">Welcome back, Asha 👋</h1>
        <p className="mt-1 text-sm text-text/55">Here's what's happening today.</p>
      </div>
      <LiveClassRemindersView upcoming={upcoming} onJoin={(s) => navigate(`/student/live-class/${s.id}`)} onOpenAll={() => navigate("/student/live-class")} />
      <div className="grid gap-4 sm:grid-cols-3">
        {[["Tests attempted", "12"], ["Average score", "78%"], ["Live classes attended", "2"]].map(([k, v]) => (
          <div key={k} className="rounded-2xl bg-white p-5 shadow-sm"><p className="text-sm text-text/55">{k}</p><p className="mt-1 text-2xl font-bold text-text">{v}</p></div>
        ))}
      </div>
    </div>
  );
}

function StudentPortal({ demoBar }) {
  const [data, setData] = useState(SAMPLE);
  const navigate = useNavigate();
  const all = useMemo(() => [...data.upcoming, ...data.mine], [data]);
  const attended = (s) => setData((d) => (d.mine.some((m) => m.id === s.id) ? d : { ...d, mine: [{ ...s, attended_at: new Date().toISOString() }, ...d.mine] }));
  return (
    <div style={AUTH_THEME_VARS} className="relative flex min-h-screen flex-col bg-[#f3f6fd] font-body text-text">
      {demoBar}
      <div className="sticky top-0 z-30"><Navbar title="Universal Learning" navEntries={STUDENT_NAV} user={STUDENT} notificationsHref="/student/dashboard" onSignOut={() => {}} /></div>
      <main className="flex-1 pb-10">
        <Routes>
          <Route path="/student/dashboard" element={<StudentDashboard upcoming={data.upcoming} />} />
          <Route path="/student/live-class" element={<StudentLiveTabs data={data} onJoin={(s) => navigate(`/student/live-class/${s.id}`)} />} />
          <Route path="/student/live-class/:sessionId" element={<ClassRoute portal="student" sessions={all} onAttended={attended} onEnded={() => {}} demoBar={demoBar} />} />
          <Route path="*" element={<NotInDemo />} />
        </Routes>
      </main>
    </div>
  );
}

function StudentLiveTabs({ data, onJoin }) {
  const tab = useLocation().state?.tab;
  return <StudentLiveClassesView key={tab || "upcoming"} initialTab={tab || "upcoming"} upcoming={data.upcoming} mine={data.mine} onJoin={onJoin} />;
}

// ---------- teacher portal (Educator Studio chrome) ----------

const TEACHER_NAV = [
  { to: "/teacher/dashboard", label: "Dashboard", icon: HomeIcon },
  { to: "/teacher/test-series", label: "Test Series", icon: FileTextIcon },
  { to: "/teacher/test-series/new", label: "Create Test Series", icon: PencilIcon },
  { to: "/teacher/evaluate", label: "Evaluate", icon: CheckCircleIcon },
  { to: "/teacher/live-class", label: "Live Class", icon: VideoIcon },
  { to: "/teacher/profile", label: "Profile", icon: UsersIcon },
];

function TeacherDashboard({ next }) {
  const navigate = useNavigate();
  return (
    <div>
      <h1 className="font-display text-2xl font-bold text-text">Good morning, Priya</h1>
      <p className="mt-1 text-sm text-text/55">Your classes and tests at a glance.</p>
      {next && (
        <div className="mt-6 flex flex-col gap-4 rounded-3xl bg-white p-6 shadow-sm sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-text/45">Next live class</p>
            <p className="mt-1 text-lg font-semibold text-text">{next.title}</p>
            <p className="text-sm text-text/55">{next.course_title}</p>
          </div>
          <Button onClick={() => navigate("/teacher/live-class")}>Go to Live Class</Button>
        </div>
      )}
    </div>
  );
}

function TeacherPortal({ demoBar }) {
  const navigate = useNavigate();
  const [classes, setClasses] = useState(() => ({ upcoming: SAMPLE.upcoming.map((s) => ({ ...s })), past: SAMPLE.mine.map((s) => ({ ...s })) }));
  const all = [...classes.upcoming, ...classes.past];
  const linkClass = ({ isActive }) => `flex items-center gap-3 rounded-full px-4 py-2.5 text-sm font-semibold ${isActive ? "bg-(--lp-ink) text-white" : "text-(--lp-muted) hover:bg-(--lp-blue-tint) hover:text-(--lp-ink)"}`;
  const schedule = async (input) => {
    const start = new Date(input.scheduled_start);
    setClasses((c) => ({ ...c, upcoming: [...c.upcoming, { id: `new-${Date.now()}`, title: input.title, grade: input.grade, course_title: classLabel(input), scheduled_start: start.toISOString(), scheduled_end: new Date(start.getTime() + input.duration_minutes * 60000).toISOString(), status: "scheduled" }] }));
  };
  const start = (s) => {
    setClasses((c) => ({ ...c, upcoming: c.upcoming.map((u) => (u.id === s.id ? { ...u, status: "live", actual_start: u.actual_start || new Date().toISOString() } : u)) }));
    navigate(`/teacher/live-class/${s.id}`);
  };
  const ended = (s) => setClasses((c) => ({ upcoming: c.upcoming.filter((u) => u.id !== s.id), past: [{ ...s, status: "ended" }, ...c.past] }));
  return (
    <div style={AUTH_THEME_VARS} className="relative min-h-screen bg-[#f3f6fd] font-body text-text">
      {demoBar}
      <aside className="fixed bottom-0 left-0 top-8 z-40 hidden w-64 flex-col p-3 lg:flex" aria-label="Educator navigation">
        <div className="flex h-full flex-col rounded-[1.75rem] bg-white px-3 py-4 shadow-[0_18px_40px_-24px_rgba(15,17,21,0.28)] ring-1 ring-(--lp-line)">
          <div className="flex items-center gap-2.5 px-2 pb-5">
            <BrandMark className="h-10 w-10" />
            <div className="min-w-0">
              <div className="truncate text-[15px] font-bold leading-tight text-(--lp-ink)">Universal Learning</div>
              <span className="mt-1 inline-flex rounded-full bg-(--lp-yellow) px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-(--lp-ink)">Educator Studio</span>
            </div>
          </div>
          <nav className="flex flex-1 flex-col gap-1">
            {TEACHER_NAV.map(({ to, label, icon: Icon }) => <NavLink key={to} to={to} end className={linkClass}><Icon className="shrink-0" />{label}</NavLink>)}
          </nav>
        </div>
      </aside>
      <div className="lg:pl-64">
        <header className="sticky top-0 z-20 px-3 pt-3 sm:px-5 lg:px-6">
          <div className="mx-auto flex h-14 max-w-[1280px] items-center gap-3 rounded-full bg-white/80 px-4 ring-1 ring-(--lp-line) backdrop-blur-xl">
            <BrandMark className="h-8 w-8 lg:hidden" />
            <div><div className="text-[10px] font-bold uppercase tracking-[0.14em] text-(--lp-muted)">Educator Studio</div><div className="text-[15px] font-bold text-(--lp-ink)">Live Class</div></div>
            <span className="ml-auto flex h-8 w-8 items-center justify-center rounded-full bg-(--lp-ink) text-xs font-bold text-white">PS</span>
          </div>
        </header>
        <main className="px-3 pb-8 pt-5 sm:px-5 lg:px-6">
          <div className="mx-auto max-w-[1280px]">
            <Routes>
              <Route path="/teacher/dashboard" element={<TeacherDashboard next={classes.upcoming[0]} />} />
              <Route path="/teacher/live-class" element={<TeacherLiveClassesView upcoming={classes.upcoming} past={classes.past} onSchedule={schedule} onStart={start} />} />
              <Route path="/teacher/live-class/:sessionId" element={<ClassRoute portal="teacher" sessions={all} onAttended={() => {}} onEnded={ended} demoBar={demoBar} />} />
              <Route path="*" element={<NotInDemo />} />
            </Routes>
          </div>
        </main>
      </div>
    </div>
  );
}

export default function LiveClassDemo() {
  const [portal, setPortal] = useState("student");
  const demoBar = <DemoBar portal={portal} setPortal={setPortal} />;
  return (
    <MemoryRouter key={portal} initialEntries={[`/${portal}/dashboard`]}>
      {portal === "student" ? <StudentPortal demoBar={demoBar} /> : <TeacherPortal demoBar={demoBar} />}
    </MemoryRouter>
  );
}
