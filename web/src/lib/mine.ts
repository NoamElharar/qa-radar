import { matchesQuery, normalizeText, type Job } from '@qa-radar/shared';
import {
  ALL_STATUSES,
  INTERVIEW_FORMATS,
  interviewFormatOf,
  LEGACY_STATUSES,
  type InterviewFormat,
  type JobStatus,
  type StatusEntry,
  type StatusStep,
} from './storage.ts';

/**
 * Logic for "המועמדויות שלי" — kept framework-free so it can be unit-tested and stays fast with
 * hundreds of applications.
 */

/** An application with no update for this long is "waiting for an answer" (follow up or close it). */
export const STALE_DAYS = 14;
const DAY_MS = 864e5;

export type MineFlag = 'pinned' | 'stale' | 'notes' | 'manual' | 'overlap';
export type MineSort = 'updated' | 'applied' | 'waiting' | 'company' | 'mine';
export type AppliedWindow = 'any' | '7d' | '30d' | '90d';

export interface MineFilters {
  q: string;
  statuses: JobStatus[];
  /** Interview formats to show (none selected = all). */
  formats: InterviewFormat[];
  flags: MineFlag[];
  applied: AppliedWindow;
  sort: MineSort;
}

export const DEFAULT_MINE_FILTERS: MineFilters = {
  q: '',
  statuses: [],
  formats: [],
  flags: [],
  applied: 'any',
  sort: 'updated',
};

export const MINE_SORT_LABELS: Record<MineSort, string> = {
  updated: 'עודכן לאחרונה',
  applied: 'הוגש לאחרונה',
  waiting: 'ממתינות הכי הרבה זמן',
  company: 'חברה (א–ת)',
  mine: 'הסדר שלי',
};

export const APPLIED_WINDOW_LABELS: Record<AppliedWindow, string> = {
  any: 'כל התאריכים',
  '7d': 'הוגש ב-7 ימים',
  '30d': 'הוגש ב-30 יום',
  '90d': 'הוגש ב-90 יום',
};
const WINDOW_MS: Record<AppliedWindow, number> = {
  any: Infinity,
  '7d': 7 * DAY_MS,
  '30d': 30 * DAY_MS,
  '90d': 90 * DAY_MS,
};

/** Pipeline order: the funnel first, then the outcomes. */
export const PIPELINE: JobStatus[] = [
  'saved',
  'applied',
  'recruiter_call',
  'recruiter_submitted',
  'home_assignment',
  'interview',
  'interview_video',
  'interview_frontal',
  'awaiting_answer',
  'offer',
];

/** Legacy statuses only take a place in the pipeline while some entry still has them. */
export function visiblePipeline(byStatus: Record<JobStatus, number>): JobStatus[] {
  return PIPELINE.filter((s) => !LEGACY_STATUSES.has(s) || byStatus[s] > 0);
}
export const OUTCOMES: JobStatus[] = ['rejected', 'irrelevant', 'viewed'];
/** Group order in the list: most actionable first. */
export const GROUP_ORDER: JobStatus[] = [
  'offer',
  'awaiting_answer',
  'interview_frontal',
  'interview_video',
  'interview',
  'home_assignment',
  'recruiter_submitted',
  'recruiter_call',
  'applied',
  'saved',
  'rejected',
  'irrelevant',
  'viewed',
];
/** Groups that start collapsed (finished or not-really-applications). */
export const COLLAPSED_BY_DEFAULT: ReadonlySet<JobStatus> = new Set([
  'rejected',
  'irrelevant',
  'viewed',
]);

const APPLIED_STATUSES: ReadonlySet<JobStatus> = new Set([
  'applied',
  'recruiter_call',
  'recruiter_submitted',
  'home_assignment',
  'interview',
  'interview_video',
  'interview_frontal',
  'awaiting_answer',
  'offer',
]);

/** Reached an interview (any kind) or beyond it — the "זימונים לראיון" count. */
const INTERVIEW_STAGE: ReadonlySet<JobStatus> = new Set([
  'interview',
  'interview_video',
  'interview_frontal',
  'awaiting_answer',
  'offer',
]);

export interface MineItem {
  id: string;
  entry: StatusEntry;
  title: string;
  company?: string;
  url?: string;
  /** The live job, when it is still in jobs.json. */
  job?: Job;
  /** True when the posting is no longer listed (closed or archived). */
  gone: boolean;
}

