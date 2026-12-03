import { describe, expect, it } from 'vitest';
import {
  ALL_STATUSES,
  HANDLED_STATUSES,
  historyOf,
  importPersonal,
  INTERVIEW_FORMAT_LABELS,
  INTERVIEW_FORMATS,
  interviewFormatOf,
  LEGACY_STATUSES,
  mergeHistories,
  mergePersonalChanges,
  sanitizeCv,
  STATUS_DESCRIPTIONS,
  STATUS_LABELS,
  STATUS_ORDER,
  withoutStep,
  withStatus,
  withStepDate,
  type CvProfile,
  type PersonalData,
  type StatusEntry,
} from './storage.ts';

const empty = (): PersonalData => ({ version: 1, statuses: {}, hiddenCompanies: [], quickChecks: {} });

describe('statuses', () => {
  it('puts the two new steps between "הגשתי" and "ראיון", with Hebrew labels', () => {
    expect(STATUS_ORDER).toEqual([
      'saved',
      'applied',
      'recruiter_call',
      'recruiter_submitted',
      'home_assignment',
      'interview_video',
      'interview_frontal',
      'awaiting_answer',
      'offer',
      'rejected',
      'irrelevant',
      'viewed',
    ]);
    expect(STATUS_LABELS.applied).toBe('הגשתי');
    expect(STATUS_LABELS.recruiter_call).toBe('שיחה ממגייסת');
    expect(STATUS_LABELS.home_assignment).toBe('עבודת בית');
  });

  it('separates "the recruiter sent my CV on" from the call itself', () => {
    expect(STATUS_LABELS.recruiter_submitted).toBe('הוגשתי ע"י מגייסת');
    expect(STATUS_DESCRIPTIONS.recruiter_submitted).toBeTruthy();
    expect(HANDLED_STATUSES.has('recruiter_submitted')).toBe(true);
    expect(ALL_STATUSES.indexOf('recruiter_submitted')).toBe(ALL_STATUSES.indexOf('recruiter_call') + 1);
  });

  it('splits "ראיון" into video, frontal and waiting for the answer — in that order', () => {
    expect(STATUS_LABELS.interview_video).toBe('ראיון שיחת וידאו');
    expect(STATUS_LABELS.interview_frontal).toBe('ראיון פרונטלי');
    expect(STATUS_LABELS.awaiting_answer).toBe('ממתין לתשובה');
    for (const s of ['interview_video', 'interview_frontal', 'awaiting_answer'] as const) {
      expect(STATUS_DESCRIPTIONS[s]).toBeTruthy();
      expect(HANDLED_STATUSES.has(s)).toBe(true);
    }
  });

  it('keeps the old "ראיון" readable on existing entries, but no longer offers it', () => {
    expect(STATUS_LABELS.interview).toBe('ראיון');
    expect(LEGACY_STATUSES.has('interview')).toBe(true);
    expect(ALL_STATUSES).toContain('interview');
    expect(STATUS_ORDER).not.toContain('interview');
  });

  it('explains the new steps (tooltips) and treats them as handled', () => {
    expect(STATUS_DESCRIPTIONS.recruiter_call).toContain('מגייסת');
    expect(STATUS_DESCRIPTIONS.home_assignment).toContain('עבודת בית');
    expect(HANDLED_STATUSES.has('recruiter_call')).toBe(true);
    expect(HANDLED_STATUSES.has('home_assignment')).toBe(true);
  });
});

describe('interview format', () => {
  it('has exactly the five values, "לא ידוע" last', () => {
    expect(INTERVIEW_FORMATS).toEqual(['zoom', 'teams', 'meet', 'frontal', 'unknown']);
    expect(INTERVIEW_FORMAT_LABELS).toEqual({
      zoom: 'Zoom',
      teams: 'Teams',
      meet: 'Google Meet',
      frontal: 'פרונטלי',
      unknown: 'לא ידוע',
    });
  });

  it('defaults to "לא ידוע" for entries without it', () => {
    expect(interviewFormatOf({})).toBe('unknown');
    expect(interviewFormatOf({ interviewFormat: 'teams' })).toBe('teams');
  });
});

