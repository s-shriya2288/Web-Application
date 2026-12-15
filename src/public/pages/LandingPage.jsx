// Public Landing Page — doc ref LMS Section 5.3 (Discovery — Landing/Home
// Page). Route: "/" (see src/public/routes.jsx).
//
// 2026 visual redesign: new theme (electric blue / ink / sunshine yellow on
// white, rounded "bubble" components) scoped to this page through the
// --lp-* variables in ../landingTheme.js. Behaviour is unchanged from the
// previous version — same routes, search + category navigation, board-exam
// countdown, mock data shape, and the same shared components (StatCard,
// Marquee, Accordion) — only presentation changed.
//
// Data below is mock/placeholder shaped to match discoveryApi's response
// contract (see src/services/discoveryApi.js) — wire up the real fetches
// once those endpoints exist.
import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { prefetchPublicList } from "../../portals/student/services/studentSeriesApi";
import StatCard from "../../components/ui/StatCard";
import Marquee from "../../components/ui/Marquee";
import { imageForPerson, imgFallback, heroPhoto } from "../../utils/stockImages";
import {
  PlayIcon,
} from "../../components/ui/icons";

import SiteFooter from "../components/SiteFooter";
import { LANDING_THEME_VARS } from "../landingTheme";
import { ProductShowcase, SectionTitle } from "../components/landing/ProductShowcase";
import HeroSection from "../components/landing/HeroSection";
import ScoreGap from "../components/landing/ScoreGap";
import ClassFinder from "../components/landing/ClassFinder";
import TestJourney from "../components/landing/TestJourney";
import ExamCountdownBanner from "../components/landing/ExamCountdownBanner";
import TestSeriesShowcase from "../components/landing/TestSeriesShowcase";
import FoundersSection from "../components/landing/FoundersSection";
import FaqSection from "../components/landing/FaqSection";
import { Reveal, PillButton, SectionHead } from "../components/landing/LandingUI";

// No course/educator preview video is speced for this page today. If one
// is added later: design.md bans auto-play everywhere — render a static
// thumbnail + PlayIcon (see components/ui/icons) and start playback only
// on click, never on mount/scroll/hover.

// Testimonials render initials avatars (no stock photos) so names and faces never mismatch.
const TESTIMONIALS_ROW_1 = [
  { id: "t1", quote: "The live classes completely changed how I study for exams.", name: "Ananya", role: "Grade 11 student", rating: 5 },
  { id: "t2", quote: "Found an educator who actually explains things clearly.", name: "Karan", role: "Parent", rating: 5 },
  { id: "t3", quote: "Certificates helped me land a freelance gig.", name: "Meera", role: "Learner", rating: 4 },
  { id: "t7", quote: "Doubts get cleared in the session itself, so I never fall behind.", name: "Rohan", role: "Grade 10 student", rating: 5 },
];
const TESTIMONIALS_ROW_2 = [
  { id: "t4", quote: "Booking a session takes seconds — no back and forth.", name: "Farhan", role: "Learner", rating: 5 },
  { id: "t5", quote: "My daughter looks forward to her classes now.", name: "Sunita", role: "Parent", rating: 5 },
  { id: "t6", quote: "Progress tracking keeps me honest about my goals.", name: "Devika", role: "Learner", rating: 4 },
  { id: "t8", quote: "I can see exactly how my son is doing after every class.", name: "Anil", role: "Parent", rating: 5 },
];

const FAQ_ITEMS = [
  {
    id: "f1",
    question: "How does a test series work?",
    answer:
      "A test series is a package of timed tests for a class and subject, such as chapter tests, full-length tests and mock exams. Enrol, and the tests unlock in your dashboard. Each one runs against a timer and is scored the moment you submit.",
  },
  {
    id: "f2",
    question: "Can I retake a test?",
    answer:
      "Yes. Every attempt is saved in your attempt history, so you can retake a test and compare scores over time. How many attempts a test allows can vary, so check the test details before you start.",
  },
  {
    id: "f3",
    question: "What do I get in my report after a test?",
    answer:
      "A detailed report after every attempt: your score, how many answers were correct, wrong or skipped, and a topic-wise breakdown that shows what to revise next. Pass marks vary by test.",
  },
  {
    id: "f4",
    question: "Which classes and exams are covered?",
    answer:
      "Test series are organised by class and subject, from Class 6 to Class 12, with practice for board, entrance and competitive exams too. Browse the list or search by subject or exam to see what's available.",
  },
  {
    id: "f5",
    question: "Are test series free or paid, and can I get a refund?",
    answer:
      "Some series are free and others are paid, with the price shown on each series. Where a refund applies, it is handled through Orders in your dashboard, subject to the platform's refund policy.",
  },
];

const SHELL = "mx-auto w-full max-w-[1200px] px-5 sm:px-8";

