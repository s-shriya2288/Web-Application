// Landing "Meet the founders" section: a grid of founder cards (photo, name, role,
// optional at-a-glance facts, short bio), two per row on tablet and desktop,
// one on phones. Same electric blue / ink / yellow system as the rest of the page.
//
// All names, titles, bios, quotes and numbers below are PLACEHOLDER copy
// (dummy founders). Portraits are generic placeholder headshots from
// Unsplash; if one fails to load it is hidden and the initials monogram
// underneath shows instead. Swap FOUNDERS / HIGHLIGHTS for the
// real team and real photos before launch. Purely presentational: no routes,
// auth or data.
import { Fragment } from "react";
import { LinkedInIcon } from "../../../components/ui/icons";
import { Reveal, SectionHead, Squiggle } from "./LandingUI";

const SHELL = "mx-auto w-full max-w-[1200px] px-5 sm:px-8";

// Placeholder portraits (Unsplash, face-cropped). Distinct from the photos the
// educators section uses, so no face repeats on the page.
const portrait = (id) => `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&crop=faces&w=480&h=560&q=70`;

const FOUNDERS = [
  {
    id: "f1",
    name: "Dr Saleem Hadi",
    role: "Founder – Academic & Business Strategy",
    subtitle: "Academician & franchise entrepreneur, Melbourne",
    focus: "Education & Business Leadership",
    photo: "/founders/saleem-hadi.jpg",
    // Real details from his founder form (LinkedIn URL not supplied yet). `marks` are phrases of the bio shown in bold.
    bio: "Dr Saleem Hadi is a Melbourne-based academician and franchise entrepreneur with corporate leadership engagement at Southern Cross Mining Solutions, Australia. His academic interests encompass entrepreneurship, supply chain management, environmental management and sustainable business practices.",
    marks: ["Melbourne-based academician and franchise entrepreneur", "Southern Cross Mining Solutions, Australia"],
    quote: "Education has lasting value when scholarly inquiry, ethical leadership and real-world experience work together.",
    facts: [
      { value: "Melbourne", label: "Based in Australia", tone: "ink" },
      { value: "Academician", label: "& franchise entrepreneur" },
      { value: "Corporate", label: "Southern Cross Mining" },
    ],
    expertiseLabel: "Academic interests",
    expertise: ["Entrepreneurship", "Supply chain management", "Environmental management", "Sustainable business practices"],
  },
  {
    id: "f3",
    name: "Anuragi Raman",
    role: "Mentor",
    subtitle: "Co-founder & CEO, CollegeDoors",
    focus: "Education",
    photo: "/founders/anuragi-raman.jpg",
    // Real details from his founder form. `marks` are phrases of the bio shown in bold.
    bio: "Anuragi is actively mentoring the team at Universal Learning. Anuragi is co-founder & CEO of CollegeDoors. He brings decades of experience in Ed Tech and Education system management. He is an alum of IIT Kharagpur and IIM Ahmedabad and total 30 years’ experience comprising of leadership stints corporates and entrepreneurship.",
    marks: ["actively mentoring the team at Universal Learning", "co-founder & CEO of CollegeDoors", "decades of experience in Ed Tech and Education system management", "IIT Kharagpur and IIM Ahmedabad", "30 years’ experience"],
    quote: "Education is behind progress of any society. To educate more, it is mandatory to enable educators to build success stories.",
    facts: [
      { value: "30 years", label: "Total experience", tone: "ink" },
      { value: "IIT Kharagpur", label: "Studied at", tone: "blue" },
      { value: "IIM Ahmedabad", label: "Studied at", tone: "blue" },
    ],
    expertiseLabel: "Experience in",
    expertise: ["Ed Tech", "Education system management", "Corporate leadership", "Entrepreneurship"],
  },
  {
    id: "f2",
    name: "Deepak Gupta",
    role: "Co-Founder – Universal Learning Platform",
    subtitle: "Mathematics educator & academic coordinator",
    focus: "Educational Platform Development",
    photo: "/founders/deepak-gupta.jpg",
    // Real details from his founder form. `marks` are phrases of the bio shown in bold.
    bio: "Deepak Gupta is a seasoned Mathematics educator and academic coordinator with 20 years of teaching experience across Class 11, Class 12, and competitive curricula. As Co-Lead at Universal Learning Platform (ULP), he specializes in structured test-series design, conceptual problem-solving, and academic mentoring.",
    marks: ["Mathematics educator and academic coordinator", "20 years of teaching experience", "Class 11, Class 12, and competitive curricula", "Co-Lead at Universal Learning Platform (ULP)"],
    quote: "Empowering every learner through accessible education, innovation, and limitless opportunities.",
    facts: [
      { value: "20 years", label: "Teaching experience", tone: "ink" },
      { value: "Class 11 & 12", label: "Plus competitive curricula" },
      { value: "Mathematics", label: "Core subject" },
    ],
    expertise: ["Structured test-series design", "Conceptual problem-solving", "Academic mentoring"],
  },
  {
    id: "f4",
    name: "Mohd Ahmad",
    role: "Co-Founder – Development & Research",
    subtitle: "M.Tech Gold Medalist & Physics educator",
    focus: "Curriculum, Research & Pedagogy",
    photo: "/founders/mohd-ahmad.jpg",
    // Real details from his founder form (no LinkedIn URL supplied). `marks` are phrases of the bio shown in bold.
    bio: "Mohd Ahmad leads Development and Research at Universal Learning. An M.Tech Gold Medalist with 15 years of senior secondary Physics teaching experience, he drives curriculum and academic strategy.",
    marks: ["Development and Research at Universal Learning", "M.Tech Gold Medalist", "15 years of senior secondary Physics teaching experience"],
    quote: "Great learning platforms empower teachers to turn curiosity into lasting student achievement.",
    facts: [
      { value: "15 years", label: "Teaching experience", tone: "ink" },
      { value: "Physics", label: "Senior secondary" },
      { value: "M.Tech", label: "Gold Medalist" },
    ],
    expertiseLabel: "Focus areas",
    expertise: ["Curriculum", "Research", "Pedagogy"],
  },
];

