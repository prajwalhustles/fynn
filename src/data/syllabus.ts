export interface Subject {
  /** Official PESCE Mandya CSE subject code, e.g. "BCS301". */
  code: string;
  /** Full subject title, e.g. "Data Structures and Applications". */
  name: string;
  /** Optional credit count for display. */
  credits?: number;
}

export interface SemesterConfig {
  id: number;
  slug: string;
  label: string;
  shortLabel: string;
  cycleHint: string;
  subjects: Subject[];
}

export const GENERAL_SUBJECT_CODE = 'GENERAL';
export const GENERAL_SUBJECT_NAME = 'General / Unassigned Notes';

/**
 * PESCE Mandya — CSE Department Syllabus Configuration (Sem 1 to Sem 8).
 *
 * Add official subject codes and names to each semester's `subjects` array when ready,
 * for example:
 *   { code: 'BCS301', name: 'Mathematics for Computer Science', credits: 4 }
 */
export const SYLLABUS: SemesterConfig[] = [
  {
    id: 1,
    slug: 'sem-1',
    label: 'Semester 1',
    shortLabel: 'SEM 01',
    cycleHint: '1st Year · Cycle 1',
    subjects: [],
  },
  {
    id: 2,
    slug: 'sem-2',
    label: 'Semester 2',
    shortLabel: 'SEM 02',
    cycleHint: '1st Year · Cycle 2',
    subjects: [],
  },
  {
    id: 3,
    slug: 'sem-3',
    label: 'Semester 3',
    shortLabel: 'SEM 03',
    cycleHint: '2nd Year · Core Foundations',
    subjects: [],
  },
  {
    id: 4,
    slug: 'sem-4',
    label: 'Semester 4',
    shortLabel: 'SEM 04',
    cycleHint: '2nd Year · Systems & Theory',
    subjects: [],
  },
  {
    id: 5,
    slug: 'sem-5',
    label: 'Semester 5',
    shortLabel: 'SEM 05',
    cycleHint: '3rd Year · Architecture & Networks',
    subjects: [
      { code: 'DEVOPS', name: 'DevOps' },
      { code: 'CN', name: 'Computer Networks' },
      { code: 'OS', name: 'Operating Systems' },
      { code: 'AICC', name: 'Artificial Intelligence & Cloud Computing' },
      { code: 'CYBER', name: 'Cybersecurity' },
      { code: 'EES', name: 'Employability Enhancement Skills' },
    ],
  },
  {
    id: 6,
    slug: 'sem-6',
    label: 'Semester 6',
    shortLabel: 'SEM 06',
    cycleHint: '3rd Year · Electives & Labs',
    subjects: [],
  },
  {
    id: 7,
    slug: 'sem-7',
    label: 'Semester 7',
    shortLabel: 'SEM 07',
    cycleHint: '4th Year · Specializations',
    subjects: [],
  },
  {
    id: 8,
    slug: 'sem-8',
    label: 'Semester 8',
    shortLabel: 'SEM 08',
    cycleHint: '4th Year · Project & Seminar',
    subjects: [],
  },
];

export function getSemester(id: number): SemesterConfig | undefined {
  return SYLLABUS.find((sem) => sem.id === id);
}

export function getSubjectsForSemester(semesterId: number): Subject[] {
  return getSemester(semesterId)?.subjects ?? [];
}

export function getSubjectByCode(
  code: string
): { semester: SemesterConfig; subject: Subject } | undefined {
  const normalized = code.trim().toUpperCase();
  for (const semester of SYLLABUS) {
    const subject = semester.subjects.find(
      (item) => item.code.toUpperCase() === normalized
    );
    if (subject) {
      return { semester, subject };
    }
  }
  return undefined;
}

export function resolveSubjectForUpload(
  semesterId: number,
  rawSubjectCode: string | null | undefined
): { code: string; name: string } | null {
  const semester = getSemester(semesterId);
  if (!semester) return null;

  const trimmed = (rawSubjectCode ?? '').trim().toUpperCase();

  if (semester.subjects.length === 0) {
    if (!trimmed || trimmed === GENERAL_SUBJECT_CODE) {
      return { code: GENERAL_SUBJECT_CODE, name: GENERAL_SUBJECT_NAME };
    }
    return null;
  }

  const match = semester.subjects.find(
    (item) => item.code.toUpperCase() === trimmed
  );
  if (match) {
    return { code: match.code, name: match.name };
  }

  if (trimmed === GENERAL_SUBJECT_CODE) {
    return { code: GENERAL_SUBJECT_CODE, name: GENERAL_SUBJECT_NAME };
  }

  return null;
}
