// Which school class (grade 1-12) a live class is for, and whether a student
// may join it. Plain JS so the live-class edge function (Deno), the local demo
// store and the browser all use the same rule
// (src/services/liveClassEligibility.js re-exports it).
//
// Student grade: student_profiles.grade, saved by onboarding as "10th Grade".
// Class grades: the course's target_grades (e.g. ["12th Grade"], ["11", "12"],
// ["Class 9-10"]); if it has none, a class number in the course title
// ("Class 12 Physics", "Grade 10 Maths", "12th Chemistry").
// A course with no class at all is open to every enrolled student.
//
// Since 2026-12-13 a live class is scheduled for one grade directly
// (live_class_grades.grade); pass [grade] instead of a course.

const inRange = (n) => Number.isInteger(n) && n >= 1 && n <= 12;

// The classes a live class can be scheduled for: 1..12.
export const GRADE_OPTIONS = Array.from({ length: 12 }, (_, i) => i + 1);

// "10th Grade" / "Grade 10" / "Class 10" / "10" -> 10. Anything else -> null.
export function gradeNumber(value) {
  const m = String(value ?? "").match(/\d{1,2}/);
  const n = m ? Number(m[0]) : NaN;
  return inRange(n) ? n : null;
}

// One target_grades entry -> grade numbers ("9-10" / "9 to 10" -> 9, 10).
function gradesIn(value) {
  const text = String(value ?? "");
  const range = text.match(/(\d{1,2})\D{0,6}?(?:-|–|to)\s*(?:class|grade)?\s*(\d{1,2})/i);
  if (range) {
    const [a, b] = [Number(range[1]), Number(range[2])].sort((x, y) => x - y);
    const out = [];
    for (let n = a; n <= b; n += 1) if (inRange(n)) out.push(n);
    return out;
  }
  return (text.match(/\d{1,2}/g) || []).map(Number).filter(inRange);
}

const TITLE_GRADE = /\b(?:class|grade|std\.?|standard)\s*(\d{1,2})\b|\b(\d{1,2})(?:st|nd|rd|th)\b/i;

// The grades a course is for, sorted; [] when it doesn't say.
export function courseGrades(course) {
  const fromTargets = (Array.isArray(course?.target_grades) ? course.target_grades : []).flatMap(gradesIn);
  if (fromTargets.length) return [...new Set(fromTargets)].sort((a, b) => a - b);
  const m = String(course?.title ?? "").match(TITLE_GRADE);
  const n = m ? Number(m[1] ?? m[2]) : NaN;
  return inRange(n) ? [n] : [];
}

// [12] -> "Class 12"; [11, 12] -> "Classes 11 and 12"; [9, 10, 11, 12] -> "Classes 9 to 12".
export function gradesLabel(grades) {
  if (!grades?.length) return "";
  if (grades.length === 1) return `Class ${grades[0]}`;
  const consecutive = grades.every((g, i) => i === 0 || g === grades[i - 1] + 1);
  if (consecutive && grades.length > 2) return `Classes ${grades[0]} to ${grades.at(-1)}`;
  return `Classes ${grades.slice(0, -1).join(", ")} and ${grades.at(-1)}`;
}

// { eligible: true } or { eligible: false, reason: "wrong_grade" | "no_grade", message, ... }.
// `target` is a list of grades ([8]) or a course (its grades, see courseGrades).
export function classEligibility(studentGrade, target) {
  const grades = Array.isArray(target) ? target.map(Number).filter(inRange) : courseGrades(target);
  if (!grades.length) return { eligible: true, course_grades: [] };
  const mine = gradeNumber(studentGrade);
  const forWhom = gradesLabel(grades);
  if (mine === null) {
    return {
      eligible: false, reason: "no_grade", course_grades: grades, student_grade: null,
      message: `This class is only for ${forWhom} students. Add your class to your profile so we can check that this class is for you.`,
    };
  }
  if (!grades.includes(mine)) {
    return {
      eligible: false, reason: "wrong_grade", course_grades: grades, student_grade: mine,
      message: `This class is only for ${forWhom} students. You're in Class ${mine}, so you can't join this class.`,
    };
  }
  return { eligible: true, course_grades: grades, student_grade: mine };
}