describe('status history', () => {
  const at = (day: number, hour = 10) => `2026-11-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00.000Z`;

  it('records each new status as a dated step, and a repeated status only once', () => {
    let entry = withStatus(undefined, 'applied', at(1));
    expect(entry).toMatchObject({ status: 'applied', appliedAt: at(1), history: [{ status: 'applied', at: at(1) }] });
    entry = withStatus(entry, 'recruiter_call', at(3));
    entry = withStatus(entry, 'recruiter_call', at(4));
    entry = withStatus(entry, 'interview_video', at(6));
    expect(entry.history).toEqual([
      { status: 'applied', at: at(1) },
      { status: 'recruiter_call', at: at(3) },
      { status: 'interview_video', at: at(6) },
    ]);
    expect(entry.appliedAt).toBe(at(1));
  });

  it('leaves "נצפה" out: it is set automatically when a posting is opened', () => {
    const viewed = withStatus(undefined, 'viewed', at(1));
    expect(viewed.history).toBeUndefined();
    expect(withStatus(viewed, 'applied', at(2)).history).toEqual([{ status: 'applied', at: at(2) }]);
  });

  it('rebuilds a history for entries saved before it existed, with the later date marked as a guess', () => {
    const old: StatusEntry = { status: 'rejected', appliedAt: at(1), updatedAt: at(9) };
    expect(historyOf(old)).toEqual([
      { status: 'applied', at: at(1) },
      { status: 'rejected', at: at(9), estimated: true },
    ]);
    expect(historyOf({ status: 'applied', appliedAt: at(1), updatedAt: at(2) })).toEqual([{ status: 'applied', at: at(1) }]);
    expect(historyOf({ status: 'saved', updatedAt: at(2) })).toEqual([{ status: 'saved', at: at(2), estimated: true }]);
    expect(historyOf({ status: 'viewed', updatedAt: at(2) })).toEqual([]);
    // The first new status keeps the rebuilt steps before it.
    expect(withStatus(old, 'offer', at(10)).history).toEqual([...historyOf(old), { status: 'offer', at: at(10) }]);
  });

  it('follows the application date ("תאריך הגשה") and catches up when an old tab changed the status', () => {
    const entry: StatusEntry = {
      status: 'interview_video',
      appliedAt: at(2),
      updatedAt: at(8),
      history: [
        { status: 'applied', at: at(1) },
        { status: 'recruiter_call', at: at(4) },
      ],
    };
    expect(historyOf(entry)).toEqual([
      { status: 'applied', at: at(2) },
      { status: 'recruiter_call', at: at(4) },
      { status: 'interview_video', at: at(8), estimated: true },
    ]);
  });

  it('fixes a step date within its neighbours, and moving "הגשתי" moves the application date', () => {
    const entry = withStatus(withStatus(withStatus(undefined, 'applied', at(1)), 'recruiter_call', at(5)), 'interview_video', at(9));
    const patch = withStepDate(entry, 1, '2026-11-03');
    expect(patch.history?.[1]).toEqual({ status: 'recruiter_call', at: new Date('2026-11-03T12:00:00').toISOString() });
    // A date after the next step is held at the next step.
    expect(withStepDate(entry, 1, '2026-11-20').history?.[1]?.at).toBe(at(9));
    expect(withStepDate(entry, 0, '2026-10-30')).toMatchObject({ appliedAt: new Date('2026-10-30T12:00:00').toISOString() });
    expect(withStepDate(entry, 7, '2026-11-03')).toEqual({});
    expect(withStepDate(entry, 1, 'nonsense')).toEqual({});
  });

  it('removes a step picked by mistake, but never the current status', () => {
    let entry = withStatus(undefined, 'applied', at(1));
    entry = withStatus(entry, 'interview_frontal', at(2)); // a mis-tap
    entry = withStatus(entry, 'applied', at(2, 11)); // put back
    entry = { ...entry, ...withoutStep(entry, 1) };
    expect(historyOf(entry)).toEqual([{ status: 'applied', at: at(1) }]); // "applied, applied" collapses
    expect(withoutStep(entry, 0)).toEqual({});
  });

  it('merges the histories of a job saved under several ids, oldest first', () => {
    const a: StatusEntry = { status: 'applied', appliedAt: at(1), updatedAt: at(1), history: [{ status: 'applied', at: at(1) }] };
    const b: StatusEntry = { status: 'recruiter_call', updatedAt: at(4), history: [{ status: 'recruiter_call', at: at(4) }] };
    expect(mergeHistories([b, a])).toEqual([
      { status: 'applied', at: at(1) },
      { status: 'recruiter_call', at: at(4) },
    ]);
  });
});

