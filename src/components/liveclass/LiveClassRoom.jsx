// Live lecture on 100ms, used by three portals:
//   /teacher/live-class  (portal="teacher": joins with the teacher / host code)
//   /student/live-class  (portal="student": joins with the student code)
//   /admin/liveclasses/room/:sessionId  (portal="admin": joins a live class with
//   the teacher's controls, camera and mic off, to watch, moderate, run polls or end it)
// The teacher streams camera, mic and screen. Students only watch and chat:
// they never turn on a camera or mic. The room is a full-screen meeting layout
// (MeetingLayout.jsx). Recording isn't saved anywhere yet (out of scope for now).
// Stages: setup -> in room -> left / ended.
// With a class id (/<portal>/live-class/:sessionId) it joins through the
// live-class edge function (services/liveClassApi.js): enrolment check, join
// token, attendance, class end. Without one (/<portal>/live-class/join) it uses
// a 100ms room code for local testing (.env, ?code=..., or typed in).
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import {
  HMSNotificationTypes,
  selectIsConnectedToRoom,
  selectIsLocalAudioEnabled,
  selectIsLocalScreenShared,
  selectIsLocalVideoEnabled,
  selectLocalPeer,
  selectPeers,
  selectPeersScreenSharing,
  selectPermissions,
  selectPollsMap,
  selectRoomState,
} from "@100mslive/hms-video-store";
import Button from "../ui/Button";
import Modal from "../ui/Modal";
import { VideoIcon } from "../ui/icons";
import { useAuth } from "../../hooks/useAuth";
import { friendlyHmsError, hmsActions, hmsNotifications, joinWithRoomCode, joinWithToken, leaveRoom, useHmsStore } from "../../services/hms/hmsClient";
import { endLiveClass, joinLiveClass, leaveLiveClass } from "../../services/liveClassApi";

// Local demo mode only (see services/liveClassApi.js): the simulated meeting.
const DemoMeeting = import.meta.env.DEV ? lazy(() => import("./LiveClassDemo").then((m) => ({ default: m.DemoMeeting }))) : null;
import { defaultRoomCode, displayNameFor, parseRoomCode } from "../../services/hms/roomCode";
import { PeerTile, ScreenShareTile } from "./PeerTile";
import { HmsChat, PeopleList } from "./RoomSidePanel";
import { classLabel } from "../../services/liveClassTime";
import MeetingLayout from "./MeetingLayout";
import { CameraIcon, CameraOffIcon, CoffeeIcon, FullscreenIcon, HandIcon, MicIcon, MicOffIcon, PollIcon, ScreenShareIcon, SettingsIcon, SmileIcon } from "./meetingIcons";
import { DeviceSettings, PollsPanel, ReactionPicker, ReactionsOverlay } from "./ClassExtras";
import { NotEligibleModal } from "./LiveClassLists";
import { isBeRightBack, withBeRightBack } from "../../services/hms/classExtras";

const HOST_ROLES = ["host", "teacher", "broadcaster", "educator", "co-host"];
const isHostRole = (roleName) => HOST_ROLES.includes(String(roleName || "").toLowerCase());
// Where "Back to live classes" goes.
const listPathFor = (portal) => (portal === "admin" ? "/admin/liveclasses" : `/${portal}/live-class`);

