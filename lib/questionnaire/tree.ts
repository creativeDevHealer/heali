/**
 * The Heali Assistant decision tree — patient note P8.
 *
 * Q1 is multi-select and its *first* selection picks the track; the remaining
 * selections are kept because they still describe what the patient wants and
 * feed the match. Each track then asks its own 3–4 questions, which is what
 * makes the progress bar length dynamic.
 *
 * This file holds *structure only* — ids, option values and keywords. None of
 * the wording the patient reads lives here. Every question and option is
 * resolved at render time from next-intl under
 * `patient.questionnaire.tree.<questionId>.question` and
 * `patient.questionnaire.tree.<questionId>.<optionValue>`, so the tree is
 * language-neutral and the copy has exactly one home (messages/*.json).
 * A track's display name is the Q1 option that selected it, i.e.
 * `patient.questionnaire.tree.reason.<trackKey>` — TrackKey values and Q1
 * option values are deliberately the same strings.
 *
 * Adding a question or option here means adding the matching keys to every
 * messages file; a missing key surfaces immediately as a next-intl error
 * rather than as silently untranslated Hebrew.
 *
 * `keywords` are NOT copy. They are matched as substrings against the
 * taxonomy names stored in the database (treatment_domains.name,
 * specialties.name), which are Hebrew, so they must stay Hebrew and must not
 * be translated. That is what turns answers into a therapist match without an
 * AI call: adding a treatment type to the platform makes it matchable here
 * with no change to this file.
 */

export type TrackKey =
  | "physical_pain"
  | "stress"
  | "fitness"
  | "couples"
  | "self_care"
  | "gift";

export interface QuestionOption {
  /** Stable id — also the message key for this option's visible label. */
  value: string;
  /** Taxonomy words this answer points at. Matched against the DB, never shown. */
  keywords?: string[];
}

export interface Question {
  /** Stable id — also the message key namespace for this question's copy. */
  id: string;
  multiSelect?: boolean;
  options: QuestionOption[];
}

export interface Track {
  key: TrackKey;
  questions: Question[];
}

/** P8 — Q1, shared by every track and the thing that picks one. */
export const FIRST_QUESTION: Question = {
  id: "reason",
  multiSelect: true,
  options: [
    {
      value: "physical_pain",
      keywords: ["פיזיותרפיה", "עיסוי", "רפלקסולוגיה", "כירופרקטיקה", "דיקור"],
    },
    {
      value: "stress",
      keywords: ["פסיכותרפיה", "מיינדפולנס", "רייקי", "NLP", "הרפיה"],
    },
    {
      value: "fitness",
      keywords: ["פילאטיס", "יוגה", "אימון", "תזונה"],
    },
    {
      value: "couples",
      keywords: ["זוגי", "משפחתי", "מיניות"],
    },
    {
      value: "self_care",
      keywords: ["עיסוי", "ארומתרפיה", "טיפוח", "רייקי"],
    },
    {
      value: "gift",
      keywords: [],
    },
  ],
};

const AVAILABILITY_QUESTION: Question = {
  id: "availability",
  options: [
    { value: "morning" },
    { value: "afternoon" },
    { value: "evening" },
    { value: "flexible" },
  ],
};

const FORMAT_QUESTION: Question = {
  id: "format",
  options: [{ value: "clinic" }, { value: "home" }, { value: "either" }],
};

