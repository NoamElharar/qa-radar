import { describe, expect, it } from 'vitest';
import { adamtotalSiteAdapter, parseAdamtotalPage } from '../src/adapters/adamtotal.ts';
import { ajaxLoadMoreAdapter, readAlmQuery } from '../src/adapters/ajax-load-more.ts';
import { mapComeet } from '../src/adapters/comeet.ts';
import { embeddedJsonAdapter, getPath, parseEmbeddedJson } from '../src/adapters/embedded-json.ts';
import { htmlAdapter, htmlOptionsSchema, parseHtmlJobs } from '../src/adapters/html.ts';
import { extractBundleRecords, findScript, parseJsBundle } from '../src/adapters/js-bundle.ts';
import { loadConfig, type SourceConfig } from '../src/config.ts';
import type { PoliteClient } from '../src/http.ts';
import { mapMax, mapNess } from '../src/adapters/json-sites.ts';
import { parseRss } from '../src/adapters/rss.ts';
import { parseOzCards, wpmlAjaxAdapter } from '../src/adapters/wpml-ajax.ts';
import { mapWpPosts } from '../src/adapters/wp-rest.ts';
import { createClassifier } from '../src/pipeline/classify.ts';
import { extractEndClient, normalizeJobs } from '../src/pipeline/normalize.ts';

// TEST FIXTURES: small synthetic snippets that mirror each site's real markup (structure copied,
// content invented). No real personal data. Real-page fixtures are planned for Phase 2.