const HIGHLIGHTS = [
  { value: "65+", label: "years of combined experience" },
  { value: "3", label: "founders, 1 shared mission" },
];

const initialsOf = (name = "") =>
  name.replace(/^Dr\.?\s+/i, "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

// Bold the given phrases inside a bio (plain string split, no HTML).
function Highlighted({ text, marks = [] }) {
  if (!marks.length) return text;
  const escaped = marks.map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const parts = text.split(new RegExp(`(${escaped.join("|")})`, "g"));
  return parts.map((part, i) => (marks.includes(part)
    ? <strong key={i} className="font-medium text-(--lp-ink)">{part}</strong>
    : <Fragment key={i}>{part}</Fragment>));
}

function FounderCard({ founder }) {
  const { name, role, photo, linkedin, facts, bio, marks } = founder;
  const subtitle = founder.subtitle || founder.focus;
  return (
    <article className="flex h-full flex-col overflow-hidden rounded-2xl bg-white shadow-[0_1px_2px_rgb(15_17_21/0.04),0_14px_32px_-20px_rgb(15_17_21/0.3)] ring-1 ring-(--lp-line)">
      <span className="block h-1 w-full bg-(--lp-blue)" aria-hidden="true" />
      <div className="flex flex-1 flex-col p-5 sm:p-6">
        <header className="flex items-start gap-4">
          <span className="relative block h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-(--lp-grey)">
            <span className="absolute inset-0 grid place-items-center bg-(--lp-ink) font-(family-name:--lp-font) text-xl font-bold text-(--lp-yellow)" aria-hidden="true">
              {initialsOf(name)}
            </span>
            <img
              src={photo}
              alt={`${name}, ${role}`}
              loading="lazy"
              draggable="false"
              onError={(e) => { e.currentTarget.style.display = "none"; }}
              className="absolute inset-0 h-full w-full object-cover object-[50%_18%]"
            />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="font-(family-name:--lp-font) text-lg font-bold leading-snug tracking-tight text-(--lp-ink)">{name}</h3>
            <p className="mt-0.5 text-sm font-semibold leading-snug text-(--lp-blue-deep)">{role}</p>
            {subtitle && <p className="mt-0.5 text-[13px] leading-snug text-(--lp-muted)">{subtitle}</p>}
          </div>
          {linkedin && (
            <a href={linkedin} target="_blank" rel="noopener noreferrer" aria-label={`${name} on LinkedIn`}
              className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-(--lp-muted) transition-colors duration-200 hover:bg-(--lp-ink) hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--lp-blue-deep)">
              <LinkedInIcon width={16} height={16} />
            </a>
          )}
        </header>

        {facts && (
          <dl className="mt-5 grid grid-cols-3 divide-x divide-(--lp-line) border-y border-(--lp-line)" aria-label={`${name} at a glance`}>
            {facts.map((f, i) => (
              <div key={f.label + f.value} className="px-3 py-3 first:pl-0">
                <dd className={`text-sm font-bold leading-tight ${i === 0 ? "text-(--lp-blue-deep)" : "text-(--lp-ink)"}`}>{f.value}</dd>
                <dt className="mt-0.5 text-[11px] leading-snug text-(--lp-muted)">{f.label}</dt>
              </div>
            ))}
          </dl>
        )}

        <p className="mt-5 text-sm leading-6 text-(--lp-muted)"><Highlighted text={bio} marks={marks} /></p>
      </div>
    </article>
  );
}

