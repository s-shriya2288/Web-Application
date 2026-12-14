// /student/live-class and /teacher/live-class: the class lists, loaded from
// the live-class edge function. Joining goes to /<portal>/live-class/:sessionId.
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { cancelLiveClass, deleteLiveClass, listLiveClasses, requestLiveClassAccess, scheduleLiveClass, updateLiveClass } from "../../services/liveClassApi";
import { StudentLiveClassesView, TeacherLiveClassesView } from "./LiveClassLists";

function useLiveClasses(portal) {
  const [state, setState] = useState({ loading: true, error: "", data: {} });
  const load = useCallback(() => {
    listLiveClasses(portal)
      .then((data) => setState({ loading: false, error: "", data: data || {} }))
      .catch((err) => setState({ loading: false, error: err?.message || "Couldn't load live classes.", data: {} }));
  }, [portal]);
  useEffect(() => {
    load();
    const timer = window.setInterval(load, 60000); // a class going live shows up without a reload
    return () => window.clearInterval(timer);
  }, [load]);
  const reload = () => { setState((s) => ({ ...s, loading: true, error: "" })); load(); };
  return { ...state, reload };
}

export function StudentLiveClasses() {
  const navigate = useNavigate();
  const { loading, error, data, reload } = useLiveClasses("student");
  return (
    <StudentLiveClassesView upcoming={data.upcoming} mine={data.mine} myGrade={data.my_grade} loading={loading} error={error} onRetry={reload}
        onJoin={(s) => navigate(`/student/live-class/${s.id}`)} />
  );
}

export function TeacherLiveClasses() {
  const navigate = useNavigate();
  const { loading, error, data, reload } = useLiveClasses("teacher");
  return (
    <TeacherLiveClassesView upcoming={data.upcoming} past={data.past} access={loading ? "loading" : data.access ?? "approved"} loading={loading} error={error} onRetry={reload}
        onRequestAccess={async () => { await requestLiveClassAccess(); reload(); }}
        onSchedule={async (input) => { await scheduleLiveClass(input); reload(); }}
        onStart={(s) => navigate(`/teacher/live-class/${s.id}`)}
        onUpdate={async (s, changes) => { await updateLiveClass(s.id, changes); reload(); }}
        onCancel={async (s) => { await cancelLiveClass(s.id); reload(); }}
        onDelete={async (s) => { await deleteLiveClass(s.id); reload(); }} />
  );
}