export default function LandingPage() {
  const navigate = useNavigate();

  // Warm the public test-series list so "Explore Test Series" opens instantly.
  useEffect(() => {
    const id = window.setTimeout(() => prefetchPublicList(50), 600);
    return () => window.clearTimeout(id);
  }, []);

  return (
    <div style={LANDING_THEME_VARS} className="overflow-x-clip bg-white font-body text-(--lp-ink) selection:bg-(--lp-yellow) selection:text-(--lp-ink)">
      <HeroSection />

      {/* ──────────────────── BOARD EXAM COUNTDOWN ───────────────────── */}
      <ExamCountdownBanner />

      {/* ───────────────── STATS + PLATFORM ───────────────── */}
      <section className="bg-(--lp-blue-tint) py-12 md:py-14">
        <div className={SHELL}>
          <div className="grid grid-cols-2 gap-x-4 gap-y-10 md:grid-cols-4 md:gap-x-0 md:divide-x md:divide-(--lp-blue)/15">
            {[
              { value: 50000, suffix: "+", label: "Students learning", bar: "bg-(--lp-blue)" },
              { value: 250, suffix: "+", label: "Verified mentors", bar: "bg-(--lp-yellow)" },
              { value: 92, suffix: "%", label: "Student satisfaction", bar: "bg-(--lp-ink)" },
              { value: 8, suffix: "+", label: "Years of experience", bar: "bg-(--lp-blue)" },
            ].map((s, i) => (
              <Reveal key={s.label} delay={i * 70} className="min-w-0 md:px-8 md:first:pl-0 md:last:pr-0">
                <span className={`mb-4 block h-1 w-10 rounded-full ${s.bar}`} aria-hidden="true" />
                <StatCard
                  value={s.value}
                  suffix={s.suffix}
                  label={s.label}
                  className="items-start gap-1.5"
                  valueClassName="whitespace-nowrap font-(family-name:--lp-font) text-[clamp(1.75rem,9.5vw,2.5rem)] font-bold leading-none tracking-[-0.03em] text-(--lp-ink) sm:text-6xl"
                  labelClassName="text-sm font-medium normal-case tracking-normal text-(--lp-muted)"
                />
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* ───────────────── SCORE GAP: studying alone vs with Universal Learning ───────────────── */}
      <ScoreGap />

      {/* Hidden on phones for now (the tabbed product showcase is too heavy at that width). */}
      <section id="platform" className="hidden scroll-mt-24 bg-white py-16 md:block md:py-24">
        <div className={SHELL}>
          <Reveal>
            <div className="grid items-end gap-6 lg:grid-cols-[1.2fr_0.8fr] lg:gap-16">
              <SectionTitle eyebrow="The platform" title="Everything a serious student needs, in one place." />
              <p className="max-w-md text-base leading-relaxed text-(--lp-muted) lg:pb-1.5">
                Not a pile of videos. A complete loop of learning, practice and honest feedback, so every hour you put in shows up in your score.
              </p>
            </div>
          </Reveal>
          <Reveal delay={80}>
            <ProductShowcase />
          </Reveal>
        </div>
      </section>

      {/* ───────────────── TEST SERIES JOURNEY ("How it works") ────────────── */}
      <section id="how-it-works" className="scroll-mt-24 py-14 md:py-24">
        <div className={SHELL}>
          <Reveal>
            <SectionHead
              maxW="max-w-3xl"
              eyebrow="How it works"
              title="From the right test series to a better score."
              subtitle="Find the series for your class and subject, enrol, sit the test and get a detailed report, then fix what it shows."
            />
          </Reveal>
          <Reveal delay={80}>
            <TestJourney />
          </Reveal>
          <Reveal className="mt-12 flex justify-center">
            <PillButton tone="blue" onClick={() => navigate("/test-series")}>
              Explore Test Series
            </PillButton>
          </Reveal>
        </div>
      </section>

      {/* ───────────────────── MEET THE FOUNDERS ───────────────────── */}
      <FoundersSection />

      {/* ────────────── FIND YOUR TEST SERIES ("Courses" anchor) ────────────── */}
      <section id="courses" className="scroll-mt-24 py-12 md:py-20">
        <div className={SHELL}>
          <Reveal className="flex flex-col items-start justify-between gap-4 md:flex-row md:items-end md:gap-6">
            <SectionTitle eyebrow="Find your test series" title="Pick your class, then your subject." />
            <p className="max-w-sm text-sm leading-relaxed text-(--lp-muted)">
              Test series are organised by class and subject, so you only see what is relevant to what you are studying right now.
            </p>
          </Reveal>
          <Reveal delay={80}>
            <ClassFinder />
          </Reveal>
        </div>
      </section>

      {/* ───────────────────────── TEST SERIES ───────────────────────── */}
      <TestSeriesShowcase />

      {/* Featured test series section hidden for now (component kept in
          ../components/landing/FeaturedSeries.jsx — re-add <FeaturedSeries />
          here to show it again). */}

      {/* Educators carousel hidden for now (component kept in
          ../components/landing/EducatorsCarousel.jsx — re-add <EducatorsCarousel />
          here, and the "Educators" link in layouts/PublicLayout.jsx, to show it again). */}

      {/* ──────────────────────── TESTIMONIALS ───────────────────────── */}
      <section id="testimonials" className="scroll-mt-24 bg-(--lp-blue-tint) py-16 md:py-28">
        <div className={SHELL}>
          <Reveal>
            <SectionHead eyebrow="Testimonial" title="Stories from our learning journey." />
          </Reveal>
        </div>
        <Reveal className="mt-12">
          <Marquee
            rows={[TESTIMONIALS_ROW_1, TESTIMONIALS_ROW_2]}
          />
        </Reveal>
      </section>

      {/* ─────────────────────────── FAQ ─────────────────────────────── */}
      <FaqSection items={FAQ_ITEMS} />

      <SiteFooter />
    </div>
  );
}
