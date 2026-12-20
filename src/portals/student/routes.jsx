import { lazy } from "react";
import { Navigate, Route, useLocation, useParams } from "react-router-dom";
import { paymentsEnabled } from "./services/paymentsFlag";
import { useAuth } from "../../hooks/useAuth";
const Dashboard = lazy(() => import("./pages/Dashboard"));
const SeriesList = lazy(() => import("./pages/SeriesList"));
const SeriesDetail = lazy(() => import("./pages/SeriesDetail"));
const TestIntro = lazy(() => import("./pages/TestIntro"));
const TestRunner = lazy(() => import("./pages/TestRunner"));
const TestReport = lazy(() => import("./pages/TestReport"));
const AnswerSheet = lazy(() => import("./pages/AnswerSheet"));
const History = lazy(() => import("./pages/History"));
const MyTests = lazy(() => import("./pages/MyTests"));
const Account = lazy(() => import("./pages/Account"));
const ComingSoon = lazy(() => import("./pages/ComingSoon"));
const StudentOnboarding = lazy(() => import("./pages/StudentOnboarding"));
const Notifications = lazy(() => import("./pages/Notifications"));
// Cashfree payments (20261217090000, docs/PAYMENTS_CORE_CONTRACT.md "Cashfree")
const SeriesCheckout = lazy(() => import("./pages/SeriesCheckout"));
const PaymentReturn = lazy(() => import("./pages/PaymentReturn"));
const MyOrders = lazy(() => import("./pages/MyOrders"));
const LiveClassRoom = lazy(() => import("../../components/liveclass/LiveClassRoom"));
const LiveClasses = lazy(() => import("../../components/liveclass/LiveClassPages").then((m) => ({ default: m.StudentLiveClasses })));
import { homePathForUser } from "../../utils/roles";

// The student portal is test series only for now. Course discovery (Explore,
// course details, live / recorded classes) and the other mock-backed screens
// are unmounted: their files are kept, their routes redirect to the test
// series list or show ComingSoon. See docs/ADMIN_BACKEND_TODO.md.

// Keeps a search (?q= or ?search=) when redirecting old discovery URLs.
export function ToSeriesList() {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  const q = params.get("q") || params.get("search") || params.get("category") || "";
  return <Navigate to={`/student/test-series${q ? `?q=${encodeURIComponent(q)}` : ""}`} replace />;
}

function ToSeriesDetail() {
  const { seriesId } = useParams();
  return <Navigate to={`/student/test-series/${seriesId}`} replace />;
}

// Cashfree pages only while VITE_PAYMENTS_ENABLED=true (services/paymentsFlag.js); otherwise
// the routes behave as before payments: checkout -> the series page, Payments -> Coming soon.
function WhenPayments({ children, off }) {
  return paymentsEnabled() ? children : off;
}

// The old multi-step sign-up wizard created demo accounts and stays retired:
// real sign-up is /register. /student/onboarding is now the short profile
// wizard students see after their first Google sign-in (see
// auth/pages/AuthCallback.jsx); it only saves profile details. Signed-out
// visitors still go to /register and other roles to their own home.
function OnboardingEntry() {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Navigate to="/register" replace />;
  if (user.role !== "student") return <Navigate to={homePathForUser(user)} replace />;
  return <StudentOnboarding />;
}

export const studentOnboardingRoutes = (
  <Route path="/student/onboarding/*" element={<OnboardingEntry />} />
);

const COMING_SOON = [
  ["messages", "Messages"],
  ["certificates", "Certificates"],
  ["help-complaints", "Help & complaints"],
  ["help-complaints/:ticketId", "Help & complaints"],
  ["calendar", "Calendar"],
  ["booksession", "Booking a session"],
  ["managebooking", "Bookings"],
  ["live-course", "Live classes"],
  ["liveclassrating", "Live classes"],
  ["recordings", "Recordings"],
  ["live-recording", "Recordings"],
  ["attendance", "Attendance"],
  ["quiz", "Course quizzes"],
  ["assignmentsubmit", "Assignments"],
  ["reviews", "Reviews"],
  ["notes", "Notes"],
];

// Old routes that now point at the test-series screens.
const TO_LIST = [
  "explore", "course/:courseId", "coursedetails", "my-learning",
  "recommended", "searchresults", "educatorprofile", "landing", "wishlist", "checkout", "paymentresult",
  "courseplayer", "resourceviewer", "assessments/test-series", "assessments/test-series/:assessmentId",
  "assessments/course-quizzes", "assessments/skill-assessments", "assessments/take/:assessmentId",
];
const TO_HISTORY = ["learninghistory", "progresstracking", "assessments/my-results", "assessments/results/:attemptId",
  "assessments/results/:attemptId/review"];

// Mounted at /student/* inside StudentLayout (behind ProtectedRoute role="student").
const studentRoutes = (
  <>
    <Route index element={<Navigate to="dashboard" replace />} />
    <Route path="dashboard" element={<Dashboard />} />
    <Route path="test-series" element={<SeriesList />} />
    <Route path="test-series/:seriesId" element={<SeriesDetail />} />
    <Route path="my-tests/:seriesId" element={<SeriesDetail from="mine" />} />
    <Route path="dashboard/series/:seriesId" element={<SeriesDetail from="dashboard" />} />
    <Route path="test-series/:seriesId/checkout" element={<WhenPayments off={<ToSeriesDetail />}><SeriesCheckout /></WhenPayments>} />
    <Route path="payment/return" element={<WhenPayments off={<Navigate to="/student/test-series" replace />}><PaymentReturn /></WhenPayments>} />
    <Route path="orders" element={<WhenPayments off={<ComingSoon title="Payments" />}><MyOrders /></WhenPayments>} />
    <Route path="test/:testId" element={<TestIntro />} />
    <Route path="test/:testId/take" element={<TestRunner />} />
    <Route path="report/:attemptId" element={<TestReport />} />
    {/* step 2 of a test with written questions (20261128090000) */}
    <Route path="answer-sheet/:attemptId" element={<AnswerSheet />} />
    <Route path="history" element={<History />} />
    <Route path="my-tests" element={<MyTests />} />
    <Route path="account" element={<Account />} />
    {/* the real inbox (20261107090000): report resolutions and other notices */}
    <Route path="notifications" element={<Notifications />} />
    <Route path="profile" element={<Navigate to="/student/account" replace />} />
    {/* live class on 100ms (components/liveclass, docs/LIVE_CLASS_100MS.md) */}
    <Route path="live-class" element={<LiveClasses />} />
    <Route path="live-class/join" element={<LiveClassRoom portal="student" />} />
    <Route path="live-class/:sessionId" element={<LiveClassRoom portal="student" />} />
    <Route path="liveclassjoin" element={<Navigate to="/student/live-class" replace />} />
    <Route path="live-classes" element={<Navigate to="/student/live-class" replace />} />
    <Route path="recorded-classes" element={<Navigate to="/student/live-class" replace />} />
    {TO_LIST.map((path) => <Route key={path} path={path} element={<ToSeriesList />} />)}
    {TO_HISTORY.map((path) => <Route key={path} path={path} element={<Navigate to="/student/history" replace />} />)}
    {COMING_SOON.map(([path, title]) => <Route key={path} path={path} element={<ComingSoon title={title} />} />)}
  </>
);

export default studentRoutes;
