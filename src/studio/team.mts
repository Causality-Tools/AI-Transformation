// Status (once called Team Skills): a report Claude Code writes about the work in a project's repositories. This is the shape of its data
// file and what is worked out from it. Pure, and used on both sides. The file is written by a model that has read other
// people's text, so it is checked like any untrusted input and shown as text only.

import { Invalid, count, day, fail, fields, list, nullable, oneOf, text, token, unique } from './check.mts';
import { CLASSIFICATIONS } from './projectSchema.mts';

export const TEAM_FOLDER = 'team-skills';
export const REPORT_FILE = 'report.json';
export const PAGE_FILE = 'report.html';
export const BRIEF_FILE = 'brief.md';
export const MAX_REPORT_CHARS = 512 * 1024;
export const MAX_REPORTS = 20;

/** A report's folder, named for the minute it was asked for. It is also its id: it says nothing about a path. */
export const REPORT_ID = /^\d{4}-\d{2}-\d{2}-\d{4}(?:-\d)?$/;

export const CONFIDENCES = ['high', 'medium', 'low'] as const;
export type Confidence = (typeof CONFIDENCES)[number];

export const RATINGS = [
  { key: 'skill', label: 'Skill level', means: 'the quality and difficulty of the work itself: method, design and correctness' },
  { key: 'competency', label: 'Competency', means: 'how the work was done: tests and other evidence, small traceable commits, care with limits and errors' },
  { key: 'effectiveness', label: 'Effectiveness', means: 'what it did for the team: merged, used by others, joined up with their work' },
] as const;
export type Rating = (typeof RATINGS)[number]['key'];

export const SCALE = [
  [5, 'exceptional; would stand up anywhere'],
  [4, 'clearly strong'],
  [3, 'solid and competent'],
  [2, 'noticeable problems'],
  [1, 'broken or misleading'],
] as const;

/** Shown with every report, whatever the report itself says. */
export const CAUTION =
  'It rates the work visible in the repositories, not the person. Advice, review and work in someone else’s name leave little trace there. Do not use it for pay, hiring or performance decisions.';

/** The most characters each field may have. The brief states the same numbers. */
export const MAX = { name: 80, short: 120, line: 300, text: 1200, title: 150 } as const;
export const MOST = { people: 200, points: 8, findings: 12, limits: 12, repositories: 50 } as const;

export interface Point {
  text: string;
  /** Where to look: a commit, a pull request or a file. */
  evidence: string;
}

export interface Person {
  name: string;
  /** The team or repository they worked in, when the report covers more than one. */
  group: string | null;
  role: string;
  commits: number;
  authoredLines: number | null;
  /** Percent of those lines that reached the main branch. */
  onMain: number | null;
  skill: number | null;
  competency: number | null;
  effectiveness: number | null;
  confidence: Confidence;
  summary: string;
  work: string;
  strengths: Point[];
  gaps: Point[];
  notes: string[];
  /** A connection to whoever asked, such as being that person. */
  interest: string | null;
}

export interface TeamReport {
  schemaVersion: 1;
  title: string;
  assessedOn: string;
  period: { from: string | null; to: string | null };
  repositories: string[];
  findings: { title: string; text: string }[];
  limits: string[];
  people: Person[];
}

const rating = (x: unknown, at: string): number => {
  if (typeof x !== 'number' || x < 1 || x > 5 || !Number.isInteger(x * 2)) fail(at, 'expected a rating from 1 to 5 in half steps, or null');
  return x;
};
/** Several lines, with no other control characters. */
const prose = (x: unknown, at: string, max: number = MAX.text) => {
  const s = text(x, at, max);
  if (/[^\P{Cc}\n\t]/u.test(s)) fail(at, 'has a control character');
  return s;
};
const line = (x: unknown, at: string, max: number = MAX.line) => {
  const s = prose(x, at, max);
  if (/[\n\t]/.test(s)) fail(at, 'expected one line');
  return s;
};
const EMAIL = /[^\s@<]+@[^\s@>]+\.[^\s@>]+/;
const name = (x: unknown, at: string) => {
  const s = line(x, at, MAX.name);
  if (EMAIL.test(s)) fail(at, 'is an email address; use the name or handle');
  return s;
};