export function buildItems(
  statuses: Record<string, StatusEntry>,
  jobsById: Map<string, Job>,
): MineItem[] {
  return Object.entries(statuses).map(([id, entry]) => {
    const job = jobsById.get(id);
    return {
      id,
      entry,
      job,
      title: job?.title ?? entry.snapshot?.title ?? id,
      company: job ? (job.company ?? job.agency) : entry.snapshot?.company,
      url: job?.url ?? entry.snapshot?.url,
      // Manual entries never had a collected posting, so they can't "disappear".
      gone: !entry.manual && (!job || job.state === 'closed'),
    };
  });
}

/** Counts as an application: has an application date, or a status that implies one. */
export function isApplication(entry: StatusEntry): boolean {
  return Boolean(entry.appliedAt) || APPLIED_STATUSES.has(entry.status);
}

/** Whole days since the application (or the last update when no date was recorded). */
export function daysWaiting(entry: StatusEntry, now: Date): number {
  const since = Date.parse(entry.appliedAt ?? entry.updatedAt);
  return Math.max(0, Math.floor((now.getTime() - since) / DAY_MS));
}

/** "הגשתי" with no news for STALE_DAYS+ days — time to follow up, or mark it as rejected. */
export function isStale(entry: StatusEntry, now: Date): boolean {
  if (entry.status !== 'applied') return false;
  const lastNews = Math.max(
    Date.parse(entry.updatedAt),
    Date.parse(entry.appliedAt ?? entry.updatedAt),
  );
  return now.getTime() - lastNews >= STALE_DAYS * DAY_MS;
}

export function applyMineFilters(items: MineItem[], f: MineFilters, now: Date): MineItem[] {
  const overlaps = f.flags.includes('overlap') ? clientOverlaps(items) : undefined;
  const filtered = items.filter(({ id, entry, title, company }) => {
    if (f.statuses.length && !f.statuses.includes(entry.status)) return false;
    if (f.formats.length && !f.formats.includes(interviewFormatOf(entry))) return false;
    if (f.flags.includes('pinned') && !entry.pinned) return false;
    if (f.flags.includes('stale') && !isStale(entry, now)) return false;
    if (f.flags.includes('notes') && !entry.note?.trim()) return false;
    if (f.flags.includes('manual') && !entry.manual) return false;
    if (overlaps && !overlaps.get(id)?.conflict) return false;
    if (f.applied !== 'any') {
      if (!entry.appliedAt || now.getTime() - Date.parse(entry.appliedAt) > WINDOW_MS[f.applied])
        return false;
    }
    if (
      f.q &&
      !matchesQuery(
        [title, company, entry.endClient, entry.note, entry.channel].filter(Boolean).join(' '),
        f.q,
      )
    )
      return false;
    return true;
  });
  const appliedTime = (e: StatusEntry) => (e.appliedAt ? Date.parse(e.appliedAt) : 0);
  const compare: Record<MineSort, (a: MineItem, b: MineItem) => number> = {
    updated: (a, b) => b.entry.updatedAt.localeCompare(a.entry.updatedAt),
    applied: (a, b) =>
      appliedTime(b.entry) - appliedTime(a.entry) ||
      b.entry.updatedAt.localeCompare(a.entry.updatedAt),
    waiting: (a, b) => daysWaiting(b.entry, now) - daysWaiting(a.entry, now),
    company: (a, b) =>
      (a.company ?? '').localeCompare(b.company ?? '', 'he') ||
      a.title.localeCompare(b.title, 'he'),
    mine: compareMyOrder,
  };
  return filtered.sort(compare[f.sort]);
}

/**
 * "הסדר שלי": entries not placed by hand yet (new, or just moved to this group by a new status) on
 * top, newest update first — so the first time it starts out like "עודכן לאחרונה" — then the rest
 * by the position they were dragged to.
 */
export function compareMyOrder(a: MineItem, b: MineItem): number {
  const ao = a.entry.order;
  const bo = b.entry.order;
  if (ao === undefined && bo !== undefined) return -1;
  if (bo === undefined && ao !== undefined) return 1;
  return (ao ?? 0) - (bo ?? 0) || b.entry.updatedAt.localeCompare(a.entry.updatedAt);
}

/** The gap between neighbours when a list is numbered afresh. */
export const ORDER_STEP = 1024;

/**
 * Move `id` so it lands at index `to` of the list as shown (`shown`: ids in display order, maybe
 * filtered). `list` is the whole list it belongs to — its status group or the pinned section,
 * unfiltered, in "הסדר שלי" order — so hidden entries keep their places. Returns the new `order` of
 * every entry that changes: usually only the moved one; the whole list when it has to be numbered
 * afresh (entries not placed yet, or no room left between two neighbours).
 */