function FounderShowcase() {
  return (
    <ul className="mt-10 grid gap-5 sm:grid-cols-2 md:mt-12 lg:gap-6">
      {FOUNDERS.map((f, i) => (
        <li key={f.id}>
          <Reveal delay={i * 60} className="h-full">
            <FounderCard founder={f} />
          </Reveal>
        </li>
      ))}
    </ul>
  );
}

export default function FoundersSection() {
  return (
    <section id="founders" className="relative scroll-mt-24 overflow-x-clip bg-white py-16 md:py-24" aria-labelledby="founders-title">
      {/* soft backdrop shapes */}
      <div className="pointer-events-none absolute inset-0" aria-hidden="true">
        <div className="absolute -right-32 top-10 h-[420px] w-[420px] rounded-full bg-(--lp-blue-tint)" />
        <div className="absolute -left-24 bottom-40 h-72 w-72 rounded-full bg-(--lp-yellow-soft)/70" />
        <div
          className="absolute inset-0 opacity-70"
          style={{
            backgroundImage: "radial-gradient(rgb(15 17 21 / 0.07) 1px, transparent 1.2px)",
            backgroundSize: "28px 28px",
            maskImage: "radial-gradient(ellipse at 50% 20%, black 0%, transparent 65%)",
            WebkitMaskImage: "radial-gradient(ellipse at 50% 20%, black 0%, transparent 65%)",
          }}
        />
      </div>

      <div className={`${SHELL} relative`}>
        <Reveal className="grid items-end gap-8 lg:grid-cols-[1.25fr_0.75fr] lg:gap-16">
          <div>
            <SectionHead
              align="left"
              maxW="max-w-2xl"
              eyebrow="Meet the founders"
              title={<span id="founders-title">Built by teachers and engineers who{" "}<span className="relative inline-block text-(--lp-blue)">sat the exams.<Squiggle className="absolute -bottom-2 left-0 h-2.5 w-full text-(--lp-yellow)" /></span></span>}
            />
            <p className="mt-5 max-w-xl text-base leading-relaxed text-(--lp-muted)">
              We started Universal Learning because good practice and honest feedback shouldn't depend on which city you live in. Three founders and a mentor, one shared obsession: help every student know exactly what to fix next.
            </p>
          </div>
          <dl className="grid grid-cols-2 gap-2.5 sm:gap-3">
            {HIGHLIGHTS.map((h, i) => (
              <div
                key={h.label}
                className={`rounded-2xl p-3.5 sm:rounded-3xl sm:p-4 ${i === 0 ? "bg-(--lp-ink) text-white" : i === 1 ? "bg-(--lp-yellow) text-(--lp-ink)" : "bg-(--lp-blue) text-white"}`}
              >
                <dd className="font-(family-name:--lp-font) text-2xl font-bold leading-none tracking-tight sm:text-3xl">{h.value}</dd>
                <dt className="mt-2 text-[11px] font-medium leading-snug opacity-80 sm:text-xs">{h.label}</dt>
              </div>
            ))}
          </dl>
        </Reveal>

        <FounderShowcase />
      </div>
    </section>
  );
}