describe('html adapter (selector-driven)', () => {
  it('parses SQLink-style boxes: id from attribute, link, description from several blocks', () => {
    const html = `
      <div id="22074" class="boxInput"><a href="/career/db/qa/qa-digital/"><h3 class="positionTitle">לחברה פיננסית דרוש/ה QA</h3></a>
        <div class="text">דרוש/ה איש/ת QA לארגון פיננסי.</div><div class="hiddenDiv"><div class="jobText">שנת ניסיון בבדיקות Web</div></div></div>
      <div id="22075" class="boxInput"><a href="/career/db/qa/x/"><h3 class="positionTitle">QA Automation</h3></a></div>`;
    const options = htmlOptionsSchema.parse({
      url: 'https://www.sqlink.com/career/db/qa/',
      item: 'div.boxInput',
      title: 'h3.positionTitle',
      link: { selector: 'a', attr: 'href' },
      id: { selector: ':self', attr: 'id' },
      description: '.text, .jobText',
    });
    const jobs = parseHtmlJobs(html, options.url, options);
    expect(jobs).toHaveLength(2);
    expect(jobs[0]).toMatchObject({
      sourceJobId: '22074',
      url: 'https://www.sqlink.com/career/db/qa/qa-digital/',
      title: 'לחברה פיננסית דרוש/ה QA',
    });
    expect(jobs[0]!.description).toContain('שנת ניסיון');
  });

  it('extracts the job URL from a share link and cleans a "label: value" location (Tesnet)', () => {
    const html = `<div class="item-wrap"><div class="item"><h3 class="title">דרוש/ה בודק/ת תוכנה</h3>
      <div class="locations"> איזור: גוש דן </div><div class="description">ניסיון בבדיקות API</div>
      <ul class="share"><li><a href="https://www.facebook.com/sharer/sharer.php?u=https://tesnet-group.com/job/%d7%91%d7%95%d7%93%d7%a7/"></a></li></ul></div></div>`;
    const options = htmlOptionsSchema.parse({
      url: 'https://tesnet-group.com/job/',
      item: 'div.item-wrap',
      title: 'h3.title',
      link: { selector: 'a[href*="sharer.php"]', attr: 'href', regex: '[?&]u=([^&]+)' },
      location: { selector: '.locations', regex: '(?:איזור|אזור)\\s*:?\\s*(.+)' },
      description: '.description',
    });
    const [job] = parseHtmlJobs(html, options.url, options);
    expect(job).toMatchObject({
      url: 'https://tesnet-group.com/job/%d7%91%d7%95%d7%93%d7%a7/',
      location: 'גוש דן',
    });
  });

  it('builds URLs from ids, strips hidden labels and skips non-job sections', () => {
    const html = `
      <div class="job_item" data-order_id="15466"><button class="archive-job_item-title">בודק/ת תוכנה</button>
        <p class="career_location"><span class="hidden_span1">מיקום</span>השרון</p></div>
      <section id="s1"><h2>מדיניות הפרטיות למועמדים</h2></section>`;
    const iec = htmlOptionsSchema.parse({
      url: 'https://careers.iec.co.il/',
      item: 'div.job_item',
      title: '.archive-job_item-title',
      id: { selector: ':self', attr: 'data-order_id' },
      urlTemplate: 'https://careers.iec.co.il/order/{id}/',
      location: { selector: '.career_location', remove: '.hidden_span1' },
    });
    expect(parseHtmlJobs(html, iec.url, iec)[0]).toMatchObject({
      sourceJobId: '15466',
      url: 'https://careers.iec.co.il/order/15466/',
      location: 'השרון',
    });
    const mataf = htmlOptionsSchema.parse({
      url: 'https://bank.test/jobs',
      item: 'section',
      title: 'h2',
      skipTitle: 'מדיניות',
    });
    expect(parseHtmlJobs(html, mataf.url, mataf)).toEqual([]);
  });

  it('reads an id from the link with a regex (Yael)', () => {
    const html = `<div class="job_item"><h3 class="job_title">בודק/ת תוכנה (QA)</h3>
      <button class="share_link" data-copy="https://yaelgroup.com/jobs/order/25685/"></button></div>`;
    const options = htmlOptionsSchema.parse({
      url: 'https://yaelgroup.com/jobs/',
      item: 'div.job_item',
      title: 'h3.job_title',
      link: { selector: 'button.share_link', attr: 'data-copy' },
      id: { from: 'link', regex: '/order/(\\d+)' },
    });
    expect(parseHtmlJobs(html, options.url, options)[0]?.sourceJobId).toBe('25685');
  });

  it('keeps only matching locations on a global careers page (Mobileye)', () => {
    const card = (title: string, office: string) =>
      `<div class="jobItem"><a href="/jobs/x/${title.length}"></a><p class="jobTitle">${title}</p>
        <div class="tagsWrapper"><div class="tagItem"><p>${office}</p></div></div></div>`;
    const html = [
      card('Test Automation Engineer', 'Jerusalem'),
      card('Automation Testing Engineer', 'Beijing'),
      card('System Validation Engineer', 'Petah Tikva'),
    ].join('');
    const options = htmlOptionsSchema.parse({
      url: 'https://mobileye.test/jobs',
      item: 'div.jobItem',
      title: 'p.jobTitle',
      location: '.tagsWrapper .tagItem',
      keepLocation: 'Jerusalem|Petah Tikva',
    });
    expect(parseHtmlJobs(html, options.url, options).map((j) => j.location)).toEqual([
      'Jerusalem',
      'Petah Tikva',
    ]);
  });

  it('marks jobs filed under a QA category on all-professions pages (Horizontech)', () => {
    const job = (category: string, title: string, id: string) =>
      `<div class="job-container"><div class="job-category">${category}</div><div class="job-ID">${id}</div>
        <div class="job-title">${title}</div><div class="job-link"><a href="/job/?c=${id}">more</a></div></div>`;
    const html = [
      job('בדיקות ואוטומציה', 'Senior Automation & Full-Stack Engineer', '1'),
      job('מערכות מידע', 'איש/ת סיסטם ואוטומציה', '2'),
    ].join('');
    const options = htmlOptionsSchema.parse({
      url: 'https://horizon.test/careers/',
      item: 'div.job-container',
      title: '.job-title',
      link: { selector: '.job-link a', attr: 'href' },
      id: '.job-ID',
      qaCategory: { selector: '.job-category', match: 'בדיקות' },
    });
    const jobs = parseHtmlJobs(html, options.url, options);
    expect(jobs.map((j) => [j.sourceJobId, j.categoryQa])).toEqual([
      ['1', true],
      ['2', undefined],
    ]);

    // The per-job category lets an ambiguous title through, but only in that category.
    const source = { id: 'horizon', name: 'Horizon', type: 'agency', categoryQa: false, homepage: options.url } as SourceConfig;
    const kept = normalizeJobs(jobs, source, createClassifier(loadConfig()), new Date()).kept;
    expect(kept.map((j) => j.title)).toEqual(['Senior Automation & Full-Stack Engineer']);
  });

  it('splits an article into jobs by heading (Reshet 13)', () => {
    const html = `<article><div class="text">
      <div><h2>בודק/ת תוכנה (QA)</h2></div><div><p>בדיקות ידניות למערכות דיגיטל</p></div><div><p>ניסיון של שנה</p></div>
      <div><h2>מנהל/ת פרויקטים</h2></div><div><p>ניהול פרויקטים</p></div></div></article>`;
    const options = htmlOptionsSchema.parse({
      url: 'https://13tv.test/jobs/',
      headings: 'article h2',
    });
    const jobs = parseHtmlJobs(html, options.url, options);
    expect(jobs.map((j) => j.title)).toEqual(['בודק/ת תוכנה (QA)', 'מנהל/ת פרויקטים']);
    expect(jobs[0]!.description).toBe('בדיקות ידניות למערכות דיגיטל\nניסיון של שנה');
  });

  it('rejects incomplete configs', () => {
    expect(() => htmlOptionsSchema.parse({ url: 'https://x.test/' })).toThrow();
  });

  it('reports a page with zero job items as an error (block page / layout change) unless allowEmpty', async () => {
    const source = (extra: Record<string, unknown>) =>
      ({
        id: 'x',
        options: { url: 'https://x.test/jobs', item: '.job', title: 'h3', ...extra },
      }) as unknown as SourceConfig;
    const ctx = (s: SourceConfig) => ({
      source: s,
      http: {
        text: async () => '<html><body>Access denied</body></html>',
      } as unknown as PoliteClient,
      log: () => {},
      isQaCandidate: () => true,
    });
    await expect(htmlAdapter(ctx(source({})))).rejects.toThrow(/no job items matched/);
    await expect(htmlAdapter(ctx(source({ allowEmpty: true })))).resolves.toEqual([]);
  });

  it('pages by row offset and stops when a page adds nothing new (SuccessFactors, QualityAI)', async () => {
    // 3 jobs, 2 per page; past the end the site repeats its last page.
    const rows = ['24295 - Manual QA Engineer', '24334 - System Test Automation', '24364 - DevOps Engineer'];
    const requested: string[] = [];
    const page = (offset: number) =>
      rows
        .slice(Math.min(offset, 2), Math.min(offset, 2) + 2)
        .map((t) => `<tr class="data-row"><td><a class="jobTitle-link" href="/job/${t.slice(0, 5)}/">${t}</a></td></tr>`)
        .join('');
    const jobs = await htmlAdapter({
      source: {
        id: 'x',
        options: {
          url: 'https://careers.x.test/search/?q=&startrow=0',
          item: 'tr.data-row',
          title: 'a.jobTitle-link',
          link: { selector: 'a.jobTitle-link', attr: 'href' },
          pagination: { param: 'startrow', start: 0, step: 2, max: 10 },
        },
      } as unknown as SourceConfig,
      http: {
        text: async (url: string) => {
          requested.push(new URL(url).searchParams.get('startrow')!);
          return `<table>${page(Number(new URL(url).searchParams.get('startrow')))}</table>`;
        },
      } as unknown as PoliteClient,
      log: () => {},
      isQaCandidate: () => true,
    });
    expect(requested).toEqual(['0', '2', '4']);
    expect(jobs.map((j) => j.title)).toEqual(rows);
  });
});