export function moveWithin(
  list: readonly MineItem[],
  shown: readonly string[],
  id: string,
  to: number,
): Record<string, number> {
  const others = shown.filter((x) => x !== id);
  if (!others.length || !list.some((i) => i.id === id)) return {};
  const at = Math.max(0, Math.min(to, others.length));
  const rest = list.map((i) => i.id).filter((x) => x !== id);
  // Land right after the shown entry above it, or right before the one below when it goes first.
  const insertAt = at > 0 ? rest.indexOf(others[at - 1]!) + 1 : rest.indexOf(others[0]!);
  const next = [...rest.slice(0, insertAt), id, ...rest.slice(insertAt)];
  if (next.every((x, i) => x === list[i]!.id)) return {};

  const orderOf = new Map(list.map((i) => [i.id, i.entry.order]));
  const above = insertAt > 0 ? orderOf.get(next[insertAt - 1]!) : undefined;
  const below = insertAt < next.length - 1 ? orderOf.get(next[insertAt + 1]!) : undefined;
  const allPlaced = next.every((x) => x === id || orderOf.get(x) !== undefined);
  if (allPlaced) {
    if (above !== undefined && below !== undefined && below - above > 1e-6) return { [id]: (above + below) / 2 };
    if (insertAt === 0 && below !== undefined) return { [id]: below - ORDER_STEP };
    if (insertAt === next.length - 1 && above !== undefined) return { [id]: above + ORDER_STEP };
  }
  const changes: Record<string, number> = {};
  next.forEach((x, i) => {
    const value = (i + 1) * ORDER_STEP;
    if (orderOf.get(x) !== value) changes[x] = value;
  });
  return changes;
}

/**
 * Pinned items first, then the rest grouped by status in GROUP_ORDER. Pinned items are most
 * recently pinned first, or in "הסדר שלי" when that is the sort.
 */
export function groupItems(
  items: MineItem[],
  sort: MineSort = 'updated',
): {
  pinned: MineItem[];
  groups: Array<{ status: JobStatus; items: MineItem[] }>;
} {
  const pinned = items
    .filter((i) => i.entry.pinned)
    .sort(
      sort === 'mine'
        ? compareMyOrder
        : (a, b) => (b.entry.pinnedAt ?? '').localeCompare(a.entry.pinnedAt ?? ''),
    );
  const rest = items.filter((i) => !i.entry.pinned);
  const groups = GROUP_ORDER.map((status) => ({
    status,
    items: rest.filter((i) => i.entry.status === status),
  })).filter((g) => g.items.length);
  return { pinned, groups };
}

// ── End client: the company the job is really at ─────────────────────────────────────

/** Words that don't tell companies apart, so "בנק מזרחי" and "מזרחי טפחות" read as one company. */
const GENERIC_COMPANY_WORDS = new Set([
  'בנק',
  'חברת',
  'חברה',
  'קבוצת',
  'קבוצה',
  'בעמ',
  'ltd',
  'inc',
  'group',
]);