export const TRACKS: Record<TrackKey, Track> = {
  physical_pain: {
    key: "physical_pain",
    questions: [
      {
        id: "pain_area",
        options: [
          { value: "back", keywords: ["פיזיותרפיה", "כירופרקטיקה", "עיסוי"] },
          { value: "joints", keywords: ["פיזיותרפיה", "דיקור"] },
          { value: "head", keywords: ["דיקור", "רפלקסולוגיה"] },
          { value: "whole", keywords: ["עיסוי", "רפלקסולוגיה"] },
        ],
      },
      {
        id: "pain_duration",
        options: [{ value: "recent" }, { value: "months" }, { value: "chronic" }],
      },
      FORMAT_QUESTION,
      AVAILABILITY_QUESTION,
    ],
  },
  stress: {
    key: "stress",
    questions: [
      {
        id: "stress_source",
        options: [
          { value: "work", keywords: ["מיינדפולנס", "NLP"] },
          { value: "sleep", keywords: ["רייקי", "הרפיה", "רפלקסולוגיה"] },
          { value: "anxiety", keywords: ["פסיכותרפיה", "NLP"] },
          { value: "life", keywords: ["פסיכותרפיה", "אימון"] },
        ],
      },
      {
        id: "stress_experience",
        options: [{ value: "never" }, { value: "some" }, { value: "ongoing" }],
      },
      FORMAT_QUESTION,
      AVAILABILITY_QUESTION,
    ],
  },
  fitness: {
    key: "fitness",
    questions: [
      {
        id: "fitness_goal",
        options: [
          { value: "strength", keywords: ["אימון", "פילאטיס"] },
          { value: "flexibility", keywords: ["פילאטיס", "יוגה"] },
          { value: "rehab", keywords: ["פיזיותרפיה", "אימון"] },
          { value: "nutrition", keywords: ["תזונה"] },
        ],
      },
      {
        id: "fitness_level",
        options: [{ value: "beginner" }, { value: "returning" }, { value: "active" }],
      },
      AVAILABILITY_QUESTION,
    ],
  },
  couples: {
    key: "couples",
    questions: [
      {
        id: "couples_focus",
        options: [
          { value: "communication", keywords: ["זוגי"] },
          { value: "intimacy", keywords: ["מיניות", "זוגי"] },
          { value: "parenting", keywords: ["משפחתי"] },
          { value: "crisis", keywords: ["זוגי", "משפחתי"] },
        ],
      },
      {
        id: "couples_who",
        options: [{ value: "both" }, { value: "me" }, { value: "family" }],
      },
      AVAILABILITY_QUESTION,
    ],
  },
  self_care: {
    key: "self_care",
    questions: [
      {
        id: "self_care_type",
        options: [
          { value: "massage", keywords: ["עיסוי", "ארומתרפיה"] },
          { value: "energy", keywords: ["רייקי"] },
          { value: "beauty", keywords: ["טיפוח"] },
          { value: "balance", keywords: ["רפלקסולוגיה", "רייקי"] },
        ],
      },
      {
        id: "self_care_frequency",
        options: [{ value: "once" }, { value: "monthly" }, { value: "weekly" }],
      },
      FORMAT_QUESTION,
    ],
  },
  gift: {
    key: "gift",
    questions: [
      {
        id: "gift_for",
        options: [
          { value: "partner", keywords: ["עיסוי", "זוגי"] },
          { value: "parent", keywords: ["עיסוי", "רפלקסולוגיה"] },
          { value: "friend", keywords: ["עיסוי", "טיפוח"] },
          { value: "self", keywords: ["עיסוי"] },
        ],
      },
      {
        id: "gift_occasion",
        options: [
          { value: "birthday" },
          { value: "birth", keywords: ["לידה"] },
          { value: "recovery", keywords: ["פיזיותרפיה", "עיסוי"] },
          { value: "none" },
        ],
      },
    ],
  },
};

/** The questions for a track, Q1 included, in the order they're asked. */
export function questionsForTrack(track: TrackKey): Question[] {
  return [FIRST_QUESTION, ...TRACKS[track].questions];
}

/**
 * Every keyword the answers imply, deduped.
 *
 * Used to rank practitioners: more keyword hits against a practitioner's
 * treatment types and specialties means a better match.
 */
export function keywordsFromAnswers(answers: Record<string, string[]>): string[] {
  const keywords = new Set<string>();
  const collect = (question: Question) => {
    for (const value of answers[question.id] ?? []) {
      const option = question.options.find((o) => o.value === value);
      for (const keyword of option?.keywords ?? []) keywords.add(keyword);
    }
  };

  collect(FIRST_QUESTION);
  const trackKey = answers[FIRST_QUESTION.id]?.[0] as TrackKey | undefined;
  if (trackKey && TRACKS[trackKey]) {
    for (const question of TRACKS[trackKey].questions) collect(question);
  }
  return [...keywords];
}