describe('embedded JSON adapter', () => {
  it('pages through a row-offset API and stops at its total (UR Talent)', async () => {
    const all = Array.from({ length: 12 }, (_, i) => ({
      jobId: 2700 + i,
      jobTitle: `Job ${i}`,
      country: 'Israel',
      dateOpened: 1795651200000,
      applyUrl: `https://app.ismartrecruit.test/jobDescription?x=${i}`,
    }));
    const requested: string[] = [];
    const jobs = await embeddedJsonAdapter({
      source: {
        id: 'x',
        options: {
          url: 'https://agency.test/filterjobs?format=json&country%5B%5D=Israel',
          api: true,
          path: 'jobs',
          pagination: { param: 'row', start: 0, step: 5, max: 40, total: 'count' },
          fields: { id: 'jobId', title: 'jobTitle', url: 'applyUrl', country: 'country', postedAt: 'dateOpened' },
        },
      } as unknown as SourceConfig,
      http: {
        text: async (url: string) => {
          const u = new URL(url);
          expect(u.searchParams.getAll('country[]')).toEqual(['Israel']); // the filter survives paging
          const row = Number(u.searchParams.get('row'));
          requested.push(String(row));
          return JSON.stringify({ count: all.length, jobs: all.slice(row, row + 5) });
        },
      } as unknown as PoliteClient,
      log: () => {},
      isQaCandidate: () => true,
    });
    // 12 items, 5 per page: three requests, and none for the empty fourth page.
    expect(requested).toEqual(['0', '5', '10']);
    expect(jobs).toHaveLength(12);
    expect(jobs[0]).toMatchObject({ sourceJobId: '2700', postedAt: '1795651200000', country: 'Israel' });
  });

  it('stops paging when a page adds nothing new (an API that ignores the parameter)', async () => {
    let calls = 0;
    const jobs = await embeddedJsonAdapter({
      source: {
        id: 'x',
        options: {
          url: 'https://agency.test/jobs',
          api: true,
          pagination: { param: 'page', start: 1, max: 10 },
          fields: { id: 'id', title: 'title' },
        },
      } as unknown as SourceConfig,
      http: {
        text: async () => {
          calls++;
          return JSON.stringify([{ id: 1, title: 'QA' }]);
        },
      } as unknown as PoliteClient,
      log: () => {},
      isQaCandidate: () => true,
    });
    expect(calls).toBe(2);
    expect(jobs).toHaveLength(1);
  });

  it('reads __NEXT_DATA__ with array paths (Compie)', () => {
    const data = {
      props: {
        pageProps: {
          jobs: [
            {
              jobNumber: 1795,
              title: 'QA',
              published_at: '2026-08-13T13:19:42.311Z',
              uWillDo: [{ description: 'בדיקות' }, { description: 'API' }],
            },
          ],
        },
      },
    };
    const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(data)}</script>`;
    const jobs = parseEmbeddedJson(html, {
      url: 'https://compie.test/',
      nextData: true,
      path: 'props.pageProps.jobs',
      fields: {
        id: 'jobNumber',
        title: 'title',
        postedAt: 'published_at',
        description: ['uWillDo[].description'],
      },
    });
    expect(jobs[0]).toMatchObject({ sourceJobId: '1795', title: 'QA', description: 'בדיקות\nAPI' });
  });

  it('reads a `var x = [...]` script with a regex (Noga)', () => {
    const html = `<script> var openJobs = [{"url":"https://noga.test/jobs/jb-56/","title":"QA","location":"חיפה","jobCode":"JB-56"}]; </script>`;
    const jobs = parseEmbeddedJson(html, {
      url: 'https://noga.test/jobs/',
      nextData: false,
      pattern: 'var openJobs = (\\[[\\s\\S]*?\\]);',
      fields: { id: 'jobCode', title: 'title', url: 'url', location: 'location' },
    });
    expect(jobs[0]).toMatchObject({
      sourceJobId: 'JB-56',
      url: 'https://noga.test/jobs/jb-56/',
      location: 'חיפה',
    });
  });

  it('reads a CMS content API: finds the list by key and builds URLs from item fields (xnes)', () => {
    const page = {
      body: {
        columns: [
          {
            entries: [
              { hero: 'x' },
              {
                jobsBank: [
                  {
                    id: 11225,
                    name: 'qa-engineer-1423',
                    title: 'בודק.ת תוכנה',
                    jobDescription: ['בדיקות ידניות', 'API'],
                  },
                ],
              },
            ],
          },
        ],
      },
    };
    const jobs = parseEmbeddedJson(JSON.stringify(page), {
      url: 'https://xnes.test/api/v1/page?route=/jobs/',
      api: true,
      findKey: 'jobsBank',
      urlTemplate: 'https://xnes.test/jobs/{name}/',
      fields: { id: 'id', title: 'title', description: 'jobDescription[]' },
    });
    expect(jobs).toEqual([
      expect.objectContaining({
        sourceJobId: '11225',
        url: 'https://xnes.test/jobs/qa-engineer-1423/',
        description: 'בדיקות ידניות\nAPI',
      }),
    ]);
  });

  it('passes the country on so jobs abroad are dropped (Ashby board, SciPlay)', () => {
    const board = {
      jobs: [
        { id: 'a', title: 'QA Engineer', address: { postalAddress: { addressCountry: 'Israel' } } },
        { id: 'b', title: 'QA Engineer', address: { postalAddress: { addressCountry: 'Poland' } } },
      ],
    };
    const jobs = parseEmbeddedJson(JSON.stringify(board), {
      url: 'https://api.ashby.test/posting-api/job-board/x',
      api: true,
      path: 'jobs',
      fields: { id: 'id', title: 'title', country: 'address.postalAddress.addressCountry' },
    });
    expect(jobs.map((j) => j.country)).toEqual(['Israel', 'Poland']);
  });

  it('names the problem when a JSON API serves an HTML page', () => {
    expect(() =>
      parseEmbeddedJson('<!DOCTYPE html><html>challenge</html>', {
        url: 'https://x.test/api',
        api: true,
        fields: { title: 'title' },
      }),
    ).toThrow(/HTML page instead of JSON/);
  });

  it('leaves the URL empty when a template field is missing', () => {
    const jobs = parseEmbeddedJson(JSON.stringify([{ title: 'QA' }]), {
      url: 'https://x.test/api',
      api: true,
      urlTemplate: 'https://x.test/jobs/{slug}/',
      fields: { title: 'title' },
    });
    expect(jobs[0]!.url).toBeUndefined();
  });

  it('getPath flattens arrays', () => {
    expect(getPath({ a: [{ b: 1 }, { b: 2 }] }, 'a[].b')).toEqual([1, 2]);
    expect(getPath({ a: null }, 'a.b')).toEqual([]);
  });

  it('fails loudly when the layout changes', () => {
    expect(() =>
      parseEmbeddedJson('<html></html>', {
        url: 'https://x.test/',
        nextData: true,
        fields: { title: 'title' },
      }),
    ).toThrow(/not found/);
  });
});

describe('js-bundle adapter (job list inside an SPA bundle — YouCC)', () => {
  // Mirrors the real minified layout: literal records, factory-built records spread in, a hide-list.
  const bundle = `
    const menu=[{label:"About",href:"/about"}],
      yr=(t,e,n,r,i,a)=>({id:t,category:e,title:n,location:r,summary:i,tags:a}),
      Jae=[yr(52,"QA","Salesforce QA Tester","Israel","Manual Salesforce testing.",["Salesforce","Manual QA"]),
           yr(53,"Cybersecurity","SOC Analyst","Lod","Monitor alerts.",["SIEM"])],
      oN=[{id:12,category:"Software Engineering",title:"Full Stack Team Lead",location:"Herzliya",summary:"Lead a team.",remote:!0},
          {id:42,number:"20301",category:"QA",title:\`Manual QA Tester\`,location:"Modiin",summary:"Test core systems.",tags:["SQL"]},
          ...Jae],
      toe=[12,99],
      gc=oN.filter(t=>!toe.includes(t.id));
    function find(id){return gc.find(e=>String(e.id)===String(id))}`;

  it('reads literal and factory-built records, minus the ids the page hides', () => {
    const { records, hidden } = extractBundleRecords(bundle, ['id', 'title', 'category']);
    expect(hidden).toEqual([12, 99]);
    expect(records.map((r) => r.id)).toEqual([42, 52, 53]);
    expect(records[0]).toMatchObject({ number: '20301', title: 'Manual QA Tester', tags: ['SQL'] });
  });

  it('maps records to jobs with the shared fields and a URL template', () => {
    const jobs = parseJsBundle(bundle, {
      url: 'https://youcc.test/outsourcing',
      keys: ['id', 'title', 'category'],
      fields: { id: 'id', title: 'title', location: 'location', description: ['category', 'summary', 'tags[]'] },
      urlTemplate: 'https://youcc.test/careers/{id}',
    });
    expect(jobs[1]).toMatchObject({
      sourceJobId: '52',
      url: 'https://youcc.test/careers/52',
      title: 'Salesforce QA Tester',
      location: 'Israel',
      description: 'QA\nManual Salesforce testing.\nSalesforce\nManual QA',
    });
  });

  it('reads `!0` / `!1` as booleans (minified true / false)', () => {
    const { records } = extractBundleRecords('const x=[{id:1,title:"QA",open:!0,closed:!1}];', ['id', 'title']);
    expect(records[0]).toMatchObject({ open: true, closed: false });
  });

  it('fails loudly when the page filters its list by a rule it cannot read', () => {
    const code = 'const jobs=[{id:1,title:"QA"}],live=jobs.filter(j=>j.open);';
    expect(() => extractBundleRecords(code, ['id', 'title'])).toThrow(/jobs\.filter/);
  });

  it('fails loudly when no record has the keys', () => {
    expect(() => extractBundleRecords('const x=[{a:1}];', ['id', 'title'])).toThrow(/no job list/);
  });

  it('finds the bundle script and resolves it against the page', () => {
    const html =
      '<script async src="https://cdn.test/widget.js"></script><script type="module" crossorigin src="/assets/index-BoAjEvcg.js"></script>';
    expect(findScript(html, '/assets/index-[\\w-]+\\.js', 'https://youcc.test/outsourcing')).toBe(
      'https://youcc.test/assets/index-BoAjEvcg.js',
    );
    expect(findScript('<p>no scripts</p>', 'index', 'https://youcc.test/')).toBeUndefined();
  });
});

describe('platform mappers', () => {
  it('RSS items (WordPress feed)', () => {
    const xml = `<?xml version="1.0"?><rss><channel><item><title>בודק/ת תוכנה</title><link>https://aman.test/careers/qa/x/</link>
      <pubDate>Sun, 16 Nov 2025 10:09:22 +0000</pubDate><guid>https://aman.test/?p=123</guid>
      <content:encoded><![CDATA[<p>ניסיון בבדיקות</p>]]></content:encoded></item></channel></rss>`;
    expect(parseRss(xml)[0]).toMatchObject({
      sourceJobId: '123',
      title: 'בודק/ת תוכנה',
      postedAt: 'Sun, 16 Nov 2025 10:09:22 +0000',
    });
  });

  it('Comeet positions keep the country so foreign jobs can be dropped', () => {
    const [job] = mapComeet([
      {
        uid: 'DC.A67',
        name: 'QA Automation Engineer',
        company_name: 'Commit',
        location: { city: 'Petah Tikva', country: 'IL' },
        url_comeet_hosted_page: 'https://www.comeet.com/jobs/x/DC.A67',
        details: [{ name: 'Description', value: '<p>C#</p>' }],
      },
    ]);
    expect(job).toMatchObject({
      sourceJobId: 'DC.A67',
      country: 'IL',
      location: 'Petah Tikva',
      company: 'Commit',
    });
  });

  it('WordPress REST posts', () => {
    const [job] = mapWpPosts([
      {
        id: 5753,
        date_gmt: '2026-08-26T08:45:34',
        link: 'https://masav.test/position/x/',
        title: { rendered: 'בודק תוכנה &#8211; Python' },
      },
    ]);
    expect(job).toMatchObject({ sourceJobId: '5753', postedAt: '2026-08-26T08:45:34Z' });
  });

  it('NESS items never copy recruiter contact details', () => {
    const [job] = mapNess(
      [
        {
          index: '42814',
          title: 'בודק/ת תוכנה',
          posLocation: 'אזור המרכז',
          posDescription: 'API',
          rakazEmail: 'someone@example.test',
        } as never,
      ],
      'https://ness.test/careers/',
    );
    expect(JSON.stringify(job)).not.toContain('example.test');
    expect(job).toMatchObject({ sourceJobId: '42814', url: 'https://ness.test/careers/#42814' });
  });

  it('MAX lobby pages strip tracking params', () => {
    const { jobs, isLast } = mapMax({
      result: {
        categories: [
          {
            pages: {
              isLast: true,
              pages: [
                { title: 'QA', linkUrl: 'https://www.max.co.il/jobs/pages/qa?SourceGA=jobs-lobby' },
              ],
            },
          },
        ],
      },
    });
    expect(isLast).toBe(true);
    expect(jobs[0]).toMatchObject({
      url: 'https://www.max.co.il/jobs/pages/qa',
      sourceJobId: 'qa',
    });
  });

  it('adamtotal job cards', () => {
    const html = `<article class="job-card" data-job-id="198801" data-job-title="QA Engineer &amp; Production Support">
      <div class="job-meta"><span>מס' משרה: 198801</span><span>גוש דן | </span></div><p class="job-snippet">בודק/ת תוכנה</p>
      <a class="btn-details job-detail-link" href="/Jobs/JobDetails?token=abc"></a></article>`;
    expect(
      parseAdamtotalPage(html, 'https://career.adamtotal.co.il/Home/Index?token=t')[0],
    ).toMatchObject({
      sourceJobId: '198801',
      title: 'QA Engineer & Production Support',
      location: 'גוש דן',
      url: 'https://career.adamtotal.co.il/Jobs/JobDetails?token=abc',
    });
  });

  it('adamtotal keyword searches: one request per term, results merged by job id (Harel)', async () => {
    const card = (id: string, title: string) =>
      `<article class="job-card" data-job-id="${id}" data-job-title="${title}"></article>`;
    const pages: Record<string, string> = {
      QA: card('1', 'QA') + card('2', 'בודק/ת QA'),
      בודק: card('2', 'בודק/ת QA'),
    };
    const requested: string[] = [];
    const jobs = await adamtotalSiteAdapter({
      source: {
        id: 'harel',
        options: {
          baseUrl: 'https://career.adam.test',
          token: 't',
          searches: ['QA', 'בודק', 'בדיקות'],
        },
      } as unknown as SourceConfig,
      http: {
        text: async (url: string) => {
          const search = new URL(url).searchParams.get('search') ?? '';
          requested.push(search);
          return pages[search] ?? '<html></html>';
        },
      } as unknown as PoliteClient,
      log: () => {},
      isQaCandidate: () => true,
    });
    expect(requested).toEqual(['QA', 'בודק', 'בדיקות']);
    expect(jobs.map((j) => j.sourceJobId)).toEqual(['1', '2']);
  });

});

describe('extractEndClient', () => {
  it.each([
    ['לחברה פיננסית דרוש/ה QA לצוות דיגיטל', 'חברה פיננסית'],
    ['דרוש/ה מהנדס/ת עומסים לארגון פיננסי', 'ארגון פיננסי'],
    ['QA לגוף ממשלתי היושב בירושלים', 'גוף ממשלתי'],
    ['לחברה מובילה במרכז בתחום האבטחה דרוש/ה QA Engineer', 'חברה מובילה'],
    ['Low Level Automation Lead בחברת סטארט-אפ בתחום הסייבר', 'חברת סטארט-אפ בתחום הסייבר'],
    ['QA Engineer', undefined],
  ])('%s → %s', (title, expected) => {
    expect(extractEndClient(title)).toBe(expected);
  });
});

describe('OZ Software (WPML admin-ajax)', () => {
  // Synthetic fragment mirroring the real card markup: categories ride on the CSS classes.
  const card = (id: string, title: string, loc: string, classes: string) =>
    `<div class="col-md-6 career-teaser float-start ${classes}"><div class="wrapper"><div class="item-header">
      <a href="https://oz.test/he/career/jb-${id}/"><h2>${title}</h2><div class="location">${loc}</div></a></div>
      <div class="item-body"><div class="excerpt">תיאור קצר</div></div></div></div>`;
  const fragment = [
    card('239', 'בודק/ת QA ואוטומציה', 'תל אביב', 'software-qa automation תל_אביב'),
    card('148%e2%80%8e', 'מפתח/ת אוטומציה מנוסה', 'פתח תקווה', 'automation software-qa פתח_תקווה'),
    card('77', 'מפתח/ת Java', 'לוד', 'java backend-development לוד'),
  ].join('');

  it('parses cards: id from the link, location, and categories as description words', () => {
    const jobs = parseOzCards(fragment);
    expect(jobs).toHaveLength(3);
    expect(jobs[0]).toMatchObject({
      sourceJobId: '239',
      title: 'בודק/ת QA ואוטומציה',
      location: 'תל אביב',
      url: 'https://oz.test/he/career/jb-239/',
    });
    expect(jobs[0]!.description).toContain('software qa');
    expect(jobs[1]).toMatchObject({ sourceJobId: '148' }); // the invisible direction mark in the URL is ignored
  });

  const run = (payload: unknown, seen: { url?: string; cookie?: string } = {}) =>
    wpmlAjaxAdapter({
      source: {
        id: 'oz',
        options: { ajaxUrl: 'https://oz.test/wp-admin/admin-ajax.php', pageId: 3090 },
      } as unknown as SourceConfig,
      http: {
        json: async (url: string, init?: { headers?: Record<string, string> }) => {
          seen.url = url;
          seen.cookie = init?.headers?.cookie;
          return payload;
        },
      } as unknown as PoliteClient,
      log: () => {},
      isQaCandidate: () => true,
    });

  it('asks for everything in one request, with the Hebrew WPML cookie', async () => {
    const seen: { url?: string; cookie?: string } = {};
    const jobs = await run({ success: true, loaded_posts: fragment, total_count: 3 }, seen);
    expect(jobs).toHaveLength(3);
    expect(seen.cookie).toBe('wp-wpml_current_language=he');
    expect(seen.url).toContain('action=ozs_load_more_posts');
    expect(seen.url).toContain('page_id=3090');
    expect(seen.url).toContain('displaying=0');
  });

  it('fails loudly when the endpoint refuses, the markup changes, or nothing comes back', async () => {
    await expect(run({ success: false })).rejects.toThrow(/success=false/);
    await expect(run({ success: true, loaded_posts: fragment, total_count: 66 })).rejects.toThrow(
      /parsed 3 of 66/,
    );
    await expect(run({ success: true, loaded_posts: '<div></div>' })).rejects.toThrow(/no jobs/);
  });
});

describe('Log-On (Ajax Load More)', () => {
  // Synthetic markup mirroring the real search page and admin-ajax pages (structure copied, content invented).
  const page = `<div class="ajax-load-more-wrap"><div class="alm-listing alm-ajax" data-post-type="job"
    data-meta-key="openning_date" data-post-in="11,12,13" data-post-not-in="99" data-order="DESC"
    data-orderby="meta_value" data-posts-per-page="2" data-theme-repeater="jobs-repeater-v2.php"></div></div>`;
  const job = (id: string, title: string, area: string, place: string) =>
    `<div class="job"> <h2 class="job-name">${title}</h2> <ul class="info">
      <li><span><i class="fa fa-anchor"></i>תחום: </span>${area}</li>
      <li><span><i class="fa fa-history"></i>שנות נסיון: </span>2+</li>
      <li><span><i class="fa fa-map-marker"></i>מיקום: </span>${place}</li></ul>
      <div class="desc"><div class="title">תיאור משרה:</div><div class="text"><p>בדיקות למערכת ליבה.</p></div></div>
      <div class="list"><div class="title">דרישות משרה:</div><ul><li>ניסיון ב-SQL</li></ul></div>
      <div class="job-footer clearfix"><div class="buttons-container clearfix">
        <button type="button" class="button-lo send-your-cv" data-job-id="${id}" data-job-area-id="96">שלח/י קו"ח</button></div>
        <div class="social-links clearfix">
          <a class="whatsapp" href="https://api.whatsapp.com/send?text=https://logon.test/job/job-${id}/"></a>
          <a class="linkedin" href="https://www.linkedin.com/shareArticle?mini=true&url=https://logon.test/job/job-${id}/&title=x"></a>
        </div></div></div>`;
  const pages = [
    job('11', 'דרוש/ה בודק/ת QA לארגון פיננסי', 'QA ואוטומציה', 'מרכז') +
      job('12', 'דרוש/ה בודק/ת QA Automation בתחום AI', 'AI ופיתוח מודלים', 'חיפה'),
    job('13', 'דרוש/ה בודק/ת תוכנה ידני/ת', 'QA ואוטומציה', 'ירושלים'),
  ];
  const logon = () => {
    const real = loadConfig().sources.find((s) => s.id === 'logon')!;
    return { ...real, options: { ...real.options, url: 'https://logon.test/search/?areas=568' } } as SourceConfig;
  };
  const run = (answer: (page: number) => unknown, requested: string[] = [], text = page) =>
    ajaxLoadMoreAdapter({
      source: logon(),
      http: {
        text: async (url: string) => {
          requested.push(url);
          return text;
        },
        json: async (url: string) => {
          requested.push(url);
          return answer(Number(new URL(url).searchParams.get('page')));
        },
      } as unknown as PoliteClient,
      log: () => {},
      isQaCandidate: () => true,
    });

  it('reads the filtered search from the page: post type, the job ids and the paging', () => {
    expect(readAlmQuery(page)).toMatchObject({
      action: 'alm_get_posts',
      post_type: 'job',
      post__in: '11,12,13',
      post__not_in: '99',
      posts_per_page: '2',
      theme_repeater: 'jobs-repeater-v2.php',
    });
  });

  it('pages through admin-ajax until the reported total, with the configured selectors', async () => {
    const requested: string[] = [];
    const jobs = await run((p) => ({ html: pages[p], meta: { postcount: p ? 1 : 2, totalposts: 3 } }), requested);
    expect(requested).toHaveLength(3); // the search page + two pages of jobs, nothing more
    expect(requested[1]).toContain('https://logon.test/wp-admin/admin-ajax.php?action=alm_get_posts');
    expect(requested[1]).toContain('post__in=11%2C12%2C13');
    expect(jobs.map((j) => [j.sourceJobId, j.url, j.location])).toEqual([
      ['11', 'https://logon.test/job/job-11/', 'מרכז'],
      ['12', 'https://logon.test/job/job-12/', 'חיפה'],
      ['13', 'https://logon.test/job/job-13/', 'ירושלים'],
    ]);
    expect(jobs[0]!.description).toContain('בדיקות למערכת ליבה');
    expect(jobs[0]!.description).toContain('ניסיון ב-SQL');
  });

  it('fails loudly when the page or the job markup changes, or paging stops short', async () => {
    const answer = (p: number) => ({ html: pages[p], meta: { postcount: p ? 1 : 2, totalposts: 3 } });
    await expect(run(answer, [], '<div class="jobs"></div>')).rejects.toThrow(/no Ajax Load More listing/);
    await expect(run(answer, [], page.replace('data-post-in="11,12,13"', ''))).rejects.toThrow(/no job ids/);
    await expect(run(() => ({ html: '<div class="job"></div>', meta: { postcount: 2, totalposts: 3 } }))).rejects.toThrow(
      /parsed 0 of 2/,
    );
    await expect(run((p) => ({ html: p ? '' : pages[0], meta: { postcount: p ? 0 : 2, totalposts: 3 } }))).rejects.toThrow(
      /got 2 of 3/,
    );
    await expect(run(() => ({ error: 'bad' }))).rejects.toThrow(/no HTML/);
  });
});