describe('JSON import', () => {
  // A backup exactly as the previous version exported it: no new statuses, no interviewFormat.
  const oldExport = JSON.stringify({
    version: 1,
    statuses: {
      'sqlink:123': {
        status: 'interview',
        note: 'ראיון ב-15.9',
        appliedAt: '2026-09-01T09:00:00.000Z',
        updatedAt: '2026-09-10T09:00:00.000Z',
        pinned: true,
        pinnedAt: '2026-09-10T09:00:00.000Z',
        snapshot: { title: 'בודק/ת תוכנה', company: 'SQLink', url: 'https://sqlink.test/123' },
      },
      'manual:abc': {
        status: 'applied',
        appliedAt: '2026-09-20T09:00:00.000Z',
        updatedAt: '2026-09-20T09:00:00.000Z',
        manual: true,
        channel: 'LinkedIn',
        snapshot: { title: 'QA Engineer', company: 'אקמה', url: '' },
      },
    },
    hiddenCompanies: ['חברה מוסתרת'],
    quickChecks: { linkedin: '2026-09-30T08:00:00.000Z' },
    lastVisitAt: '2026-09-30T08:00:00.000Z',
    exportedAt: '2026-10-01T08:00:00.000Z',
    app: 'qa-radar',
  });

  it('still imports a backup from the previous version, unchanged', () => {
    const result = importPersonal(empty(), oldExport);
    const parsed = JSON.parse(oldExport) as PersonalData;
    expect(result.statuses).toEqual(parsed.statuses);
    expect(result.hiddenCompanies).toEqual(['חברה מוסתרת']);
    expect(result.quickChecks).toEqual({ linkedin: '2026-09-30T08:00:00.000Z' });
    expect(interviewFormatOf(result.statuses['sqlink:123']!)).toBe('unknown');
  });

  it('accepts the new statuses and the interview format', () => {
    const json = JSON.stringify({
      app: 'qa-radar',
      statuses: {
        a: { status: 'recruiter_call', updatedAt: '2026-10-10T09:00:00.000Z' },
        b: { status: 'home_assignment', updatedAt: '2026-10-10T09:00:00.000Z', interviewFormat: 'zoom' },
      },
    });
    const result = importPersonal(empty(), json);
    expect(result.statuses.a?.status).toBe('recruiter_call');
    expect(result.statuses.b).toMatchObject({ status: 'home_assignment', interviewFormat: 'zoom' });
  });

  it('drops an interview format it does not know instead of storing it', () => {
    const json = JSON.stringify({
      app: 'qa-radar',
      statuses: { a: { status: 'interview', updatedAt: '2026-10-10T09:00:00.000Z', interviewFormat: 'skype' } },
    });
    expect(importPersonal(empty(), json).statuses.a).toEqual({
      status: 'interview',
      updatedAt: '2026-10-10T09:00:00.000Z',
    });
  });

  it('keeps the end client, and drops one that is not text', () => {
    const json = JSON.stringify({
      app: 'qa-radar',
      statuses: {
        a: { status: 'applied', updatedAt: '2026-10-10T09:00:00.000Z', endClient: ' אקמה ' },
        b: { status: 'applied', updatedAt: '2026-10-10T09:00:00.000Z', endClient: 42 },
      },
    });
    const result = importPersonal(empty(), json);
    expect(result.statuses.a?.endClient).toBe('אקמה');
    expect(result.statuses.b).toEqual({ status: 'applied', updatedAt: '2026-10-10T09:00:00.000Z' });
  });

  it('keeps the status history, dropping steps it cannot read', () => {
    const json = JSON.stringify({
      app: 'qa-radar',
      statuses: {
        a: {
          status: 'interview_video',
          updatedAt: '2026-11-08T09:00:00.000Z',
          history: [
            { status: 'applied', at: '2026-11-01T09:00:00.000Z' },
            { status: 'viewed', at: '2026-11-01T09:30:00.000Z' },
            { status: 'recruiter_call', at: '2026-11-03T09:00:00.000Z', estimated: true, extra: 1 },
            { status: 'recruiter_call', at: '2026-11-04T09:00:00.000Z' },
            { status: 'party', at: '2026-11-05T09:00:00.000Z' },
            { status: 'interview_video', at: 'yesterday' },
            'junk',
            { status: 'interview_video', at: '2026-11-08T09:00:00.000Z' },
          ],
        },
        b: { status: 'applied', updatedAt: '2026-11-08T09:00:00.000Z', history: 'nope' },
      },
    });
    const result = importPersonal(empty(), json);
    expect(result.statuses.a?.history).toEqual([
      { status: 'applied', at: '2026-11-01T09:00:00.000Z' },
      { status: 'recruiter_call', at: '2026-11-03T09:00:00.000Z', estimated: true },
      { status: 'interview_video', at: '2026-11-08T09:00:00.000Z' },
    ]);
    expect(result.statuses.b).toEqual({ status: 'applied', updatedAt: '2026-11-08T09:00:00.000Z' });
  });

  it('a newer entry in the file replaces the one in the browser (how a corrected backup applies)', () => {
    const current = importPersonal(empty(), oldExport);
    const corrected = JSON.stringify({
      app: 'qa-radar',
      statuses: {
        'sqlink:123': {
          ...current.statuses['sqlink:123'],
          status: 'recruiter_call',
          updatedAt: '2026-10-15T09:00:00.000Z',
        },
      },
    });
    expect(importPersonal(current, corrected).statuses['sqlink:123']).toMatchObject({
      status: 'recruiter_call',
      note: 'ראיון ב-15.9',
      pinned: true,
    });
  });
});