/** Checks a report's data. Throws Invalid, naming the field, if anything is missing, extra or out of range. */
export function teamReport(x: unknown, at = 'report'): TeamReport {
  const o = fields(x, at, ['schemaVersion', 'title', 'assessedOn', 'period', 'repositories', 'findings', 'limits', 'people']);
  if (o.schemaVersion !== 1) fail('schemaVersion', 'expected 1');
  const period = fields(o.period, 'period', ['from', 'to']);
  const from = nullable(period.from, 'period.from', day);
  const to = nullable(period.to, 'period.to', day);
  if (from && to && to < from) fail('period.to', 'is before period.from');
  const points = (v: unknown, a: string) =>
    list(v, a, MOST.points, (p, b): Point => {
      const point = fields(p, b, ['text', 'evidence']);
      return { text: prose(point.text, `${b}.text`), evidence: line(point.evidence, `${b}.evidence`) };
    });
  const people = list(o.people, 'people', MOST.people, (v, a): Person => {
    const p = fields(v, a, [
      'name',
      'group',
      'role',
      'commits',
      'authoredLines',
      'onMain',
      'skill',
      'competency',
      'effectiveness',
      'confidence',
      'summary',
      'work',
      'strengths',
      'gaps',
      'notes',
      'interest',
    ]);
    return {
      name: name(p.name, `${a}.name`),
      group: nullable(p.group, `${a}.group`, (g, b) => line(g, b, MAX.name)),
      role: line(p.role, `${a}.role`, MAX.short),
      commits: count(p.commits, `${a}.commits`),
      authoredLines: nullable(p.authoredLines, `${a}.authoredLines`, (n, b) => count(n, b, 100_000_000)),
      onMain: nullable(p.onMain, `${a}.onMain`, (n, b) => count(n, b, 100)),
      skill: nullable(p.skill, `${a}.skill`, rating),
      competency: nullable(p.competency, `${a}.competency`, rating),
      effectiveness: nullable(p.effectiveness, `${a}.effectiveness`, rating),
      confidence: oneOf(p.confidence, `${a}.confidence`, CONFIDENCES),
      summary: line(p.summary, `${a}.summary`),
      work: prose(p.work, `${a}.work`),
      strengths: points(p.strengths, `${a}.strengths`),
      gaps: points(p.gaps, `${a}.gaps`),
      notes: list(p.notes, `${a}.notes`, MOST.points, (n, b) => line(n, b)),
      interest: nullable(p.interest, `${a}.interest`, (n, b) => line(n, b)),
    };
  });
  unique(people.map((p) => `${p.name}${p.group ? `, ${p.group}` : ''}`), 'people');
  return {
    schemaVersion: 1,
    title: line(o.title, 'title', MAX.title),
    assessedOn: day(o.assessedOn, 'assessedOn'),
    period: { from, to },
    repositories: list(o.repositories, 'repositories', MOST.repositories, (r, a) => line(r, a)),
    findings: list(o.findings, 'findings', MOST.findings, (v, a) => {
      const f = fields(v, a, ['title', 'text']);
      return { title: line(f.title, `${a}.title`, MAX.title), text: prose(f.text, `${a}.text`) };
    }),
    limits: list(o.limits, 'limits', MOST.limits, (l, a) => prose(l, a)),
    people,
  };
}

export type Read = { report: TeamReport; problem: null } | { report: null; problem: string };

export function readReport(json: string): Read {
  const bad = (problem: string): Read => ({ report: null, problem });
  if (json.length > MAX_REPORT_CHARS) return bad('it is larger than 512 KB');
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return bad('it is not valid JSON');
  }
  try {
    return { report: teamReport(raw), problem: null };
  } catch (err) {
    if (err instanceof Invalid) return bad(err.message.slice(0, 400));
    throw err;
  }
}

/** The mean of the three ratings, to one decimal; null unless all three are there and confidence is not low. */
export function overall(p: Person): number | null {
  if (p.confidence === 'low' || p.skill === null || p.competency === null || p.effectiveness === null) return null;
  return Math.round(((p.skill + p.competency + p.effectiveness) / 3) * 10) / 10;
}

/** Highest overall first; people without one follow, by name. Each keeps its place in the report, which is its id. */
export function ranked(report: TeamReport): { person: Person; index: number; overall: number | null }[] {
  return report.people
    .map((person, index) => ({ person, index, overall: overall(person) }))
    .sort((a, b) => (b.overall ?? 0) - (a.overall ?? 0) || a.person.name.localeCompare(b.person.name));
}

// ——— What the Overview shows ———

export const REPORT_STATUSES = ['waiting', 'ready', 'unreadable'] as const;

export interface ReportRow {
  id: string;
  /** When it was asked for. */
  askedAt: string;
  /** `waiting`: asked for, and nothing written yet. `unreadable`: written, but not in the form that was asked for. */
  status: (typeof REPORT_STATUSES)[number];
  title: string | null;
  people: number;
  /** When a person marked this very report as checked. A report changed since then is unchecked again. */
  checkedAt: string | null;
  /** Whether the full report is there to open. */
  page: boolean;
  problem: string | null;
}

/** Why no assessment can be asked for, if it cannot. */
export const ASSESS = ['ready', 'noFolder', 'restricted'] as const;

export interface TeamState {
  assess: (typeof ASSESS)[number];
  classification: (typeof CLASSIFICATIONS)[number] | null;
  /** Newest first. */
  reports: ReportRow[];
}

export const NO_TEAM: TeamState = { assess: 'noFolder', classification: null, reports: [] };

/** One report, on its way to the Overview. */
export type ReportState = { id: string; report: TeamReport; problem: null } | { id: string; report: null; problem: string };

export const reportId = (x: unknown, at: string) => token(x, at, REPORT_ID);

const two = (n: number) => String(n).padStart(2, '0');
/** A report's folder name for a moment, in the person's own time, as they will look for it. */
export function folderName(now: Date): string {
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}`;
}
export function askedAt(id: string): string | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})/.exec(id);
  if (!m) return undefined;
  const at = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  return Number.isNaN(at.getTime()) ? undefined : at.toISOString();
}