function Setup({ portal, sessionId, initialCode, user, onJoined, ownClass = false }) {
  const [name, setName] = useState(() => displayNameFor(user));
  const [code, setCode] = useState(initialCode);
  const [error, setError] = useState("");
  const [notEligible, setNotEligible] = useState(""); // message for the pop-up
  const [joining, setJoining] = useState(false);
  // An admin opening a class they teach themselves sees the teacher's wording.
  const isTeacher = portal === "teacher" || (portal === "admin" && ownClass);
  const isAdmin = portal === "admin" && !ownClass;

  async function join(event) {
    event.preventDefault();
    const roomCode = parseRoomCode(code);
    const userName = name.trim().slice(0, 60);
    if (!userName) { setError("Enter the name others will see."); return; }
    if (!sessionId && !roomCode) { setError("Enter a room code like abc-defg-hij, or paste the 100ms meeting link."); return; }
    setError("");
    setJoining(true);
    try {
      if (sessionId) {
        const { token, role, session, demo } = await joinLiveClass(sessionId, portal);
        if (demo) {
          // Local demo mode: with 100ms room codes in .env this is a real 100ms
          // meeting (one shared test room), otherwise the simulated one.
          const realCode = defaultRoomCode(role === "admin" ? "teacher" : role);
          if (realCode) {
            await joinWithRoomCode({ roomCode: realCode, userName, userId: user?.id, viewer: role === "student", cameraOff: role === "admin" });
            onJoined({ session });
          } else {
            onJoined({ session, demo: true, role: role === "admin" ? "teacher" : role, userName });
          }
          return;
        }
        // An admin gets the teacher's controls but joins with camera and mic off.
        await joinWithToken({ authToken: token, userName, viewer: role === "student", cameraOff: role === "admin" });
        onJoined({ session });
      } else {
        await joinWithRoomCode({ roomCode, userName, userId: user?.id, viewer: portal !== "teacher" });
        onJoined({});
      }
    } catch (err) {
      if (err?.code === "not_eligible") setNotEligible(err.message);
      else setError(friendlyHmsError(err));
    } finally {
      setJoining(false);
    }
  }

  return (
    <div className="mx-auto max-w-xl px-4 py-10 sm:px-6">
      <div className="rounded-2xl bg-white p-6 ring-1 ring-(--lp-line) shadow-[0_1px_2px_rgb(15_17_21/0.04)] sm:p-8">
        <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-(--lp-blue-soft) text-(--lp-blue-deep)"><VideoIcon /></span>
        <h1 className="mt-4 font-display text-2xl font-semibold tracking-tight text-(--lp-ink)">{isTeacher ? "Start your live class" : isAdmin ? "Join as admin" : "Join live class"}</h1>
        <p className="mt-2 text-sm leading-6 text-text/60">
          {isAdmin
            ? "You'll join with the teacher's controls: see everyone, lower hands, run polls and end the class. Your camera and microphone start off; turn them on only if you want to speak."
            : isTeacher
            ? "You'll go live as the teacher. Students watch and can chat. You can share your screen, record the class and end it for everyone."
            : "You'll watch your teacher's lecture and can ask questions in the chat. Your camera and microphone stay off."}
        </p>
        <form onSubmit={join} className="mt-6 space-y-4" noValidate>
          <label className="block">
            <span className="text-sm font-semibold text-text">Your name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="name"
              className="mt-1.5 w-full rounded-xl border border-text/15 px-4 py-2.5 text-sm outline-none focus:border-(--lp-blue-deep) focus:ring-2 focus:ring-(--lp-blue-deep)/25" />
          </label>
          {!sessionId && <label className="block">
            <span className="text-sm font-semibold text-text">Room code</span>
            <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="abc-defg-hij" spellCheck={false} autoCapitalize="none"
              className="mt-1.5 w-full rounded-xl border border-text/15 px-4 py-2.5 font-mono text-sm outline-none focus:border-(--lp-blue-deep) focus:ring-2 focus:ring-(--lp-blue-deep)/25" />
            <span className="mt-1 block text-xs text-text/50">
              {isTeacher ? "Use the room's teacher (host) code from the 100ms dashboard." : "Your teacher shares this code."}
            </span>
          </label>}
          {error && <p className="rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger" role="alert">{error}</p>}
          <Button type="submit" disabled={joining}>{joining ? "Joining…" : isTeacher ? "Start class" : isAdmin ? "Join as admin" : "Join class"}</Button>
          {isTeacher && <p className="text-center text-xs text-text/45">Your browser will ask to use your camera and microphone.</p>}
          <p className="text-center text-xs"><Link to={listPathFor(portal)} className="font-semibold text-(--lp-blue-deep) hover:text-(--lp-ink)">Back to live classes</Link></p>
        </form>
      </div>
      <NotEligibleModal open={Boolean(notEligible)} message={notEligible} onClose={() => setNotEligible("")}
        action={<Button as={Link} to={listPathFor(portal)} size="sm" fullWidth={false}>Back to live classes</Button>} />
    </div>
  );
}