describe('two open tabs', () => {
  const at = (day: number) => `2026-10-${String(day).padStart(2, '0')}T10:00:00.000Z`;
  const entry = (status: StatusEntry['status'], day: number): StatusEntry => ({ status, updatedAt: at(day) });
  // Tab A opened with `before`; tab B saved `stored` since; tab A now makes its own change.
  const before: PersonalData = {
    ...empty(),
    statuses: { moveo: entry('applied', 1), ness: entry('saved', 1) },
    hiddenCompanies: ['אקמה'],
  };
  const stored: PersonalData = {
    ...before,
    statuses: { moveo: entry('recruiter_call', 2), ness: entry('saved', 1), shva: entry('applied', 2) },
    hiddenCompanies: ['אקמה', 'חברה ב'],
    quickChecks: { dialog: at(2) },
  };

  it('keeps what the other tab saved when this tab changes a different job', () => {
    const after = { ...before, statuses: { ...before.statuses, ness: entry('applied', 3) } };
    expect(mergePersonalChanges(before, after, stored).statuses).toEqual({
      moveo: entry('recruiter_call', 2), // the recruiter call from tab B survives
      ness: entry('applied', 3),
      shva: entry('applied', 2),
    });
  });

  it('this tab’s own change to the same job wins, and a cleared status stays cleared', () => {
    const changed = { ...before, statuses: { ...before.statuses, moveo: entry('interview_video', 3) } };
    expect(mergePersonalChanges(before, changed, stored).statuses.moveo).toEqual(entry('interview_video', 3));

    const { ness: _cleared, ...rest } = before.statuses;
    const cleared = { ...before, statuses: rest };
    expect(mergePersonalChanges(before, cleared, stored).statuses).toEqual({
      moveo: entry('recruiter_call', 2),
      shva: entry('applied', 2),
    });
  });

  it('merges hidden companies and manual checks the same way', () => {
    const after = { ...before, hiddenCompanies: ['חברה ג'], quickChecks: { sqlink: at(3) } };
    const merged = mergePersonalChanges(before, after, stored);
    expect(merged.hiddenCompanies).toEqual(['חברה ב', 'חברה ג']); // "אקמה" unhidden here, "חברה ב" hidden there
    expect(merged.quickChecks).toEqual({ dialog: at(2), sqlink: at(3) });
  });

  it('keeps the CV another tab saved unless this tab changed it', () => {
    const cv = (day: number, skills: string[]): CvProfile => ({
      skills,
      yearsExperience: 2,
      active: true,
      analyzedAt: at(day),
      updatedAt: at(day),
    });
    const there = { ...stored, cv: cv(2, ['SQL']) };
    const statusOnly = { ...before, statuses: { ...before.statuses, ness: entry('applied', 3) } };
    expect(mergePersonalChanges(before, statusOnly, there).cv).toEqual(cv(2, ['SQL']));
    const newCv = { ...before, cv: cv(3, ['SQL', 'Postman']) };
    expect(mergePersonalChanges(before, newCv, there).cv).toEqual(cv(3, ['SQL', 'Postman']));
    const removed = { ...before, cv: undefined };
    expect(mergePersonalChanges({ ...before, cv: cv(1, ['SQL']) }, removed, there).cv).toBeUndefined();
  });
});