/** The words that identify a company name, however it was typed (case, quotes, punctuation). */
export function companyWords(name: string): string[] {
  const words = normalizeText(name)
    .replace(/["'`]/g, '') // שב"א = שבא, בע"מ = בעמ
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  const specific = words.filter((w) => !GENERIC_COMPANY_WORDS.has(w));
  return specific.length ? specific : words;
}

/** One company: every identifying word of the shorter name is in the other ("לאומי" = "בנק לאומי"). */
export function sameCompany(a: string, b: string): boolean {
  const wa = companyWords(a);
  const wb = companyWords(b);
  if (!wa.length || !wb.length) return false;
  const [short, long] = wa.length <= wb.length ? [wa, new Set(wb)] : [wb, new Set(wa)];
  return short.every((w) => long.has(w));
}

/**
 * The company the job is at: as I typed it, else the hiring company of a job that company posted
 * itself (applying there directly and through an agency is the same clash).
 */
export function endClientOf(item: MineItem): string | undefined {
  const typed = item.entry.endClient?.trim();
  if (typed) return typed;
  return item.job && !item.job.agency ? item.job.company : undefined;
}

/** Who sent my CV: the agency, or the company itself for a direct application. */
export function submitterOf(item: MineItem): string | undefined {
  return item.job?.agency ?? item.company;
}

const firstApplied = (a: MineItem, b: MineItem) =>
  (a.entry.appliedAt ?? a.entry.updatedAt).localeCompare(b.entry.appliedAt ?? b.entry.updatedAt);

/** Applications to this company, the first one first (it is usually the one that counts). */
export function applicationsTo(items: MineItem[], client: string): MineItem[] {
  if (!companyWords(client).length) return [];
  return items
    .filter((item) => {
      const other = isApplication(item.entry) ? endClientOf(item) : undefined;
      return Boolean(other && sameCompany(other, client));
    })
    .sort(firstApplied);
}

export interface ClientOverlap {
  /** The end client as this application names it. */
  client: string;
  /** The other applications to the same company, the first one first. */
  others: MineItem[];
  /** Some of them were sent by someone else: the company may get my CV twice and drop it. */
  conflict: boolean;
}

/** For each application whose end client also has other applications: those, and whether they clash. */
export function clientOverlaps(items: MineItem[]): Map<string, ClientOverlap> {
  const known = items.flatMap((item) => {
    const client = isApplication(item.entry) ? endClientOf(item) : undefined;
    return client ? [{ item, client, by: submitterOf(item) }] : [];
  });
  const result = new Map<string, ClientOverlap>();
  for (const a of known) {
    const others = known.filter((b) => b !== a && sameCompany(a.client, b.client));
    if (!others.length) continue;
    result.set(a.item.id, {
      client: a.client,
      others: others.map((o) => o.item).sort(firstApplied),
      // Without a name for who sent it, assume it could be someone else.
      conflict: others.some((b) => !a.by || !b.by || !sameCompany(a.by, b.by)),
    });
  }
  return result;
}

/** End clients I have typed, the most used first (suggestions keep one spelling per company). */
export function knownClients(items: MineItem[]): string[] {
  const counts = new Map<string, number>();
  for (const { entry } of items) {
    const client = entry.endClient?.trim();
    if (client) counts.set(client, (counts.get(client) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([client]) => client);
}

// ── Statistics ──────────────────────────────────────────────────────────────────────

const weekdayFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Jerusalem',
  weekday: 'short',
});
const ymdFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' });
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Sunday (Israel calendar) of the week containing `date`, as YYYY-MM-DD. */
export function weekStart(date: Date): string {
  const [y, m, d] = ymdFmt.format(date).split('-').map(Number) as [number, number, number];
  const back = WEEKDAYS.indexOf(weekdayFmt.format(date));
  return new Date(Date.UTC(y, m - 1, d - back)).toISOString().slice(0, 10);
}

export interface WeekCount {
  /** YYYY-MM-DD of the Sunday that starts the week. */
  week: string;
  count: number;
}

export interface MineStats {
  byStatus: Record<JobStatus, number>;
  byFormat: Record<InterviewFormat, number>;
  applications: number;
  /** An interview (any kind), waiting for its answer, or an offer — applications that became a real conversation. */
  interviews: number;
  interviewRate: number;
  appliedThisWeek: number;
  appliedLastWeek: number;
  stale: number;
  /** Applications per week, oldest → newest, ending with the current week. */
  weekly: WeekCount[];
}

export function mineStats(items: MineItem[], now: Date, weeks = 8): MineStats {
  const byStatus = Object.fromEntries(ALL_STATUSES.map((s) => [s, 0])) as Record<JobStatus, number>;
  const byFormat = Object.fromEntries(INTERVIEW_FORMATS.map((f) => [f, 0])) as Record<
    InterviewFormat,
    number
  >;
  const perWeek = new Map<string, number>();
  let applications = 0;
  let interviews = 0;
  let stale = 0;
  for (const { entry } of items) {
    byStatus[entry.status] += 1;
    byFormat[interviewFormatOf(entry)] += 1;
    if (isApplication(entry)) applications += 1;
    if (INTERVIEW_STAGE.has(entry.status)) interviews += 1;
    if (isStale(entry, now)) stale += 1;
    if (entry.appliedAt) {
      const key = weekStart(new Date(entry.appliedAt));
      perWeek.set(key, (perWeek.get(key) ?? 0) + 1);
    }
  }
  const current = weekStart(now);
  const weekly: WeekCount[] = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const d = new Date(`${current}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 7 * i);
    const week = d.toISOString().slice(0, 10);
    weekly.push({ week, count: perWeek.get(week) ?? 0 });
  }
  return {
    byStatus,
    byFormat,
    applications,
    interviews,
    interviewRate: applications ? interviews / applications : 0,
    appliedThisWeek: weekly.at(-1)?.count ?? 0,
    appliedLastWeek: weekly.at(-2)?.count ?? 0,
    stale,
    weekly,
  };
}

// ── URL state (only while view=mine) ─────────────────────────────────────────────────

const FLAG_VALUES: MineFlag[] = ['pinned', 'stale', 'notes', 'manual', 'overlap'];
const list = (v: string | null) => (v ? v.split(',').filter(Boolean) : []);

export function mineFiltersFromParams(p: URLSearchParams): MineFilters {
  const sort = p.get('msort') as MineSort | null;
  const applied = p.get('mt') as AppliedWindow | null;
  return {
    q: p.get('mq') ?? '',
    statuses: list(p.get('ms')).filter((s): s is JobStatus =>
      ALL_STATUSES.includes(s as JobStatus),
    ),
    formats: list(p.get('mi')).filter((f): f is InterviewFormat =>
      INTERVIEW_FORMATS.includes(f as InterviewFormat),
    ),
    flags: list(p.get('mf')).filter((f): f is MineFlag => FLAG_VALUES.includes(f as MineFlag)),
    applied: applied && applied in APPLIED_WINDOW_LABELS ? applied : 'any',
    sort: sort && sort in MINE_SORT_LABELS ? sort : 'updated',
  };
}

/** Writes the "שלי" filters into an existing query string (keeps view=mine and anything else). */
export function writeMineParams(base: URLSearchParams, f: MineFilters): URLSearchParams {
  const p = new URLSearchParams(base);
  for (const key of ['mq', 'ms', 'mi', 'mf', 'mt', 'msort']) p.delete(key);
  if (f.q) p.set('mq', f.q);
  if (f.statuses.length) p.set('ms', f.statuses.join(','));
  if (f.formats.length) p.set('mi', f.formats.join(','));
  if (f.flags.length) p.set('mf', f.flags.join(','));
  if (f.applied !== 'any') p.set('mt', f.applied);
  if (f.sort !== 'updated') p.set('msort', f.sort);
  return p;
}

export function activeMineFilterCount(f: MineFilters): number {
  return (
    f.statuses.length +
    f.formats.length +
    f.flags.length +
    (f.applied !== 'any' ? 1 : 0) +
    (f.q ? 1 : 0)
  );
}

// ── Manual applications ──────────────────────────────────────────────────────────────

/** Suggestions for "where did I apply" (free text is allowed too). */
export const CHANNEL_SUGGESTIONS = [
  'LinkedIn',
  'AllJobs',
  'דרושים',
  'Indeed',
  'Glassdoor',
  'Jobnet',
  'אתר החברה',
  'חברת השמה',
  'חבר מביא חבר',
  'וואטסאפ / טלגרם',
];

export interface ManualInput {
  title: string;
  company?: string;
  url?: string;
  channel?: string;
  endClient?: string;
  status: JobStatus;
  /** YYYY-MM-DD from the date input; empty = not applied yet. */
  appliedDate?: string;
  note?: string;
  interviewFormat?: InterviewFormat;
}

function isWebLink(value: string): boolean {
  try {
    const u = new URL(value);
    return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname.includes('.');
  } catch {
    return false;
  }
}

/** Validates the "add application" form and builds a status entry. Returns an error message instead when invalid. */
export function createManualEntry(
  input: ManualInput,
  now: Date,
): { id: string; entry: StatusEntry } | { error: string } {
  const title = input.title.trim();
  if (!title) return { error: 'צריך לכתוב את שם המשרה' };
  const url = input.url?.trim();
  if (url && !isWebLink(url)) return { error: 'הקישור צריך להתחיל ב-https://' };
  const appliedAt = input.appliedDate
    ? new Date(`${input.appliedDate}T12:00:00`).toISOString()
    : undefined;
  const id = `manual:${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const at = now.toISOString();
  const applied = appliedAt ?? (input.status === 'applied' ? at : undefined);
  // "הגשתי" on the application date, then the status chosen in the form as of today.
  const history: StatusStep[] = [];
  if (applied && input.status !== 'saved') history.push({ status: 'applied', at: applied });
  if (input.status !== 'applied' && input.status !== 'viewed') {
    history.push({ status: input.status, at: applied && applied > at ? applied : at });
  }
  return {
    id,
    entry: {
      status: input.status,
      appliedAt: applied,
      updatedAt: at,
      ...(history.length ? { history } : {}),
      note: input.note?.trim() || undefined,
      manual: true,
      channel: input.channel?.trim() || undefined,
      endClient: input.endClient?.trim() || undefined,
      ...(input.interviewFormat && input.interviewFormat !== 'unknown'
        ? { interviewFormat: input.interviewFormat }
        : {}),
      snapshot: { title, company: input.company?.trim() || undefined, url: url ?? '' },
    },
  };
}