function Room({ portal, sessionId, session, onLeft }) {
  const peers = useHmsStore(selectPeers);
  const localPeer = useHmsStore(selectLocalPeer);
  const audioOn = useHmsStore(selectIsLocalAudioEnabled);
  const videoOn = useHmsStore(selectIsLocalVideoEnabled);
  const sharing = useHmsStore(selectIsLocalScreenShared);
  const screenSharers = useHmsStore(selectPeersScreenSharing);
  const permissions = useHmsStore(selectPermissions);
  const roomState = useHmsStore(selectRoomState);
  const [notice, setNotice] = useState("");
  const [confirm, setConfirm] = useState(null); // "leave" | "end"
  const [joinedAt] = useState(() => new Date().toISOString());
  const [reacting, setReacting] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const pollsMap = useHmsStore(selectPollsMap); // not selectPolls: it returns a new array every read (render loop)
  const livePolls = useMemo(() => Object.values(pollsMap || {}).filter((p) => p.state === "started").length, [pollsMap]);
  const handUp = Boolean(localPeer?.isHandRaised);
  const away = isBeRightBack(localPeer);

  const roleName = String(localPeer?.roleName || "").toLowerCase();
  const isHost = Boolean(permissions?.endRoom) || isHostRole(roleName) || (portal === "teacher" && !roleName);
  const presenter = screenSharers[0];
  // Only the teacher(s) are on stage; students are viewers and appear in the people list.
  const teachers = peers.filter((p) => isHostRole(p.roleName) || (p.isLocal && isHost));
  const students = peers.length - teachers.length;
  const raisedHands = peers.filter((p) => p.isHandRaised && !isHostRole(p.roleName) && !p.isLocal);

  // Tell the teacher when a student raises a hand.
  const [seenHands, setSeenHands] = useState(() => new Set());
  const raisedKey = raisedHands.map((p) => p.id).join(",");
  useEffect(() => {
    if (!isHost) return;
    const fresh = raisedHands.filter((p) => !seenHands.has(p.id));
    if (fresh.length) setNotice(`✋ ${fresh.map((p) => p.name).join(", ")} raised ${fresh.length > 1 ? "their hands" : "a hand"}.`);
    setSeenHands(new Set(raisedHands.map((p) => p.id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raisedKey, isHost]);

  useEffect(() => {
    if (!notice) return undefined;
    const t = window.setTimeout(() => setNotice(""), 4000);
    return () => window.clearTimeout(t);
  }, [notice]);

  async function run(action, failMessage) {
    try { await action(); } catch (err) { setNotice(err?.message ? `${failMessage} (${err.message})` : failMessage); }
  }

  async function leave() {
    setConfirm(null);
    await leaveRoom();
    if (sessionId) leaveLiveClass(sessionId).catch(() => {});
    onLeft({ reason: "left" });
  }

  async function endForAll() {
    setConfirm(null);
    try {
      await hmsActions().endRoom(false, "The teacher ended the class.");
      if (sessionId) await endLiveClass(sessionId).catch(() => {});
      onLeft({ reason: "ended-by-me" });
    } catch {
      setNotice("Couldn't end the class. Your role may not allow it.");
    }
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else document.documentElement.requestFullscreen?.();
  }

  const stage = presenter ? (
    <div className="flex h-full w-full flex-col gap-3 py-1">
      <div className="min-h-0 flex-1"><ScreenShareTile peer={presenter} /></div>
      <div className="flex gap-3 overflow-x-auto">{teachers.map((p) => <PeerTile key={p.id} peer={p} className="w-48 shrink-0" />)}</div>
    </div>
  ) : teachers.length > 0 ? (
    <div className={`grid max-h-full w-full max-w-[1200px] gap-3 ${teachers.length > 1 ? "sm:grid-cols-2" : ""}`}>
      {teachers.map((p) => <PeerTile key={p.id} peer={p} />)}
    </div>
  ) : (
    <div className="flex aspect-video w-full max-w-[1100px] items-center justify-center rounded-2xl bg-[#3c4043] p-6 text-center">
      <p className="text-sm text-white/75">Waiting for your teacher to start the class…</p>
    </div>
  );

  const people = peers.map((p) => ({
    id: p.id, name: p.name, isLocal: p.isLocal, isTeacher: isHostRole(p.roleName) || (p.isLocal && isHost),
    handRaised: Boolean(p.isHandRaised), away: isBeRightBack(p),
  }));
  const reactControl = { key: "react", label: "Send a reaction", icon: SmileIcon, active: reacting, onClick: () => setReacting((v) => !v) };
  const settingsControl = { key: "settings", label: "Settings", icon: SettingsIcon, onClick: () => setSettingsOpen(true) };

  return (
    <>
      <MeetingLayout
        title={session?.title || "Live class"}
        subtitle={session?.grade ? classLabel(session) : session?.course_title}
        startedAt={session?.actual_start || joinedAt}
        watching={students}
        youLabel={`You: ${localPeer?.name || "—"} · ${portal === "admin" ? "admin" : isHost ? "teacher" : "student"}`}
        banner={roomState === "Reconnecting" ? <p className="bg-amber-500 px-4 py-1.5 text-center text-sm font-medium text-black" role="status">Connection lost. Reconnecting…</p> : null}
        stage={stage}
        chat={<HmsChat hostRoles={HOST_ROLES} />}
        people={isHost ? <PeopleList people={people} onLowerHand={(p) => run(() => hmsActions().lowerRemotePeerHand(p.id), "Couldn't lower that hand.")} /> : null}
        peopleBadge={isHost ? raisedHands.length : 0}
        panels={[{ key: "polls", title: "Polls and quizzes", icon: PollIcon, badge: isHost ? 0 : livePolls, content: <PollsPanel isHost={isHost && permissions?.pollWrite !== false} /> }]}
        controls={isHost ? [
          { key: "mic", label: audioOn ? "Turn off microphone" : "Turn on microphone", icon: audioOn ? MicIcon : MicOffIcon, off: !audioOn, onClick: () => run(() => hmsActions().setLocalAudioEnabled(!audioOn), "Couldn't change your microphone.") },
          { key: "cam", label: videoOn ? "Turn off camera" : "Turn on camera", icon: videoOn ? CameraIcon : CameraOffIcon, off: !videoOn, onClick: () => run(() => hmsActions().setLocalVideoEnabled(!videoOn), "Couldn't change your camera.") },
          { key: "share", label: sharing ? "Stop presenting" : "Present screen", icon: ScreenShareIcon, active: sharing, disabled: Boolean(presenter) && !sharing, onClick: () => run(() => hmsActions().setScreenShareEnabled(!sharing), "Couldn't share your screen. Your role may not allow it.") },
          reactControl,
          { key: "brb", label: away ? "I'm back" : "Be right back", icon: CoffeeIcon, active: away,
            onClick: () => run(async () => { await hmsActions().changeMetadata(withBeRightBack(localPeer, !away)); setNotice(away ? "Welcome back. Students see you again." : "Students see that you'll be right back."); }, "Couldn't change your status.") },
          settingsControl,
          { key: "full", label: "Full screen", icon: FullscreenIcon, onClick: toggleFullscreen },
        ] : [
          { key: "hand", label: handUp ? "Lower hand" : "Raise hand", icon: HandIcon, active: handUp,
            onClick: () => run(async () => { if (handUp) await hmsActions().lowerLocalPeerHand(); else { await hmsActions().raiseLocalPeerHand(); setNotice("Your hand is raised. The teacher can see it."); } }, "Couldn't raise your hand.") },
          reactControl,
          settingsControl,
          { key: "full", label: "Full screen", icon: FullscreenIcon, onClick: toggleFullscreen },
        ]}
        leave={isHost
          ? { label: "End class", text: "End class", onClick: () => setConfirm("end") }
          : { label: "Leave class", text: "Leave", onClick: () => setConfirm("leave") }}
        notice={notice}
      >
        <ReactionsOverlay />
        {reacting && <ReactionPicker onClose={() => setReacting(false)} onError={setNotice} />}
        <DeviceSettings open={settingsOpen} onClose={() => setSettingsOpen(false)} isHost={isHost} />
        <Modal
        open={Boolean(confirm)}
        onClose={() => setConfirm(null)}
        title={confirm === "end" ? "End the class?" : "Leave the class?"}
        footer={confirm === "end" ? <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" size="sm" fullWidth={false} onClick={leave}>Just leave</Button>
          <Button size="sm" fullWidth={false} onClick={endForAll}>End for everyone</Button>
        </div> : <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" size="sm" fullWidth={false} onClick={() => setConfirm(null)}>Stay</Button>
          <Button size="sm" fullWidth={false} onClick={leave}>Leave</Button>
        </div>}
      >
        <p className="text-sm text-text/60">
          {confirm === "end"
            ? "End for everyone removes all students from the class. Just leave keeps it running, and you can rejoin."
            : "You can rejoin while the class is running."}
        </p>
      </Modal>
      </MeetingLayout>
    </>
  );
}

function Ended({ portal, outcome, onRejoin }) {
  const messages = {
    left: ["You left the class", "You can rejoin while the class is still running."],
    "ended-by-me": ["You ended the class", "Everyone has been removed from the room."],
    ROOM_ENDED: ["The class has ended", "Your teacher ended this class."],
    REMOVED_FROM_ROOM: ["You were removed from the class", "The teacher removed you from this class."],
    error: ["You were disconnected", "The connection to the class was lost."],
  };
  const [title, body] = messages[outcome?.reason] || messages.left;
  return (
    <div className="mx-auto max-w-xl px-4 py-16 text-center sm:px-6">
      <div className="rounded-2xl bg-white p-8 ring-1 ring-(--lp-line) shadow-[0_1px_2px_rgb(15_17_21/0.04)]">
        <h1 className="font-display text-2xl font-semibold tracking-tight text-(--lp-ink)">{title}</h1>
        <p className="mt-2 text-sm text-text/60">{outcome?.message || body}</p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          {/* Same size, side by side. */}
          <Button as={Link} to={listPathFor(portal)} size="sm" fullWidth={false}>Back to live classes</Button>
          {!["ended-by-me", "ROOM_ENDED", "REMOVED_FROM_ROOM"].includes(outcome?.reason) && <Button variant="secondary" size="sm" fullWidth={false} onClick={onRejoin}>Rejoin</Button>}
        </div>
      </div>
    </div>
  );
}

export default function LiveClassRoom({ portal = "student" }) {
  const { user } = useAuth();
  const { sessionId } = useParams();
  const [searchParams] = useSearchParams();
  const [joined, setJoined] = useState({});
  const connected = useHmsStore(selectIsConnectedToRoom);
  const [outcome, setOutcome] = useState(null);
  const initialCode = parseRoomCode(searchParams.get("code")) || defaultRoomCode(portal);
  // Set by the admin Live Classes page when the admin teaches this class.
  const ownClass = Boolean(useLocation().state?.ownClass);

  // Room ended / removed / fatal errors, sent by 100ms.
  useEffect(() => {
    const off = hmsNotifications().onNotification((n) => {
      if (n.type === HMSNotificationTypes.ROOM_ENDED || n.type === HMSNotificationTypes.REMOVED_FROM_ROOM) {
        setOutcome({ reason: n.type, message: n.data?.reason });
      } else if (n.type === HMSNotificationTypes.ERROR && n.data?.isTerminal) {
        setOutcome({ reason: "error", message: friendlyHmsError(n.data) });
      }
    });
    return off;
  }, []);

  // Leave the room when the page closes or the user navigates away.
  useEffect(() => {
    const onUnload = () => { leaveRoom(); };
    window.addEventListener("beforeunload", onUnload);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      leaveRoom();
    };
  }, []);

  if (DemoMeeting && joined.demo && !outcome) {
    return (
      <Suspense fallback={<p className="py-16 text-center text-sm text-text/50">Opening the class…</p>}>
        <DemoMeeting role={joined.role} session={joined.session} userName={joined.userName} teacherName={joined.session?.educator_name || undefined}
          demoBar={<div className="bg-amber-400 px-3 py-1.5 text-center text-xs font-semibold text-black">Simulated class: no real audio or video. Add your 100ms room codes to .env for a real class (see docs/LIVE_CLASS_100MS.md).</div>}
          onExit={(how) => {
            if (how === "ended") endLiveClass(sessionId).catch(() => {}); else leaveLiveClass(sessionId).catch(() => {});
            setJoined({});
            setOutcome({ reason: how === "ended" ? "ended-by-me" : "left" });
          }} />
      </Suspense>
    );
  }
  if (connected) return <Room portal={portal} sessionId={sessionId} session={joined.session} onLeft={setOutcome} />;
  if (outcome) return <Ended portal={portal} outcome={outcome} onRejoin={() => setOutcome(null)} />;
  return <Setup portal={portal} sessionId={sessionId} initialCode={initialCode} user={user} ownClass={ownClass} onJoined={(info) => { setJoined(info); setOutcome(null); }} />;
}