describe('CV profile', () => {
  const at = (day: number) => `2026-11-${String(day).padStart(2, '0')}T10:00:00.000Z`;
  const cv = (day: number, skills: string[]): CvProfile => ({
    skills,
    yearsExperience: 2,
    active: true,
    fileName: 'cv.pdf',
    analyzedAt: at(day),
    updatedAt: at(day),
  });

  it('reads what this version can use and drops the rest', () => {
    expect(sanitizeCv(undefined)).toBeUndefined();
    expect(sanitizeCv({ skills: 'SQL', analyzedAt: at(1), updatedAt: at(1) })).toBeUndefined();
    expect(
      sanitizeCv({ skills: ['SQL', 'SQL', '', 7, 'Postman'], yearsExperience: 99, analyzedAt: at(1), updatedAt: at(1), text: 'the whole CV' }),
    ).toEqual({ skills: ['SQL', 'Postman'], yearsExperience: 50, active: true, analyzedAt: at(1), updatedAt: at(1) });
  });

  it('travels with the JSON backup; the newer copy wins', () => {
    const backup = (data: PersonalData) => JSON.stringify({ ...data, app: 'qa-radar' });
    const mine = { ...empty(), cv: cv(10, ['SQL']) };
    expect(importPersonal(mine, backup({ ...empty(), cv: cv(12, ['SQL', 'Postman']) })).cv?.skills).toEqual(['SQL', 'Postman']);
    expect(importPersonal(mine, backup({ ...empty(), cv: cv(5, ['Python']) })).cv?.skills).toEqual(['SQL']);
    expect(importPersonal(empty(), backup({ ...empty(), cv: cv(5, ['Python']) })).cv?.skills).toEqual(['Python']);
    expect(importPersonal(mine, backup(empty())).cv?.skills).toEqual(['SQL']); // an older backup without a CV
  });
});

describe('"הסדר שלי" position', () => {
  const at = '2026-11-18T10:00:00.000Z';
  const placed: StatusEntry = { status: 'applied', updatedAt: '2026-11-10T10:00:00.000Z', order: 2048 };

  it('a new status clears it (the entry starts at the top of its new group); the same status keeps it', () => {
    expect(withStatus(placed, 'recruiter_call', at).order).toBeUndefined();
    expect(withStatus(placed, 'applied', at).order).toBe(2048);
  });

  it('travels with the JSON backup; a value that is not a number is dropped', () => {
    const backup = (order: unknown) =>
      JSON.stringify({ app: 'qa-radar', statuses: { x: { ...placed, order } } });
    expect(importPersonal(empty(), backup(1536)).statuses.x!.order).toBe(1536);
    expect(importPersonal(empty(), backup('first')).statuses.x).not.toHaveProperty('order');
  });
});
