#!/usr/bin/env node
/**
 * Acceptance run of the search interface, with a video clip per point.
 *
 * For every point of the acceptance list that is checked in the interface (group "ui") this script performs
 * the point in the real interface with Playwright, checks the expected outcome in the DOM and records a short
 * clip. The client watches the clips; the checks are our regression tests.
 *
 *   node e2e/acceptatie.mjs                               every ui point, against production
 *   node e2e/acceptatie.mjs --only ZI-06                  one point (or several: --only ZI-06,ZI-07)
 *   node e2e/acceptatie.mjs --base http://localhost:5173  another site
 *   node e2e/acceptatie.mjs --list ../network-of-terms/packages/graphql/scenarios/acceptance.json
 *
 * Environment: BASE_URL, ACCEPTANCE_LIST, FFMPEG, and PLAYWRIGHT_FROM: the package.json of a project that has
 * playwright installed (this repository does not depend on it).
 *
 * Output: public/acceptatie/<ID>.mp4 and public/acceptatie/resultaat.json. A run with --only keeps the
 * results of the other points. The exit code is 1 when a point fails.
 *
 * Nothing is written anywhere: the scenarios search, navigate, filter and copy. The feedback widget is
 * neither loaded nor shown, so no feedback or verdict can be sent from here.
 */
import {createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const DEFAULT_BASE = 'https://vlaams-termennetwerk-ui-production-zi7ngv.laravel.cloud';
const DEFAULT_LIST = 'https://network-of-terms-production-59fup0.laravel.cloud/tests/acceptance.json';
const DEFAULT_PLAYWRIGHT = '/Users/sofian/Herd/minbridge/package.json';
const VIEWPORT = {width: 1280, height: 720};
/** How long a caption stands before the step it announces. */
const STEP_MS = 1000;

const args = readArgs();
const BASE = (args.base ?? process.env.BASE_URL ?? DEFAULT_BASE).replace(/\/+$/, '');
const LIST = args.list ?? process.env.ACCEPTANCE_LIST ?? DEFAULT_LIST;
const FFMPEG = process.env.FFMPEG ?? (fs.existsSync('/opt/homebrew/bin/ffmpeg') ? '/opt/homebrew/bin/ffmpeg' : 'ffmpeg');
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'acceptatie');

function readArgs() {
  try {
    return parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exit(2);
  }
}

function parseArgs(argv) {
  const found = {};
  for (let i = 0; i < argv.length; i++) {
    const [name, inline] = argv[i].split('=');
    if (!['--base', '--list', '--only'].includes(name)) {
      throw new Error(`Onbekende optie ${argv[i]}. Gebruik: --base <url> --list <pad of url> --only <ID[,ID]>`);
    }
    const value = inline ?? argv[++i];
    if (!value) {
      throw new Error(`${name} heeft een waarde nodig.`);
    }
    found[name.slice(2)] = name === '--only' ? [...(found.only ?? []), ...value.split(',')] : value;
  }
  return found;
}

// ---- what the recording adds to the page --------------------------------------------------------------------

/**
 * Runs in the page before its own scripts. A Playwright video shows no mouse and says nothing about what
 * happens, so this draws a dot that follows the mouse and pulses on a click, a caption bar, and frames around
 * what a step points at. It lives in a shadow root on <html>, takes no clicks and leaves the page's DOM alone.
 */
function overlay({heading, opening}) {
  if (window.top !== window || window.__acceptatie) {
    return;
  }
  const remembered = (key) => { try { return JSON.parse(sessionStorage.getItem(`acceptatie:${key}`)); } catch { return null; } };
  const remember = (key, value) => { try { sessionStorage.setItem(`acceptatie:${key}`, JSON.stringify(value)); } catch { /* not kept */ } };

  const host = document.createElement('div');
  host.id = 'acceptatie-overlay';
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none';
  const root = host.attachShadow({mode: 'open'});
  root.innerHTML = `<style>
    * { box-sizing: border-box; margin: 0; }
    :host { font-family: "Figtree Variable", Figtree, system-ui, -apple-system, "Segoe UI", sans-serif; }
    .bar { position: absolute; left: 0; right: 0; bottom: 0; padding: 9px 28px 12px; background: rgba(10, 26, 25, .94); color: #fff; border-top: 3px solid #00c8aa; }
    .kop { font-size: 13px; font-weight: 700; letter-spacing: .04em; color: #7fe9d9; }
    .stap { font-size: 19px; font-weight: 500; line-height: 1.3; min-height: 25px; }
    .stap[data-kind]::before { display: inline-block; margin-right: 10px; padding: 1px 10px 2px; border-radius: 99px; font-size: 14px; font-weight: 700; vertical-align: 2px; }
    .stap[data-kind="ok"]::before { content: "Geslaagd"; background: #1f9d55; }
    .stap[data-kind="fail"]::before { content: "Niet geslaagd"; background: #d92d20; }
    .stap[data-kind="ok"], .stap[data-kind="fail"] { font-size: 16.5px; }
    .box { position: absolute; border: 3px solid #e5257a; border-radius: 9px; box-shadow: 0 0 0 5px rgba(229, 37, 122, .22); }
    .cursor { position: absolute; left: -13px; top: -13px; width: 26px; height: 26px; border-radius: 50%; background: rgba(229, 37, 122, .22); border: 3px solid #e5257a; box-shadow: 0 0 0 2px rgba(255, 255, 255, .95), 0 2px 7px rgba(0, 0, 0, .4); transition: transform .38s cubic-bezier(.3, .7, .3, 1); }
    .ripple { position: absolute; width: 26px; height: 26px; margin: -13px 0 0 -13px; border-radius: 50%; border: 3px solid #e5257a; animation: ripple .55s ease-out forwards; }
    @keyframes ripple { to { transform: scale(3.4); opacity: 0; } }
    .tab { position: absolute; left: 110px; top: 34px; width: 1060px; border-radius: 12px; overflow: hidden; background: #fff; box-shadow: 0 18px 60px rgba(0, 0, 0, .45), 0 0 0 1px rgba(0, 0, 0, .2); }
    .tab figcaption { display: flex; gap: 12px; align-items: center; padding: 9px 16px; background: #e8eaed; color: #202124; font-size: 14px; }
    .tab figcaption b { padding: 2px 10px; border-radius: 99px; background: #e5257a; color: #fff; font-size: 12px; }
    .tab figcaption span { flex: 1; padding: 4px 12px; border-radius: 99px; background: #fff; font-family: ui-monospace, Menlo, monospace; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .tab img { display: block; width: 100%; }
    [hidden] { display: none !important; }
  </style>
  <div class="boxes"></div>
  <figure class="tab" hidden><figcaption><b>Nieuw tabblad</b><span></span></figcaption><img alt=""></figure>
  <div class="bar"><p class="kop"></p><p class="stap"></p></div>
  <i class="cursor" hidden></i>`;
  const $ = selector => root.querySelector(selector);
  $('.kop').textContent = heading;

  // The feedback widget is never part of a recording (its script is not loaded either).
  const hide = document.createElement('style');
  hide.textContent = '[data-bbs-feedback] { display: none !important; }';
  const mount = () => {
    if (document.documentElement && !host.isConnected) {
      document.documentElement.append(host, hide);
    }
  };
  mount();
  new MutationObserver(mount).observe(document, {childList: true});
  document.addEventListener('DOMContentLoaded', mount);

  const showStep = (step) => {
    $('.stap').textContent = step?.text ?? '';
    if (step?.kind) {
      $('.stap').dataset.kind = step.kind;
    } else {
      delete $('.stap').dataset.kind;
    }
  };
  const moveCursor = (point) => {
    if (point) {
      $('.cursor').hidden = false;
      $('.cursor').style.transform = `translate(${point.x}px, ${point.y}px)`;
    }
  };
  const pulse = (x, y) => {
    const ripple = document.createElement('i');
    ripple.className = 'ripple';
    ripple.style.left = `${x}px`;
    ripple.style.top = `${y}px`;
    ripple.addEventListener('animationend', () => ripple.remove());
    root.append(ripple);
  };
  // A page that is loaded anew continues where the previous one stopped.
  showStep(remembered('stap') ?? {text: opening});
  moveCursor(remembered('muis'));
  window.addEventListener('mousemove', (event) => {
    const point = {x: event.clientX, y: event.clientY};
    moveCursor(point);
    remember('muis', point);
  }, true);
  window.addEventListener('mousedown', event => pulse(event.clientX, event.clientY), true);

  window.__acceptatie = {
    step(text, kind) {
      remember('stap', {text, kind});
      showStep({text, kind});
    },
    box(rect) {
      const box = document.createElement('div');
      box.className = 'box';
      box.style.cssText = `left:${rect.x - 6}px;top:${rect.y - 6}px;width:${rect.width + 12}px;height:${rect.height + 12}px`;
      $('.boxes').append(box);
    },
    clear() {
      $('.boxes').replaceChildren();
    },
    pulse,
    tab(url, image) {
      $('.tab span').textContent = url;
      $('.tab img').src = image;
      $('.tab').hidden = false;
    },
  };
}

// ---- what a scenario works with -----------------------------------------------------------------------------

class Failed extends Error {}

/** The page of one test, with the handful of moves the scenarios are written in. */
class Stage {
  constructor(page, test) {
    this.page = page;
    this.test = test;
    this.readyAt = 0;
  }

  /** A selector (its first match) or a locator. */
  loc(target) {
    return typeof target === 'string' ? this.page.locator(target).first() : target;
  }

  /** The test's address, optionally without some of its query parameters: the state before the visitor acts. */
  address(...without) {
    const url = new URL(BASE + this.test.url);
    without.forEach(key => url.searchParams.delete(key));
    return url.pathname + url.search + url.hash;
  }

  /** A query parameter of the test's address. */
  param(key) {
    return new URL(BASE + this.test.url).searchParams.get(key) ?? '';
  }

  /** Whether the page now stands on the test's address (same path, same query parameters). */
  onTestAddress() {
    const now = new URL(this.page.url());
    const wanted = new URL(BASE + this.test.url);
    return now.pathname === wanted.pathname && [...wanted.searchParams].every(([key, value]) => now.searchParams.get(key) === value);
  }

  async open(address = this.test.url) {
    await this.page.goto(BASE + address, {waitUntil: 'domcontentloaded'});
    await this.page.waitForFunction(() => (document.querySelector('#app')?.childElementCount ?? 0) > 0);
    this.readyAt ||= Date.now();
    if (address.includes('#')) {
      // The site holds the heading of a #link at the top while the page fills in; a key press hands the page back.
      await this.page.waitForTimeout(1400);
      await this.page.keyboard.press('Shift');
    }
    await this.page.waitForTimeout(700);
  }

  async caption(text, kind = '') {
    await this.page.evaluate(([text_, kind_]) => window.__acceptatie?.step(text_, kind_), [text, kind]).catch(() => {});
  }

  /** Announces the next step in the caption bar and leaves time to read it. */
  async step(text, ms = STEP_MS) {
    await this.page.evaluate(() => window.__acceptatie?.clear()).catch(() => {});
    await this.caption(text);
    await this.page.waitForTimeout(ms);
  }

  async pause(ms) {
    await this.page.waitForTimeout(ms);
  }

  /** Waits until the page has stopped scrolling (it glides: the site scrolls smoothly). */
  async settleScroll() {
    await this.page.evaluate(() => new Promise((resolve) => {
      let last = window.scrollY;
      let still = 0;
      let ticks = 0;
      const timer = setInterval(() => {
        still = window.scrollY === last ? still + 1 : 0;
        last = window.scrollY;
        if (still >= 4 || ++ticks > 80) {
          clearInterval(timer);
          resolve();
        }
      }, 70);
    })).catch(() => {});
  }

  /** Scrolls the element to where a viewer sees it: clear of the top edge and of the caption bar. */
  async reveal(target) {
    const loc = this.loc(target);
    await loc.waitFor({state: 'visible'});
    const box = await loc.boundingBox();
    if (!box || box.y < 60 || box.y + Math.min(box.height, 360) > VIEWPORT.height - 110) {
      // Nearby the page glides to it (the site's own smooth scrolling); a jump of several screens is made at once.
      await loc.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const far = rect.top < -1200 || rect.top > window.innerHeight + 1200;
        element.scrollIntoView({block: rect.height > 420 ? 'start' : 'center', inline: 'nearest', behavior: far ? 'instant' : 'auto'});
      });
      await this.settleScroll();
      await this.page.waitForTimeout(150);
    }
    return loc;
  }

  /** Scrolls to the element and frames it. */
  async show(target, ms = 1300) {
    await this.page.evaluate(() => window.__acceptatie?.clear()).catch(() => {});
    await this.frame(await this.reveal(target), ms);
  }

  /** Frames the element where it stands, without moving the page: for what has to be seen as the page shows it. */
  async frame(target, ms = 1300) {
    const box = await this.loc(target).boundingBox();
    if (box) {
      const bottom = Math.min(box.y + box.height, VIEWPORT.height - 76);
      await this.page.evaluate(rect => window.__acceptatie?.box(rect), {x: box.x, y: box.y, width: box.width, height: bottom - box.y});
    }
    await this.page.waitForTimeout(ms);
  }

  async pointAt(target) {
    const loc = await this.reveal(target);
    const box = await loc.boundingBox();
    const point = {x: box.x + box.width / 2, y: box.y + box.height / 2};
    await this.page.mouse.move(point.x, point.y);
    await this.page.waitForTimeout(480);
    return {loc, point};
  }

  async click(target) {
    const {loc} = await this.pointAt(target);
    await loc.click();
    await this.page.waitForTimeout(350);
  }

  /** Clicks the field, empties it and types the text key by key. */
  async type(target, text, delay = 75) {
    const {loc} = await this.pointAt(target);
    await loc.click();
    await loc.fill('');
    await loc.pressSequentially(text, {delay});
    await this.page.waitForTimeout(350);
  }

  /** Chooses an option of a <select>; its native list is not part of a recording, so the dot pulses on it. */
  async choose(target, value) {
    const {loc, point} = await this.pointAt(target);
    await this.page.evaluate(({x, y}) => window.__acceptatie?.pulse(x, y), point);
    await loc.selectOption(value);
    await this.page.waitForTimeout(350);
  }

  check(condition, message) {
    if (!condition) {
      throw new Failed(message);
    }
  }

  /** Does something that can take a while; when it does, the caption says what the page is waiting for. */
  async patiently(text, work) {
    const timer = setTimeout(() => { void this.caption(text); }, 1500);
    try {
      return await work();
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Waits until the search (or lookup) has an answer for every source and returns the blocks as shown.
   * With `retries`, a source that did not answer gets its own "Opnieuw proberen" button pressed, as a visitor would.
   */
  async results({retries = 0} = {}) {
    const answered = () => this.page.waitForFunction(() => {
      const section = document.querySelector('section.results');
      if (!section || section.getAttribute('aria-busy') === 'true' || section.querySelector('.skeleton, .status--loading')) {
        return false;
      }
      return section.querySelector('article.source, .source__notice, .empty') !== null;
    }, null, {timeout: 45_000});
    await this.patiently('Even wachten: elke bron wordt rechtstreeks bij de bronhouder bevraagd…', answered);
    const failed = this.page.locator('section.results article.source:has(.status--error, .status--timeout) .source__head button');
    for (let attempt = 0; attempt < retries && await failed.count() > 0; attempt++) {
      await this.step('Een bron antwoordde niet: “Opnieuw proberen” vraagt het die bron opnieuw', 700);
      await this.click(failed.first());
      await this.patiently('Even wachten: de bron wordt opnieuw bevraagd…', answered);
    }
    await this.settleScroll();
    return this.blocks();
  }

  /** The result blocks on the page: one per source, with the terms as their cards show them. */
  blocks() {
    return this.page.evaluate(() => {
      const text = element => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
      const own = (element) => {
        const copy = element?.cloneNode(true);
        copy?.querySelectorAll('small, .lang-tag').forEach(child => child.remove());
        return text(copy);
      };
      return [...document.querySelectorAll('section.results article.source')].map((block) => {
        const status = block.querySelector('.source__state .status');
        return {
          name: own(block.querySelector('.source__title')),
          title: text(block.querySelector('.source__title')),
          holder: text(block.querySelector('.source__holder')),
          state: status?.className.match(/status--(\w+)/)?.[1] ?? '',
          label: text(status),
          notice: text(block.querySelector('.source__notice')),
          terms: [...block.querySelectorAll('article.term')].map(term => ({
            label: text(term.querySelector('.term__title a')),
            labelLanguage: text(term.querySelector('.term__title .lang-tag [aria-hidden]')),
            type: text(term.querySelector('.term__type')),
            note: own(term.querySelector('.term__note')),
            noteLanguage: text(term.querySelector('.term__note .lang-tag [aria-hidden]')),
            alt: [...term.querySelectorAll('.term__alt dd')].map(text),
            uri: text(term.querySelector('.term__uri code')),
            relations: [...term.querySelectorAll('.relation')].map(relation => ({
              caption: text(relation.querySelector('.relation__caption')),
              terms: [...relation.querySelectorAll('.chip')].map(chip => ({label: text(chip), href: chip.getAttribute('href') ?? ''})),
            })),
            facts: Object.fromEntries([...term.querySelectorAll('.term__facts > div')].map(fact => [text(fact.querySelector('dt')), text(fact.querySelector('dd'))])),
            copyButton: term.querySelector('.term__actions button') !== null,
          })),
        };
      });
    });
  }

  /** The card of a term in the results. */
  card(uri) {
    return this.page.locator(`article.term:has(.term__uri code[title="${uri}"])`).first();
  }

  /** The block of a source in the results, by its position. */
  block(index) {
    return this.page.locator('section.results article.source').nth(index);
  }

  /** Chooses every source in the picker of the search form and searches; returns how many sources there are. */
  async searchAllSources() {
    await this.step('Open “Terminologiebronnen” en kies “Alles”');
    await this.click('#datasets');
    const all = this.loc('#datasets-panel .picker__actions button');
    const count = Number((await all.textContent()).match(/\((\d+)\)/)?.[1] ?? 0);
    await this.click(all);
    await this.step(`Alle ${count} bronnen zijn gekozen: klik op Zoeken`, 800);
    await this.click('#search button[type=submit]');
    return count;
  }

  /** Presses "Uitvoeren" under the example of a step of the integration guide and returns the answer as JSON. */
  async runExample(stepId) {
    const example = this.page.locator(`#${stepId} .example`).first();
    await this.click(example.locator('.example__bar .btn--primary'));
    const response = example.locator('.example__response');
    await this.patiently('Even wachten: de API stuurt de vraag door naar de bronnen…', () => response.waitFor({state: 'visible', timeout: 45_000}));
    const answer = await response.textContent();
    try {
      return {example, response, json: JSON.parse(answer)};
    } catch {
      throw new Failed(`Het antwoord onder de voorbeeldvraag is geen JSON: ${answer.slice(0, 80)}`);
    }
  }
}

const sameSet = (a, b) => a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n');
const FINAL_STATES = ['ok', 'none', 'error', 'timeout'];
/** The number a sentence of the acceptance list starts with ("Vier vormgevingen"). */
const dutchNumber = sentence => ({twee: 2, drie: 3, vier: 4, vijf: 5, zes: 6, zeven: 7, acht: 8})[sentence.trim().split(/\s+/)[0].toLowerCase()];

// ---- the scenarios, one per acceptance point ----------------------------------------------------------------

/** `checked` says in one sentence what the run verifies; `run` does it in the interface and throws when it is not so. */
const SCENARIOS = {
  'BC-09': {
    checked: 'Elke bron op de statuspagina heeft een rij dagen met per gemeten dag haar beschikbaarheid; een klik op een dag opent de metingen (controles) van die dag.',
    async run(s) {
      await s.open();
      await s.page.waitForSelector('.uptime__source', {timeout: 50_000});
      const rows = await s.page.evaluate(() => [...document.querySelectorAll('.uptime__source')].map(row => ({
        name: row.querySelector('.uptime__name strong').textContent.trim(),
        days: row.querySelectorAll('.uptime__bar .uptime__slot').length,
        measured: [...row.querySelectorAll('.uptime__slot:not([disabled])')].map(slot => ({title: slot.title, known: /is-(up|degraded|down)/.test(slot.className)})),
      })));
      s.check(rows.length > 0, 'De statuspagina toont geen bronnen.');
      for (const row of rows) {
        s.check(row.days >= 30, `${row.name} heeft geen rij dagen (${row.days} vakjes).`);
        s.check(row.measured.length > 0, `${row.name} heeft geen enkele gemeten dag.`);
        s.check(row.measured.every(day => day.known && /\d+,\d+%/.test(day.title)), `Niet elke gemeten dag van ${row.name} toont een beschikbaarheid.`);
      }
      await s.step(`Per bron een rij van ${rows[0].days} dagen: groen is bereikbaar, rood niet, grijs is niet gemeten`);
      await s.show(s.page.locator('.uptime__source').nth(1).locator('.uptime__bar'), 900);
      await s.show(s.page.locator('.uptime__source').nth(2).locator('.uptime__bar'), 900);
      await s.step('Klik op een dag om de metingen van die dag te zien');
      const source = s.page.locator('.uptime__source').nth(1);
      await s.click(source.locator('.uptime__slot:not([disabled])').last());
      const day = source.locator('.uptime__day');
      await day.locator('.uptime__ticks li').first().waitFor({timeout: 30_000});
      const shown = await day.evaluate(panel => ({
        date: panel.querySelector('h3').textContent.trim(),
        checks: Number(panel.querySelector('.uptime__day-stats dd').textContent),
        ticks: panel.querySelectorAll('.uptime__ticks li').length,
      }));
      s.check(shown.ticks > 0 && shown.ticks === shown.checks, `De dag toont ${shown.ticks} metingen, het overzicht zegt ${shown.checks} controles.`);
      await s.step(`${shown.date}: ${shown.checks} controles, elk met haar resultaat`);
      await s.show(day, 1800);
    },
  },

  'ZI-01': {
    checked: 'Het woord “jurk” typen en zoeken in de modethesaurus van MoMu geeft de termen onder die bron, elk met een omschrijving; avondjurken en cocktailjurken staan erbij (als alternatief label van avondjaponnen en cocktailjaponnen).',
    async run(s) {
      await s.open(s.address('q'));
      await s.step('De bron is gekozen: de modethesaurus van MoMu');
      await s.show('.picker__selected', 900);
      await s.step(`Typ het zoekwoord “${s.param('q')}”`);
      await s.type('#q', s.param('q'));
      await s.step('Klik op Zoeken', 700);
      await s.click('#search button[type=submit]');
      const blocks = await s.results();
      s.check(s.onTestAddress(), `Na het zoeken staat de pagina niet op het adres van de test: ${s.page.url()}`);
      s.check(blocks.length === 1 && blocks[0].state === 'ok', `Verwacht één bron met resultaten, kreeg: ${blocks.map(block => `${block.name} (${block.label})`).join(', ')}`);
      const terms = blocks[0].terms;
      s.check(terms.every(term => term.note), `Niet elke term heeft een omschrijving: ${terms.filter(term => !term.note).map(term => term.label).join(', ')}`);
      await s.step(`${blocks[0].label} onder de bron “${blocks[0].name}”`);
      await s.show(s.block(0).locator('.source__head'), 1100);
      for (const word of ['avondjurken', 'cocktailjurken']) {
        const term = terms.find(item => item.label === word || item.alt.includes(word));
        s.check(term, `Geen term met de naam of het alternatieve label “${word}” in de resultaten.`);
        await s.step(term.label === word ? `“${word}” staat erbij, met de omschrijving` : `“${word}” staat erbij: het is een alternatief label van “${term.label}”`, 500);
        await s.show(s.card(term.uri), 1600);
      }
    },
  },

  'ZI-02': {
    checked: 'Zoeken op het Engelse “dress” vindt de jurken die ook op “jurk” gevonden worden; in het Engels getoond blijkt dat ze allemaal “dress” in hun Engelse naam hebben.',
    async run(s) {
      const english = s.param('q');
      await s.open(s.address('q'));
      await s.step('Eerst ter vergelijking: zoek op het Nederlandse “jurk”');
      await s.type('#q', 'jurk');
      await s.click('#search button[type=submit]');
      const dutch = (await s.results())[0]?.terms ?? [];
      s.check(dutch.length > 0, 'Zoeken op “jurk” gaf geen resultaten.');
      await s.show('.results__summary', 900);
      await s.step(`Zoek nu op het Engelse woord “${english}”`);
      await s.type('#q', english);
      await s.click('#search button[type=submit]');
      const found = (await s.results())[0]?.terms ?? [];
      s.check(s.onTestAddress(), `Na het zoeken staat de pagina niet op het adres van de test: ${s.page.url()}`);
      const shared = found.filter(term => dutch.some(other => other.uri === term.uri));
      s.check(shared.length >= dutch.length / 2, `Maar ${shared.length} van de ${dutch.length} jurken van “jurk” komen terug bij “${english}”.`);
      s.check(shared.every(term => !term.label.toLowerCase().includes(english)), 'De Nederlandse namen bevatten het Engelse zoekwoord zelf.');
      await s.step(`${shared.length} van de ${dutch.length} jurken van daarnet staan er weer, zoals “${shared[0].label}”`);
      await s.show(s.card(shared[0].uri).locator('.term__head'), 1300);
      await s.step('Zet “Taal van de resultaten” op Engels om de Engelse namen te zien');
      await s.choose('.results__lang-select', 'en');
      const inEnglish = (await s.blocks())[0].terms;
      const named = shared.map(term => inEnglish.find(other => other.uri === term.uri));
      const without = named.filter(term => !term || !term.label.toLowerCase().includes(english));
      s.check(without.length === 0, `Niet elke gedeelde jurk heeft “${english}” in haar Engelse naam: ${without.map(term => term?.label).join(', ')}`);
      await s.step(`“${shared[0].label}” heet in het Engels “${named[0].label}”: gevonden via de Engelse naam`, 500);
      await s.show(s.card(shared[0].uri).locator('.term__head'), 1500);
    },
  },

  'ZI-03': {
    checked: 'Met de taalwissel op EN staan de namen van de termen in het Engels; een omschrijving die de bron alleen in het Nederlands heeft, blijft Nederlands en krijgt het label “NL”.',
    async run(s) {
      await s.open(s.test.url.replace(/^\/en\b/, '/nl'));
      const dutch = (await s.results())[0]?.terms ?? [];
      s.check(dutch.length > 0, 'De zoekopdracht gaf geen resultaten.');
      await s.step('De interface staat in het Nederlands: de termen hebben hun Nederlandse naam');
      await s.show(s.card(dutch[0].uri), 1200);
      await s.step('Zet de taal op EN met de taalwissel bovenaan');
      await s.click('.lang__btn[lang="en"]');
      await s.page.waitForURL(url => url.pathname.startsWith('/en'));
      const english = (await s.results())[0]?.terms ?? [];
      s.check(s.onTestAddress(), `Na de taalwissel staat de pagina niet op het adres van de test: ${s.page.url()}`);
      s.check(await s.loc('.results__lang-select').inputValue() === 'en', '“Taal van de resultaten” staat niet op Engels.');
      s.check(sameSet(english.map(term => term.uri), dutch.map(term => term.uri)), 'In het Engels staan er andere termen dan in het Nederlands.');
      // A name carries a language label only when it is not in the chosen language: none may, and the names differ.
      const notEnglish = english.filter(term => term.labelLanguage || term.label === dutch.find(other => other.uri === term.uri).label);
      s.check(notEnglish.length === 0, `Niet in het Engels: ${notEnglish.map(term => term.label).join(', ')}`);
      const fallback = english.filter(term => term.noteLanguage.toLowerCase() === 'nl');
      s.check(fallback.length > 0, 'Geen enkele omschrijving draagt het label “NL”.');
      s.check(fallback.every(term => term.note === dutch.find(other => other.uri === term.uri).note), 'Een omschrijving met het label “NL” is niet de Nederlandse omschrijving.');
      await s.step(`De namen staan nu in het Engels: “${dutch[0].label}” is “${english[0].label}”`);
      await s.show(s.card(english[0].uri).locator('.term__head'), 1300);
      await s.step('De omschrijving bestaat alleen in het Nederlands: ze staat er met “NL” bij');
      await s.show(s.card(fallback[0].uri).locator('.term__note'), 1100);
      await s.show(s.card(fallback[0].uri).locator('.term__note .lang-tag'), 1200);
    },
  },

  'ZI-04': {
    checked: 'Met “Alles” gekozen antwoordt elke bron in een eigen blok; met één bron gekozen komt er alleen een blok van die bron. De keuze staat telkens in het adres.',
    async run(s) {
      await s.open();
      const count = await s.searchAllSources();
      let blocks = await s.results();
      const inAddress = () => (new URL(s.page.url()).searchParams.get('datasets') ?? '').split(',').filter(Boolean);
      s.check(count > 1 && blocks.length === count, `Er zijn ${count} bronnen, maar ${blocks.length} blokken met een antwoord.`);
      s.check(blocks.every(block => FINAL_STATES.includes(block.state)), 'Niet elke bron heeft een antwoord of een melding.');
      s.check(inAddress().length === count, `Het adres noemt ${inAddress().length} bronnen in plaats van ${count}.`);
      await s.step(`Elke bron antwoordt: ${blocks.length} blokken, ${await s.loc('.results__summary').textContent()}`, 400);
      await s.show('.results__summary', 1100);
      await s.step('Nu een eigen selectie: open “Terminologiebronnen” en kies “Geen”', 700);
      await s.click('#datasets');
      await s.click(s.page.locator('#datasets-panel .picker__actions button').nth(1));
      await s.step('Zoek de Gentse thesaurus in de lijst en vink hem aan', 700);
      await s.type('#datasets-search', 'Gentse', 60);
      const option = s.page.locator('#datasets-panel .picker__option').first();
      const chosen = await option.locator('input').getAttribute('value');
      await s.click(option);
      await s.step('Zoek opnieuw', 600);
      await s.click('#search button[type=submit]');
      blocks = await s.results();
      s.check(blocks.length === 1, `Met één bron gekozen komen er ${blocks.length} blokken.`);
      s.check(sameSet(inAddress(), [chosen]), `Het adres noemt niet alleen de gekozen bron: ${inAddress().join(', ')}`);
      s.check(blocks[0].terms.length > 0 && blocks[0].name.includes('Gentse'), `Het blok is niet dat van de gekozen bron met resultaten: ${blocks[0].name} (${blocks[0].label}).`);
      await s.step(`Alleen de gekozen bron antwoordt nog: ${blocks[0].name}`, 500);
      await s.show('.results__summary', 800);
      await s.show(s.block(0).locator('.source__head'), 1200);
    },
  },

  'ZI-05': {
    checked: 'In het tabblad “Zoeken met URI” geeft de URI van de test de term “onderbroeken”, met zijn omschrijving, zijn URI en zijn bredere en nauwere termen.',
    async run(s) {
      const uri = s.param('uri');
      await s.open(s.address('uri'));
      await s.step('Het tabblad “Zoeken met URI”');
      await s.show('#tab-lookup', 800);
      await s.step('Typ of plak het webadres (de URI) van de term');
      await s.type('#uri', uri, 22);
      await s.step('Klik op Zoeken', 600);
      await s.click('#lookup button[type=submit]');
      const blocks = await s.results({retries: 2});
      s.check(s.onTestAddress(), `Na het zoeken staat de pagina niet op het adres van de test: ${s.page.url()}`);
      const term = blocks[0]?.terms[0];
      s.check(term, `Geen term gevonden: ${blocks[0]?.notice || blocks[0]?.label || 'geen bron voor deze URI'}`);
      s.check(term.label === 'onderbroeken', `De term heet “${term.label}”, verwacht “onderbroeken”.`);
      s.check(term.uri === uri, `De getoonde URI is ${term.uri}.`);
      s.check(term.note && term.relations.length > 0, 'De term heeft geen omschrijving of geen verwante termen.');
      await s.step(`De term “${term.label}” uit ${blocks[0].name}, met zijn details`, 500);
      await s.show('section.results article.term', 2000);
    },
  },

  'ZI-06': {
    checked: 'Met twee bronnen gekozen komen er resultaten uit beide; na het weghalen van één bron en opnieuw zoeken blijven alleen de resultaten van de andere bron over.',
    async run(s) {
      await s.open();
      let blocks = await s.results();
      s.check(blocks.length === 2 && blocks.every(block => block.terms.length > 0), `Verwacht resultaten van twee bronnen, kreeg: ${blocks.map(block => `${block.name} (${block.label})`).join(', ')}`);
      const [kept, removed] = blocks;
      await s.step(`“${s.param('q')}” in twee bronnen: ${await s.loc('.results__summary').textContent()}`);
      await s.show('.picker__selected', 900);
      await s.show(s.block(0).locator('.source__head'), 1000);
      await s.show(s.block(1).locator('.source__head'), 1200);
      await s.step(`Haal één bron weg: ${removed.name}`);
      await s.click(`.picker__selected .chip__remove[aria-label="Verwijder ${removed.name}"]`);
      await s.step('Zoek opnieuw', 700);
      await s.click('#search button[type=submit]');
      blocks = await s.results();
      s.check(blocks.length === 1 && blocks[0].name === kept.name, `Na het weghalen staan er nog blokken van: ${blocks.map(block => block.name).join(', ')}`);
      s.check(sameSet(blocks[0].terms.map(term => term.uri), kept.terms.map(term => term.uri)), 'De overgebleven bron toont andere resultaten dan daarvoor.');
      const strangers = removed.terms.filter(term => blocks[0].terms.some(other => other.uri === term.uri));
      s.check(strangers.length === 0, `Er staan nog resultaten van de weggehaalde bron: ${strangers.map(term => term.label).join(', ')}`);
      s.check(new URL(s.page.url()).searchParams.get('datasets').split(',').length === 1, 'Het adres noemt nog twee bronnen.');
      await s.step(`Alleen ${kept.name} blijft over: ${await s.loc('.results__summary').textContent()}`, 500);
      await s.show('.results__summary', 900);
      await s.show(s.block(0).locator('.source__head'), 1300);
    },
  },

  'ZI-07': {
    checked: 'Zonder type staan er bij “Rubens” ook concepten, plaatsen en gebeurtenissen; met het type Personen aangevinkt tonen Wikidata en RKDartists alleen personen, onder wie Pieter Paul Rubens.',
    async run(s) {
      await s.open(s.address('genres'));
      let blocks = await s.results({retries: 2});
      const others = blocks.flatMap(block => block.terms).filter(term => term.type !== 'Persoon');
      s.check(blocks.every(block => block.state === 'ok'), `Niet elke bron antwoordde: ${blocks.map(block => `${block.name} (${block.label})`).join(', ')}`);
      s.check(others.length > 0, 'Zonder type staan er alleen personen: het filter is zo niet te tonen.');
      await s.step(`Zonder type: ook andere dingen die Rubens heten, zoals een ${others[0].type.toLowerCase()}`);
      await s.show(s.card(others[0].uri).locator('.term__head'), 1400);
      await s.step('Vink bij Type “Personen” aan en zoek opnieuw');
      await s.click('#search .chip-toggle:has-text("Personen")');
      await s.click('#search button[type=submit]');
      blocks = await s.results({retries: 2});
      s.check(s.onTestAddress(), `Na het zoeken staat de pagina niet op het adres van de test: ${s.page.url()}`);
      s.check(blocks.length === 2 && blocks.every(block => block.state === 'ok'), `Niet elke bron gaf resultaten: ${blocks.map(block => `${block.name} (${block.label})`).join(', ')}`);
      const terms = blocks.flatMap(block => block.terms);
      const notPersons = terms.filter(term => term.type !== 'Persoon');
      s.check(notPersons.length === 0, `Niet alleen personen: ${notPersons.slice(0, 5).map(term => `${term.label} (${term.type || 'geen type'})`).join(', ')}`);
      const rubens = terms.find(term => /^(Peter|Pieter) Paul Rubens$/.test(term.label));
      s.check(rubens, 'Pieter Paul Rubens staat niet bij de personen.');
      await s.step(`Alleen personen: ${blocks.map(block => `${block.label} uit ${block.name}`).join(', ')}`, 500);
      await s.show('.results__summary', 800);
      await s.show(s.card(rubens.uri).locator('.term__head'), 1300);
      await s.show(s.block(1).locator('.term__head').first(), 1200);
    },
  },

  'ZI-08': {
    checked: 'De resultaten staan in een blok per bron; elk blok heeft de naam van de bron en haar aantal resultaten, en dat aantal klopt met de termen in het blok.',
    async run(s) {
      await s.open();
      const blocks = await s.results();
      const wanted = s.param('datasets').split(',').length;
      s.check(blocks.length === wanted, `Verwacht ${wanted} blokken, kreeg er ${blocks.length}.`);
      for (const block of blocks) {
        s.check(block.name, 'Een blok heeft geen naam van de bron.');
        s.check(block.state === 'ok' && Number.parseInt(block.label, 10) === block.terms.length, `${block.name}: het blok zegt “${block.label}” maar toont ${block.terms.length} termen.`);
      }
      const total = blocks.reduce((sum, block) => sum + block.terms.length, 0);
      const summary = await s.loc('.results__summary').textContent();
      s.check(summary.includes(`${total} termen`) && summary.includes(`${blocks.length} bronnen`), `De samenvatting zegt “${summary.trim()}”, de blokken tellen ${total} termen.`);
      await s.step(`Bovenaan het totaal: ${summary.trim()}`);
      await s.show('.results__summary', 1100);
      for (const [index, block] of blocks.entries()) {
        await s.step(`Blok ${index + 1}: ${block.name}, ${block.label}`, 500);
        await s.show(s.block(index).locator('.source__head'), 1500);
        await s.show(s.block(index).locator('article.term').first(), 1000);
      }
    },
  },

  'ZI-09': {
    checked: 'Elk resultaat staat in het blok van zijn bron, met in de kop de naam van de bron en de bronhouder; ook de detailweergave van een term toont de bron en de bronhouder. (De bron staat in de kop van het blok, niet op elke kaart apart.)',
    async run(s) {
      await s.open();
      const blocks = await s.results();
      s.check(blocks.length > 1 && blocks.every(block => block.terms.length > 0), 'Verwacht resultaten van meer dan één bron.');
      const outside = await s.page.locator('section.results article.term').count() - blocks.reduce((sum, block) => sum + block.terms.length, 0);
      s.check(outside === 0, `${outside} resultaten staan buiten een blok van een bron.`);
      for (const block of blocks) {
        s.check(block.name && block.holder, `Het blok “${block.title}” mist de naam van de bron of de bronhouder.`);
      }
      for (const [index, block] of blocks.entries()) {
        await s.step(`De ${block.terms.length} resultaten hieronder komen uit ${block.name}, bronhouder ${block.holder}`, 500);
        await s.show(s.block(index).locator('.source__head'), 1500);
      }
      const term = blocks[1].terms[0];
      await s.step(`Open het detail van “${term.label}”`, 700);
      await s.click(s.card(term.uri).locator('.term__title a'));
      await s.page.waitForURL(url => url.pathname.endsWith('/lookup'));
      const detail = (await s.results({retries: 2}))[0];
      s.check(detail?.terms[0]?.uri === term.uri, 'De detailweergave toont de term niet.');
      s.check(detail.name === blocks[1].name && detail.holder === blocks[1].holder, `De detailweergave noemt “${detail.title}” en “${detail.holder}”.`);
      await s.step(`Ook in het detail staat de bron: ${detail.name}, ${detail.holder}`, 500);
      await s.show('section.results .source__head', 1700);
    },
  },

  'ZI-10': {
    checked: 'Een klik op de naam van een term opent zijn detailpagina, met de naam, de omschrijving, de URI en de verwante termen.',
    async run(s) {
      await s.open();
      const terms = (await s.results())[0]?.terms ?? [];
      const term = terms.find(item => item.note && item.relations.length > 0);
      s.check(term, 'Geen resultaat met een omschrijving en verwante termen om te openen.');
      await s.step(`Klik op de naam van een term: “${term.label}”`);
      await s.click(s.card(term.uri).locator('.term__title a'));
      await s.page.waitForURL(url => url.pathname.endsWith('/lookup') && url.searchParams.get('uri') === term.uri);
      const detail = (await s.results({retries: 2}))[0]?.terms[0];
      s.check(detail, 'De detailpagina toont geen term.');
      s.check(detail.label === term.label, `De detailpagina noemt de term “${detail.label}”.`);
      s.check(detail.note, 'De detailpagina heeft geen omschrijving.');
      s.check(detail.uri === term.uri, `De detailpagina toont de URI ${detail.uri}.`);
      s.check(detail.relations.some(relation => relation.terms.length > 0), 'De detailpagina heeft geen verwante termen.');
      const card = s.page.locator('section.results article.term');
      await s.step('De detailpagina: de naam en de omschrijving', 500);
      await s.show(card.locator('.term__head'), 900);
      await s.show(card.locator('.term__note'), 1100);
      await s.step('De URI van de term', 400);
      await s.show(card.locator('.term__uri'), 1100);
      await s.step(`De verwante termen: ${detail.relations.map(relation => relation.caption.toLowerCase()).join(', ')}`, 400);
      await s.show(card.locator('.term__relations'), 1500);
    },
  },

  'ZI-11': {
    checked: 'Rubens opzoeken met zijn Wikidata-URI toont de gegevens die de bron over de persoon heeft: geboren, overleden, beroep en nationaliteit.',
    async run(s) {
      await s.open();
      await s.step('De URI van Rubens in Wikidata is opgezocht');
      const term = (await s.results({retries: 3}))[0]?.terms[0];
      s.check(term, 'Wikidata gaf geen term voor deze URI (ook niet na opnieuw proberen).');
      s.check(/Rubens/.test(term.label), `De term heet “${term.label}”.`);
      await s.step(`${term.label}: ${term.type.toLowerCase()} uit Wikidata, met wat de bron over hem heeft`, 500);
      await s.show('section.results .term__head', 1000);
      await s.show('section.results article.term', 2200);
      const missing = ['Geboren', 'Overleden', 'Beroep', 'Nationaliteit'].filter(fact => !term.facts[fact]);
      s.check(missing.length === 0, `Bij ${term.label} toont de pagina wel naam, omschrijving en alternatieve labels, maar niet: ${missing.join(', ').toLowerCase()}.`);
      await s.step(`Geboren ${term.facts.Geboren}; overleden ${term.facts.Overleden}`, 400);
      await s.show('section.results .term__facts', 1800);
      await s.step(`Beroep: ${term.facts.Beroep.split(', ').slice(0, 3).join(', ')}…; nationaliteit: ${term.facts.Nationaliteit}`, 400);
      await s.show('section.results .term__facts', 1800);
    },
  },

  'ZI-12': {
    checked: 'Onder de term staan een bredere term en een lijst nauwere termen, allemaal links; een klik op een nauwere term opent die term, die op zijn beurt naar de eerste terugverwijst als bredere term.',
    async run(s) {
      await s.open();
      const term = (await s.results({retries: 2}))[0]?.terms[0];
      s.check(term, 'De term is niet gevonden.');
      const broader = term.relations.find(relation => relation.caption.startsWith('Bredere'));
      const narrower = term.relations.find(relation => relation.caption.startsWith('Nauwere'));
      s.check(broader?.terms.length > 0, 'Er staat geen bredere term.');
      s.check(narrower?.terms.length > 1, 'Er staat geen lijst van nauwere termen.');
      const links = [...broader.terms, ...narrower.terms];
      s.check(links.every(link => link.href.includes('/lookup?uri=')), 'Niet elke verwante term is een link naar zijn detail.');
      const relations = s.page.locator('section.results .relation');
      await s.step(`“${term.label}” heeft een bredere term: ${broader.terms.map(link => link.label).join(', ')}`);
      await s.show(relations.nth(0), 1200);
      await s.step(`En nauwere termen: ${narrower.terms.map(link => link.label).join(', ')}`, 500);
      await s.show(relations.nth(1), 1200);
      const next = narrower.terms[0];
      await s.step(`Ze zijn aanklikbaar: klik op “${next.label}”`, 700);
      await s.click(relations.nth(1).locator('.chip').first());
      await s.page.waitForURL(url => url.searchParams.get('uri') !== s.param('uri'));
      const opened = (await s.results({retries: 2}))[0]?.terms[0];
      s.check(opened?.label === next.label, `De klik opende “${opened?.label ?? 'niets'}” in plaats van “${next.label}”.`);
      const back = opened.relations.find(relation => relation.caption.startsWith('Bredere'))?.terms ?? [];
      s.check(back.some(link => link.label === term.label), `“${opened.label}” noemt “${term.label}” niet als bredere term.`);
      await s.step(`Het detail van “${opened.label}”, met “${term.label}” als bredere term`, 500);
      await s.show('section.results .term__head', 900);
      await s.show(s.page.locator('section.results .relation').first(), 1400);
    },
  },

  'ZI-13': {
    checked: 'De pagina Hiërarchie opent met het pad “kleding › ondergoed › onderbroeken” en de plaats van de term in de boom samen in beeld; de boom staat open op die plaats, met onderbroeken gekozen; een klik op een stap van het pad kiest die term in de boom.',
    async run(s) {
      const uri = s.param('term');
      await s.open();
      const tree = () => s.page.evaluate(() => ({
        paths: [...document.querySelectorAll('.browse__path')].map(path => [...path.querySelectorAll('li')].map(step => step.textContent.trim())),
        selected: [...document.querySelectorAll('[role="treeitem"][aria-selected="true"]')].map(item => item.dataset.uri),
        open: [...document.querySelectorAll('[role="treeitem"][aria-expanded="true"]')].map(item => item.querySelector('.tree__label').textContent.trim()),
        detail: document.querySelector('.browse__detail .term__title')?.textContent.trim() ?? '',
      }));
      await s.page.waitForSelector(`[role="treeitem"][data-uri="${uri}"]`, {timeout: 45_000});
      await s.page.waitForSelector('.browse__path');
      await s.settleScroll();
      let now = await tree();
      s.check(now.paths.length === 1 && now.paths[0].join(' › ') === 'kleding › ondergoed › onderbroeken', `Het pad is “${now.paths.map(path => path.join(' › ')).join(' | ')}”.`);
      s.check(sameSet(now.selected, [uri]), 'In de boom is onderbroeken niet de gekozen term.');
      s.check(['kleding', 'ondergoed'].every(label => now.open.includes(label)), `De boom staat niet open tot bij de term (open: ${now.open.join(', ')}).`);
      // The arrival is measured as the page stands, before the recording moves anything: the path and the term's
      // row in the tree are in the window together.
      const row = `[role="treeitem"][data-uri="${uri}"] > .tree__row`;
      const arrival = await s.page.evaluate((selector) => {
        const inWindow = (element) => {
          const rect = element.getBoundingClientRect();
          return rect.top >= 0 && rect.bottom <= window.innerHeight;
        };
        return {path: inWindow(document.querySelector('.browse__paths')), row: inWindow(document.querySelector(selector)), scrolled: Math.round(window.scrollY)};
      }, row);
      s.check(arrival.path, `Bij aankomst staat het pad niet in beeld: de pagina staat ${arrival.scrolled} px naar beneden, op de boom.`);
      s.check(arrival.row, 'Bij aankomst staat het pad in beeld, maar de plaats van de term in de boom niet.');
      await s.step('De pagina opent met het pad van het topbegrip tot de term, en de boom eronder');
      await s.frame('.browse__paths', 1700);
      await s.step('De boom staat open op die plaats: kleding, ondergoed, onderbroeken');
      await s.frame(row, 1600);
      await s.step('Elke stap van het pad is aanklikbaar: klik op “ondergoed”');
      await s.click(s.page.locator('.browse__path .browse__crumb', {hasText: 'ondergoed'}));
      await s.page.waitForFunction(() => document.querySelector('.browse__path li[aria-current]')?.textContent.trim() === 'ondergoed', null, {timeout: 30_000});
      await s.page.waitForFunction(() => document.querySelector('.browse__detail .term__title')?.textContent.trim() === 'ondergoed', null, {timeout: 30_000});
      await s.settleScroll();
      now = await tree();
      s.check(now.paths[0]?.join(' › ') === 'kleding › ondergoed', `Na de klik is het pad “${now.paths[0]?.join(' › ')}”.`);
      await s.step('Nu is “ondergoed” gekozen, in het pad, in de boom en in het detail ernaast', 500);
      await s.show('.browse__paths', 1100);
      await s.show('[role="treeitem"][aria-selected="true"] > .tree__row', 1300);
    },
  },

  'ZI-14': {
    checked: 'Elk resultaat heeft een knop “Kopieer URI”; een klik zet het webadres van de term in het klembord (nagelezen uit het klembord en geplakt in het zoekveld) en de knop meldt “Gekopieerd”.',
    async run(s) {
      await s.open();
      const terms = (await s.results())[0]?.terms ?? [];
      s.check(terms.length > 0 && terms.every(term => term.copyButton), 'Niet elk resultaat heeft een knop “Kopieer URI”.');
      const example = s.test.expect.match(/https?:\/\/\S+?(?=[.,;]?(\s|$))/)?.[0];
      const term = terms.find(item => item.uri === example) ?? terms[0];
      const button = s.card(term.uri).locator('.term__actions button').first();
      await s.step(`De term “${term.label}” heeft de URI ${term.uri}`);
      await s.show(s.card(term.uri).locator('.term__uri'), 1200);
      await s.step('Klik op “Kopieer URI”');
      await s.click(button);
      s.check((await button.textContent()).includes('Gekopieerd'), 'De knop meldt niet “Gekopieerd”.');
      const copied = await s.page.evaluate(() => navigator.clipboard.readText());
      s.check(copied === term.uri, `In het klembord staat “${copied}” in plaats van ${term.uri}.`);
      await s.step('De knop meldt “Gekopieerd”: het webadres zit in het klembord', 400);
      await s.show(button, 1300);
      await s.step('Ter controle: plak het klembord in het zoekveld');
      await s.click('#q');
      await s.page.keyboard.press('ControlOrMeta+A');
      await s.page.keyboard.press('ControlOrMeta+V');
      await s.pause(300);
      const pasted = await s.loc('#q').inputValue();
      s.check(pasted === term.uri, `Geplakt werd “${pasted}”.`);
      await s.show('#q', 1600);
    },
  },

  'ZI-15': {
    checked: '“Bekijk bij bron” opent een nieuw tabblad op de website van de bronhouder, en die pagina toont de term.',
    async run(s) {
      await s.open();
      const terms = (await s.results())[0]?.terms ?? [];
      s.check(terms.length > 0, 'De zoekopdracht gaf geen resultaten.');
      const term = terms.find(item => item.uri.endsWith('/105840')) ?? terms[0];
      const link = s.card(term.uri).locator('.term__actions a', {hasText: 'Bekijk bij bron'});
      s.check(await link.getAttribute('target') === '_blank', 'De link “Bekijk bij bron” opent niet in een nieuw tabblad.');
      await s.step(`Bij “${term.label}”: klik op “Bekijk bij bron”`);
      await s.show(link, 700);
      const opening = s.page.waitForEvent('popup', {timeout: 20_000});
      await s.click(link);
      const tab = await opening;
      await tab.waitForLoadState('load', {timeout: 30_000}).catch(() => {});
      await tab.waitForTimeout(1200);
      const address = new URL(tab.url());
      s.check(address.protocol.startsWith('http') && address.host !== new URL(BASE).host, `Het nieuwe tabblad staat op ${tab.url()}, niet op de website van de bron.`);
      s.check(address.host === new URL(term.uri).host, `Het nieuwe tabblad staat op ${address.host}, de term hoort bij ${new URL(term.uri).host}.`);
      const body = await tab.evaluate(() => document.body.innerText).catch(() => '');
      s.check(body.trim().length > 0, `De website van de bron gaf geen pagina terug voor ${tab.url()}.`);
      s.check(body.toLowerCase().includes(term.label.toLowerCase()), `De pagina van de bron noemt “${term.label}” niet.`);
      // The picture of the new tab is shown in the recording of the first one, without this script's own caption bar.
      await tab.evaluate(() => document.getElementById('acceptatie-overlay')?.remove());
      const image = (await tab.screenshot({type: 'jpeg', quality: 72})).toString('base64');
      await tab.close();
      await s.step(`Een nieuw tabblad opent de term op de website van de bron: ${address.host}`, 300);
      await s.page.evaluate(([url, data]) => window.__acceptatie.tab(url, `data:image/jpeg;base64,${data}`), [address.href, image]);
      await s.pause(3200);
    },
  },

  'ZI-16': {
    checked: 'Bij een onzinwoord in alle bronnen krijgt elke bron haar eigen melding: “Geen resultaten”, of “Niet bereikbaar” of “Time-out” met uitleg als ze niet antwoordt (dat laatste alleen nagekeken als het zich tijdens de run voordoet).',
    async run(s) {
      await s.open();
      const count = await s.searchAllSources();
      const blocks = await s.results();
      s.check(blocks.length === count, `Er zijn ${count} bronnen, maar ${blocks.length} meldingen.`);
      for (const block of blocks) {
        if (block.state === 'none') {
          s.check(block.label === 'Geen resultaten' && block.notice.includes('geen termen gevonden'), `${block.name} meldt “${block.label}” / “${block.notice}”.`);
        } else {
          s.check(['error', 'timeout'].includes(block.state), `${block.name} gaf resultaten of geen melding voor een onzinwoord (${block.label}).`);
          s.check(['Niet bereikbaar', 'Time-out'].includes(block.label) && block.notice.length > 20, `${block.name} heeft geen duidelijke foutmelding: “${block.label}” / “${block.notice}”.`);
        }
      }
      const failing = blocks.filter(block => block.state !== 'none');
      await s.step(failing.length === 0
        ? `Elke bron (${count}) meldt zelf: “Geen resultaten”`
        : `${count - failing.length} bronnen melden “Geen resultaten”; ${failing.map(block => `${block.name}: ${block.label}`).join(', ')}`, 500);
      await s.show(s.block(0), 900);
      await s.show(s.block(1), 700);
      await s.show(s.block(Math.floor(count / 2)), 700);
      const index = failing.length > 0 ? blocks.indexOf(failing[0]) : count - 1;
      await s.show(s.block(index), 1500);
    },
  },

  'ZI-17': {
    checked: 'Het menu rechtsboven biedt de vormgevingen aan (het aantal uit de lijst); een gekozen vormgeving wordt toegepast en blijft bewaard na het herladen van de pagina. Deels: de definitieve vormgeving kiest meemoo.',
    async run(s) {
      await s.open();
      await s.step('Het menu met “Helder” rechtsboven');
      await s.click('.theme__btn');
      const names = await s.page.locator('.theme__item b').allTextContents();
      await s.step(`${names.length} vormgevingen om uit te kiezen: ${names.join(', ')}`, 400);
      await s.show('.theme__menu', 1800);
      await s.step('Kies een andere vormgeving: Mint', 700);
      await s.click(s.page.locator('.theme__item', {hasText: 'Mint'}));
      const theme = () => s.page.evaluate(() => document.documentElement.getAttribute('data-theme'));
      s.check(await theme() === 'mint', 'De gekozen vormgeving is niet toegepast.');
      await s.pause(1300);
      await s.step('Herlaad de pagina: de keuze blijft bewaard', 600);
      await s.page.reload({waitUntil: 'domcontentloaded'});
      await s.page.waitForSelector('.theme__btn');
      await s.pause(600);
      s.check(await theme() === 'mint' && (await s.loc('.theme__btn').textContent()).includes('Mint'), 'Na het herladen is de keuze niet bewaard.');
      await s.show('.theme__btn', 1500);
      const wanted = dutchNumber(s.test.expect);
      s.check(names.length === wanted, `De lijst zegt ${wanted} vormgevingen, het menu toont er ${names.length}: ${names.join(', ')}.`);
    },
  },

  'AI-01': {
    checked: 'De stap Zoeken van de integratiegids heeft een voorbeeldvraag aan meerdere bronnen met de knop Uitvoeren; het antwoord van de API verschijnt eronder, met een antwoord per gevraagde bron.',
    async run(s) {
      await s.open();
      const code = await s.loc('#zoeken .example__code').textContent();
      const asked = (code.match(/sources:\s*\[([^\]]*)\]/)?.[1].match(/"[^"]+"/g) ?? []).length;
      s.check(asked > 1, 'De voorbeeldvraag vraagt niet aan meerdere bronnen.');
      await s.step(`De voorbeeldvraag: één zoekwoord, naar ${asked} bronnen tegelijk`);
      await s.show('#zoeken .example__code', 1500);
      await s.step('Klik op Uitvoeren');
      const {example, response, json} = await s.runExample('zoeken');
      const entries = json.data?.terms ?? [];
      s.check(entries.length === asked, `Het antwoord heeft ${entries.length} bronnen in plaats van ${asked}.`);
      s.check(entries.every(entry => entry.source?.name && entry.result?.__typename), 'Niet elke bron in het antwoord heeft een naam en een resultaat.');
      s.check(entries.some(entry => entry.result.terms?.length > 0), 'Geen enkele bron gaf termen terug.');
      const below = await example.evaluate(element => element.querySelector('.example__response').getBoundingClientRect().top >= element.querySelector('.example__bar').getBoundingClientRect().bottom);
      s.check(below, 'Het antwoord staat niet onder de voorbeeldvraag.');
      await s.step(`Het antwoord van de API verschijnt eronder: ${entries.map(entry => `${entry.source.name} (${entry.result.terms?.length ?? entry.result.__typename})`).join(', ')}`, 400);
      await s.show(response, 2400);
    },
  },

  'AI-02': {
    checked: 'In de configurator van de zoekwidget kies je bronnen en een type; de code eronder krijgt die bronnen en dat type mee, en de voorbeeldwidget zoekt alleen in de gekozen bronnen en toont alleen dat type.',
    async run(s) {
      const chosen = ['RKDartists', 'Wikidata: personen (België)'];
      await s.open();
      await s.page.waitForSelector('.cfg__sources input');
      const tag = s.page.locator('.cfg__block--card pre').filter({hasText: /^\s*<vtn-search/}).first();
      const before = await tag.textContent();
      s.check(!/sources=|genres=/.test(before), 'De code noemt al bronnen of types voor er iets gekozen is.');
      await s.step('Het voorbeeld van een beheersysteem, met de zoekwidget onder het veld “Vervaardiger”');
      await s.click(s.page.locator('.cfg__main .seg__btn', {hasText: 'Beheersysteem'}));
      await s.step('Kies de bronnen voor dat registratieveld');
      const uris = [];
      for (const name of chosen) {
        const option = s.page.locator('.cfg__sources label', {hasText: name});
        uris.push(await option.locator('input').getAttribute('value'));
        await s.click(option);
      }
      await s.step('Kies het type Persoon', 700);
      await s.click('.cfg__aside .chip-toggle:has(input[value="PERSON"])');
      const code = await tag.textContent();
      const genre = code.match(/genres="([^"]*)"/)?.[1] ?? '';
      s.check(code.includes(`sources="${uris.join(',')}"`), `De code noemt de gekozen bronnen niet: ${code.replace(/\s+/g, ' ')}`);
      s.check(genre.endsWith('/persoon'), `De code noemt het type Persoon niet: ${code.replace(/\s+/g, ' ')}`);
      await s.step('De code om te plakken past zich aan: de bronnen en het type staan in de tag');
      await s.show(tag, 1900);
      await s.step('De voorbeeldwidget volgt: zoek er “Rubens” in');
      await s.type('vtn-search input[type="search"]', 'Rubens');
      await s.click('vtn-search button[type="submit"]');
      await s.patiently('Even wachten: de widget bevraagt de bronnen…', () => s.page.waitForSelector('vtn-search section.results', {timeout: 45_000}));
      const widget = await s.page.evaluate(() => {
        const root = document.querySelector('vtn-search').shadowRoot;
        const text = element => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
        return {
          meta: text(root.querySelector('.meta')),
          sources: [...root.querySelectorAll('.source')].map(source => ({title: text(source.querySelector('.source__title')), state: text(source.querySelector('.status')), terms: source.querySelectorAll('.term').length})),
          types: [...new Set([...root.querySelectorAll('.term__type')].map(text))],
        };
      });
      const event = await s.loc('.cfg__event code').textContent();
      const asked = JSON.parse(event.replace(/^vtn:\w+ /, ''));
      s.check(sameSet(widget.sources.map(source => source.title), chosen), `De widget toont antwoorden van: ${widget.sources.map(source => source.title).join(', ')}`);
      s.check(event.startsWith('vtn:search') && sameSet(asked.sources, uris) && sameSet(asked.genres, [genre]), `De widget zocht met: ${event}`);
      s.check(widget.sources.some(source => source.terms > 0), `Geen van de gekozen bronnen gaf resultaten: ${widget.sources.map(source => `${source.title} (${source.state})`).join(', ')}`);
      s.check(sameSet(widget.types, ['Persoon']), `De widget toont ook andere types: ${widget.types.join(', ')}`);
      await s.step(`De widget zocht alleen in ${chosen.join(' en ')}, en toont alleen personen`, 400);
      await s.show('vtn-search .meta', 1000);
      await s.show('vtn-search .results__bar', 800);
      await s.show(s.page.locator('vtn-search .source').first().locator('.source__head'), 800);
      await s.show(s.page.locator('vtn-search .source').nth(1).locator('.source__head'), 1300);
    },
  },

  'AI-03': {
    checked: 'In de zoekwidget (voorbeeld van een beheersysteem) “Rubens” zoeken en bij een resultaat op “Kies” klikken vult het veld Vervaardiger met de gekozen term: zijn naam, zijn bron en zijn URI.',
    async run(s) {
      await s.open();
      await s.step('Het voorbeeld van een beheersysteem: het veld “Vervaardiger” is nog leeg');
      await s.click(s.page.locator('.cfg__main .seg__btn', {hasText: 'Beheersysteem'}));
      await s.show('.mock-field__picked', 1100);
      await s.step('Typ “Rubens” in de zoekwidget en zoek');
      await s.type('vtn-search input[type="search"]', 'Rubens');
      await s.click('vtn-search button[type="submit"]');
      await s.patiently('Even wachten: de widget bevraagt de bronnen…', () => s.page.waitForSelector('vtn-search section.results', {timeout: 45_000}));
      const first = s.page.locator('vtn-search li.term').first();
      s.check(await first.count() > 0, 'De widget gaf geen resultaten voor “Rubens”.');
      const term = await first.evaluate((item) => {
        const text = element => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
        const title = item.querySelector('.term__title').cloneNode(true);
        title.querySelector('.term__lang')?.remove();
        const source = item.closest('.source').querySelector('.source__title').cloneNode(true);
        source.querySelector('small')?.remove();
        return {uri: item.dataset.uri, label: text(title), source: text(source)};
      });
      await s.step(`Kies een resultaat uit de lijst: “${term.label}”`);
      await s.click(first.locator('[data-action="select"]'));
      const picked = await s.page.evaluate(() => {
        const text = selector => (document.querySelector(selector)?.textContent ?? '').replace(/\s+/g, ' ').trim();
        return {label: text('.mock-field__picked-label'), source: text('.mock-field__picked-source'), uri: text('.mock-field__picked-uri'), event: text('.cfg__event code')};
      });
      s.check(picked.label === term.label, `Het veld toont de naam “${picked.label}” in plaats van “${term.label}”.`);
      s.check(picked.source === term.source, `Het veld toont de bron “${picked.source}” in plaats van “${term.source}”.`);
      s.check(picked.uri === term.uri, `Het veld toont de URI “${picked.uri}” in plaats van ${term.uri}.`);
      s.check(picked.event.startsWith('vtn:select') && JSON.parse(picked.event.replace(/^vtn:\w+ /, '')).uri === term.uri, `De widget meldde: ${picked.event.slice(0, 120)}`);
      const pressed = await s.page.locator('vtn-search li.term').first().locator('[data-action="select"]').getAttribute('aria-pressed');
      s.check(pressed === 'true', 'De knop bij het gekozen resultaat staat niet op “Gekozen”.');
      await s.step('In de widget staat het resultaat op “Gekozen”', 400);
      await s.show(s.page.locator('vtn-search li.term').first(), 1300);
      await s.step(`Het veld Vervaardiger toont de keuze: ${picked.label} · ${picked.source} · ${picked.uri}`, 400);
      await s.show('.mock-field__picked', 2200);
    },
  },

  'AI-04': {
    checked: 'De stap Bewaren van de integratiegids toont een voorbeeld van wat een systeem bewaart: de URI, de naam (label), de bron, het type en de taal.',
    async run(s) {
      await s.open();
      const text = await s.page.locator('#bewaren > p').allTextContents();
      s.check(text.join(' ').includes('URI'), 'De stap Bewaren legt niet uit dat je de URI bewaart.');
      const sample = await s.loc('#bewaren .example__code').textContent();
      let stored = {};
      try {
        stored = JSON.parse(sample);
      } catch {
        s.check(false, 'Het voorbeeld onder Bewaren is geen leesbaar gegeven.');
      }
      for (const [key, name] of Object.entries({uri: 'URI', label: 'naam', source: 'bron', type: 'type', language: 'taal'})) {
        s.check(stored[key], `Het voorbeeld bevat geen ${name} (${key}).`);
      }
      s.check(/^https?:\/\//.test(stored.uri), `De URI in het voorbeeld is geen webadres: ${stored.uri}`);
      await s.step('Stap 5 van de integratiegids: wat je bewaart van een gekozen term');
      await s.show('#bewaren > h2', 800);
      await s.show('#bewaren > p', 1700);
      await s.step(`Het voorbeeld: URI, naam (“${stored.label}”), taal, bron en type`, 400);
      await s.show('#bewaren .example__code', 2600);
    },
  },

  'MO-01': {
    checked: 'Elke bron op de bronnenpagina toont “Beschikbaar” of “Niet beschikbaar”; de datum en het uur van de laatste controle staan in de tekst die verschijnt als je de status aanwijst (niet zichtbaar zonder aanwijzen).',
    async run(s) {
      await s.open();
      await s.page.waitForSelector('.source-card', {timeout: 45_000});
      const cards = await s.page.evaluate(() => [...document.querySelectorAll('.source-card')].map(card => ({
        name: card.querySelector('.source-card__title').textContent.replace(/\s+/g, ' ').trim(),
        status: card.querySelector('.source-card__status')?.textContent.trim() ?? '',
        hint: card.querySelector('.source-card__status')?.getAttribute('title') ?? '',
      })));
      s.check(cards.length > 0, 'De bronnenpagina toont geen bronnen.');
      for (const card of cards) {
        s.check(['Beschikbaar', 'Niet beschikbaar'].includes(card.status), `${card.name} toont “${card.status}”.`);
        s.check(/^Laatst gecontroleerd: \d{1,2}[-/.]\d{1,2}[-/.]\d{4}/.test(card.hint), `${card.name} noemt geen datum van de laatste controle (“${card.hint}”).`);
      }
      await s.step(`${cards.length} bronnen, elk met haar status rechts in de kop`);
      await s.show(s.page.locator('.source-card__head').nth(0), 1100);
      for (const index of [0, 1, cards.length - 1]) {
        const status = s.page.locator('.source-card__status').nth(index);
        await s.pointAt(status);
        await s.step(`${cards[index].name}: ${cards[index].status}. Bij aanwijzen: “${cards[index].hint}”`, 300);
        await s.show(status, 1700);
      }
    },
  },

  'MO-02': {
    checked: 'Na een zoekactie in alle bronnen heeft elke bron haar eigen blok met haar aantal resultaten, of met een melding als ze niets vond of niet antwoordde.',
    async run(s) {
      await s.open();
      const count = await s.searchAllSources();
      const blocks = await s.results();
      s.check(blocks.length === count, `Er zijn ${count} bronnen, maar ${blocks.length} blokken.`);
      for (const block of blocks) {
        if (block.state === 'ok') {
          s.check(Number.parseInt(block.label, 10) === block.terms.length && block.terms.length > 0, `${block.name} zegt “${block.label}” maar toont ${block.terms.length} termen.`);
        } else if (block.state === 'none') {
          s.check(block.label === 'Geen resultaten', `${block.name} meldt “${block.label}”.`);
        } else {
          s.check(['error', 'timeout'].includes(block.state) && block.notice.length > 20, `${block.name} heeft geen aantal en geen melding (“${block.label}”).`);
        }
      }
      await s.step(`Samen: ${await s.loc('.results__summary').textContent()}. Per bron staat het aantal in de kop`, 500);
      await s.show('.results__summary', 900);
      for (const [index, block] of blocks.entries()) {
        await s.caption(`${block.name}: ${block.state === 'ok' || block.state === 'none' ? block.label : `${block.label} (${block.notice.replace(' Wat betekent dit?', '')})`}`);
        await s.page.evaluate(() => window.__acceptatie.clear());
        await s.show(s.block(index).locator('.source__head'), 520);
      }
    },
  },

  'MO-05': {
    checked: 'Een klik op een dag van een bron toont elke meting van die dag met tijdstip, status (gelukt of mislukt) en responstijd; mislukte controles staan in een tabel met tijdstip en duur. Deels: het soort fout is niet nagekeken (volgens de lijst nog niet bewaard).',
    async run(s) {
      await s.open();
      await s.page.waitForSelector('.uptime__source', {timeout: 50_000});
      // Preferably a day on which a check failed: it shows both kinds of measurement.
      const withFailure = s.page.locator('.uptime__source:has(.uptime__slot.is-degraded:not([disabled]))').first();
      const source = await withFailure.count() > 0 ? withFailure : s.page.locator('.uptime__source').first();
      const slot = await withFailure.count() > 0 ? source.locator('.uptime__slot.is-degraded:not([disabled])').last() : source.locator('.uptime__slot:not([disabled])').last();
      const name = await source.locator('.uptime__name strong').textContent();
      await s.step(`Klik bij ${name.trim()} op een dag`);
      await s.click(slot);
      const day = source.locator('.uptime__day');
      await day.locator('.uptime__ticks li').first().waitFor({timeout: 30_000});
      const shown = await day.evaluate(panel => ({
        date: panel.querySelector('h3').textContent.trim(),
        average: [...panel.querySelectorAll('.uptime__day-stats div')].find(stat => stat.querySelector('dt').textContent.includes('antwoordtijd'))?.querySelector('dd').textContent.trim() ?? '',
        ticks: [...panel.querySelectorAll('.uptime__ticks li')].map(tick => ({title: tick.title, up: tick.classList.contains('is-up'), down: tick.classList.contains('is-down')})),
        failed: [...panel.querySelectorAll('.data-table tbody tr')].map(row => [...row.children].map(cell => cell.textContent.trim())),
        columns: [...panel.querySelectorAll('.data-table thead th')].map(cell => cell.textContent.trim()),
      }));
      s.check(shown.ticks.length > 0, 'De dag toont geen metingen.');
      for (const tick of shown.ticks) {
        s.check(tick.up !== tick.down, `Een meting heeft geen status: “${tick.title}”.`);
        s.check(tick.up ? /^\d{1,2}:\d{2} · \d+ ms$/.test(tick.title) : /^\d{1,2}:\d{2} · mislukt$/.test(tick.title), `Een meting mist haar tijdstip of responstijd: “${tick.title}”.`);
      }
      const failures = shown.ticks.filter(tick => tick.down).length;
      s.check(shown.failed.length === failures, `${failures} mislukte metingen, maar ${shown.failed.length} rijen in de tabel.`);
      s.check(shown.failed.every(row => /^\d{1,2}:\d{2}$/.test(row[0]) && /^\d+ ms$/.test(row[1])), 'Een mislukte controle mist haar tijdstip of duur.');
      s.check(/\d+ ms/.test(shown.average), 'De dag toont geen gemiddelde antwoordtijd.');
      await s.step(`${shown.date}: ${shown.ticks.length} metingen, gemiddelde antwoordtijd ${shown.average}`, 500);
      await s.show(day.locator('.uptime__day-stats'), 1500);
      const ticks = day.locator('.uptime__ticks li');
      const good = shown.ticks.findIndex(tick => tick.up);
      if (good >= 0) {
        await s.pointAt(ticks.nth(good));
        await s.step(`Elk blokje is één meting. Bij aanwijzen: “${shown.ticks[good].title}” (tijdstip en responstijd)`, 300);
        await s.show(ticks.nth(good), 1700);
      }
      if (failures > 0) {
        const bad = shown.ticks.findIndex(tick => tick.down);
        await s.pointAt(ticks.nth(bad));
        await s.step(`Een rode meting is mislukt: “${shown.ticks[bad].title}”`, 300);
        await s.show(ticks.nth(bad), 1400);
        await s.step(`De mislukte controles apart: ${shown.columns.join(', ').toLowerCase()}`, 400);
        await s.show(day.locator('.data-table'), 2000);
      }
    },
  },

  'DO-02': {
    checked: 'De integratiegids heeft voorbeeldvragen met de knop Uitvoeren voor zoeken in één bron, in meerdere bronnen en opzoeken op URI; een uitgevoerde vraag geeft termen terug, met hun naam in elke taal die de vraag opvraagt. Deels: “Laten kiezen” en “Bewaren” hebben geen vraag; de volledige documentatie volgt in het beheerportaal.',
    async run(s) {
      await s.open();
      const steps = await s.page.evaluate(() => [...document.querySelectorAll('.guide__step')].map(step => ({
        id: step.id,
        title: step.querySelector('h2').textContent.replace(/\s+/g, ' ').trim(),
        numbered: step.querySelector('.guide__number') !== null,
        code: step.querySelector('.example__code')?.textContent ?? '',
        run: step.querySelector('.example__bar .btn--primary')?.textContent.trim() ?? '',
      })).filter(step => step.numbered));
      const sourcesAsked = step => (step.code.match(/sources:\s*\[([^\]]*)\]/)?.[1].match(/"[^"]+"/g) ?? []).length;
      const runnable = steps.filter(step => step.run === 'Uitvoeren');
      const one = runnable.find(step => /\bterms\(/.test(step.code) && sourcesAsked(step) === 1);
      const several = runnable.find(step => /\bterms\(/.test(step.code) && sourcesAsked(step) > 1);
      const lookup = runnable.find(step => /\blookup\(/.test(step.code));
      s.check(one, 'Geen uitvoerbare voorbeeldvraag voor zoeken in één bron.');
      s.check(several, 'Geen uitvoerbare voorbeeldvraag voor zoeken in meerdere bronnen.');
      s.check(lookup, 'Geen uitvoerbare voorbeeldvraag voor opzoeken op URI.');
      const queries = steps.filter(step => /^\s*\{\s*(sources|terms|lookup)\b/.test(step.code));
      s.check(queries.every(step => step.run === 'Uitvoeren'), `Een voorbeeldvraag heeft geen knop Uitvoeren: ${queries.filter(step => step.run !== 'Uitvoeren').map(step => step.title).join(', ')}`);
      await s.step(`De integratiegids: ${steps.length} stappen, ${runnable.length} met een voorbeeldvraag die je kan uitvoeren`);
      await s.show('.faq__toc', 1500);
      for (const step of runnable) {
        await s.step(`Stap ${step.title.replace(/^(\d+) /, '$1: ')}, met de knop Uitvoeren`, 250);
        await s.show(`#${step.id} .example__bar .btn--primary`, 800);
      }
      await s.step(`Voer er één uit: ${one.title.replace(/^\d+ /, '')} (zoeken in één bron)`, 600);
      const {response, json} = await s.runExample(one.id);
      const entry = json.data?.terms?.[0];
      s.check(json.data?.terms?.length === 1 && entry.result?.__typename, 'De uitgevoerde voorbeeldvraag gaf geen antwoord van de bron.');
      await s.show(response, 1200);
      s.check(entry.result.terms?.length > 0, `De voorbeeldvraag van stap ${one.title.replace(/^(\d+) /, '$1, “')}” komt leeg terug: ${entry.source?.name ?? 'de bron'} geeft geen enkele term voor “${one.code.match(/query:\s*"([^"]+)"/)?.[1]}” (${entry.result.__typename}).`);
      // A question that asks the names in several languages has to show them: a term with a name in each of them.
      const asked = (one.code.match(/languages:\s*\[([^\]]*)\]/)?.[1] ?? '').split(/[\s,]+/).filter(Boolean);
      const named = (term, language) => term.prefLabel?.find?.(label => label.language === language && label.value)?.value;
      const inEach = entry.result.terms.find(term => asked.every(language => named(term, language)));
      s.check(asked.length === 0 || inEach, `De voorbeeldvraag vraagt de namen in ${asked.join(' en ')}, maar geen enkele term in het antwoord heeft een naam in elk van die talen.`);
      await s.step(asked.length > 1 ? `Het antwoord van de API staat eronder, elke naam met zijn taal: ${asked.map(language => `“${named(inEach, language)}” (${language})`).join(', ')}` : 'Het antwoord van de API staat eronder', 300);
      await s.show(response, 1800);
    },
  },

  'DO-03': {
    checked: 'De stap “Per veld de bronnen kiezen” legt uit hoe een systeem per veld de bronnen kiest en heeft een voorbeeldvraag die de bronnen ophaalt; uitgevoerd geeft ze de bronnen met hun URI en naam. Deels: de volledige documentatie volgt in het beheerportaal.',
    async run(s) {
      await s.open();
      const text = (await s.page.locator('#bronnen > p').allTextContents()).join(' ');
      s.check(text.length > 150 && /bronnen/.test(text) && /veld/.test(text), 'De stap legt niet uit hoe je per veld de bronnen kiest.');
      const code = await s.loc('#bronnen .example__code').textContent();
      s.check(/\bsources\b/.test(code), 'De voorbeeldvraag haalt geen bronnen op.');
      await s.step('Stap 1 van de integratiegids: de uitleg over bronnen kiezen per veld');
      await s.show('#bronnen > h2', 700);
      await s.show(s.page.locator('#bronnen > p').first(), 1600);
      await s.step('De voorbeeldvraag haalt de bronnen op, hier die met personen', 500);
      await s.show('#bronnen .example__code', 1300);
      await s.step('Klik op Uitvoeren', 600);
      const {response, json} = await s.runExample('bronnen');
      const sources = json.data?.sources ?? [];
      s.check(sources.length > 0 && sources.every(source => source.uri && source.name), 'Het antwoord bevat geen bronnen met URI en naam.');
      await s.step(`Het antwoord: ${sources.length} bronnen, zoals ${sources.slice(0, 2).map(source => source.name).join(' en ')}`, 300);
      await s.show(response, 2000);
    },
  },

  'DO-04': {
    checked: 'De stap Zoeken legt uit hoe je met een woord zoekt in één of meer bronnen en heeft een voorbeeldvraag met een zoekwoord; uitgevoerd geeft ze termen terug. Deels: de volledige documentatie volgt in het beheerportaal.',
    async run(s) {
      await s.open();
      const text = (await s.page.locator('#zoeken > p').allTextContents()).join(' ');
      s.check(text.length > 150 && /zoekterm|zoekwoord/.test(text) && /bronnen/.test(text), 'De stap legt niet uit hoe je met een woord in bronnen zoekt.');
      const code = await s.loc('#zoeken .example__code').textContent();
      const word = code.match(/query:\s*"([^"]+)"/)?.[1];
      s.check(word, 'De voorbeeldvraag heeft geen zoekwoord.');
      await s.step('Stap 2 van de integratiegids: de uitleg over zoeken');
      await s.show('#zoeken > h2', 700);
      await s.show('#zoeken > p', 1700);
      await s.step(`De voorbeeldvraag zoekt op het woord “${word}”`, 500);
      await s.show('#zoeken .example__code', 1300);
      await s.step('Klik op Uitvoeren', 600);
      const {response, json} = await s.runExample('zoeken');
      const found = (json.data?.terms ?? []).flatMap(entry => entry.result?.terms ?? []);
      s.check(found.length > 0, 'De voorbeeldvraag gaf geen termen terug.');
      s.check(found.some(term => JSON.stringify(term).includes(word)), `Geen van de termen in het antwoord noemt “${word}”.`);
      await s.step(`Het antwoord: ${found.length} termen voor “${word}”`, 300);
      await s.show(response, 2000);
    },
  },

  'DO-05': {
    checked: 'De stap “Opnieuw opzoeken” legt uit hoe je een bewaarde URI opnieuw opvraagt en heeft een voorbeeldvraag met URI’s; uitgevoerd geeft ze de term van de bekende URI en een melding voor de onbekende. Deels: de volledige documentatie volgt in het beheerportaal.',
    async run(s) {
      await s.open();
      const text = (await s.page.locator('#opzoeken > p').allTextContents()).join(' ');
      s.check(text.length > 80 && /URI/.test(text), 'De stap legt niet uit hoe je een URI opnieuw opzoekt.');
      const code = await s.loc('#opzoeken .example__code').textContent();
      const uris = code.match(/"https?:\/\/[^"]+"/g) ?? [];
      s.check(/\blookup\(/.test(code) && uris.length > 0, 'De voorbeeldvraag zoekt geen URI op.');
      await s.step('Stap 6 van de integratiegids: de uitleg over opnieuw opzoeken');
      await s.show('#opzoeken > h2', 700);
      await s.show(s.page.locator('#opzoeken > p').first(), 1500);
      await s.step(`De voorbeeldvraag zoekt ${uris.length} URI’s op: een bekende en een onbekende`, 500);
      await s.show('#opzoeken .example__code', 1300);
      await s.step('Klik op Uitvoeren', 600);
      const {response, json} = await s.runExample('opzoeken');
      const entries = json.data?.lookup ?? [];
      s.check(entries.length === uris.length, `Het antwoord heeft ${entries.length} URI’s in plaats van ${uris.length}.`);
      const term = entries.find(entry => entry.result?.__typename === 'Term');
      s.check(term?.result.prefLabel?.length > 0, 'Het antwoord bevat geen term met een naam.');
      s.check(entries.some(entry => /Error$/.test(entry.result?.__typename ?? '') || /Error$/.test(entry.source?.__typename ?? '')), 'De onbekende URI krijgt geen melding.');
      await s.step(`Het antwoord: “${[term.result.prefLabel].flat()[0]}” voor de bekende URI, een melding voor de onbekende`, 300);
      await s.show(response, 2000);
    },
  },

  'DO-06': {
    checked: 'De veelgestelde vragen leggen de twee foutmeldingen uit die een bron in de resultaten kan krijgen (niet bereikbaar: ServerError; niet op tijd: TimeoutError), en de stap “Fouten verwerken” van de integratiegids legt elke foutnaam uit.',
    async run(s) {
      await s.open();
      const answers = await s.page.evaluate(() => ['ServerError', 'TimeoutError'].map((id) => {
        const text = element => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
        const anchor = document.getElementById(id);
        return {id, question: text(anchor?.nextElementSibling), answer: text(anchor?.nextElementSibling?.nextElementSibling)};
      }));
      const messages = {ServerError: 'De terminologiebron is niet bereikbaar', TimeoutError: 'De terminologiebron reageerde niet op tijd'};
      for (const item of answers) {
        s.check(item.question.includes(messages[item.id]), `De veelgestelde vragen hebben geen vraag over de melding “${messages[item.id]}” (#${item.id}).`);
        s.check(item.answer.length > 100, `De uitleg bij “${messages[item.id]}” ontbreekt.`);
      }
      for (const item of answers) {
        await s.step(`De melding “${messages[item.id]}” (${item.id}) met haar uitleg`, 500);
        await s.show(s.page.locator(`#${item.id} + h3`), 900);
        await s.show(s.page.locator(`#${item.id} + h3 + p`), 1700);
      }
      await s.step('Ook de integratiegids heeft een stap over fouten', 500);
      await s.open('/nl/integratie#fouten');
      const names = await s.page.locator('#fouten li').allTextContents();
      for (const name of ['TimeoutError', 'ServerError', 'NotFoundError', 'SourceNotFoundError']) {
        const line = names.find(item => item.trim().startsWith(name));
        s.check(line && line.trim().length > name.length + 15, `De integratiegids legt ${name} niet uit.`);
      }
      await s.step('Stap 7, “Fouten verwerken”: elke foutnaam met wat ze betekent', 400);
      await s.show('#fouten > h2', 700);
      await s.show('#fouten ul', 2200);
    },
  },

  'DO-07': {
    checked: 'De statuspagina legt boven de lijst van bronnen uit wat de status betekent, hoe er gemeten wordt (hoe vaak, en wanneer een dag als bereikbaar telt) en wat de kleuren van de dagen betekenen.',
    async run(s) {
      await s.open();
      await s.page.waitForSelector('.uptime__source', {timeout: 50_000});
      const page = await s.page.evaluate(() => {
        const text = element => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
        const list = document.querySelector('.uptime__list');
        const above = element => Boolean(element && list.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_PRECEDING);
        const lead = document.querySelector('.page__lead');
        const how = document.querySelector('.uptime__how');
        const legend = document.querySelector('.uptime__legend');
        return {lead: text(lead), leadAbove: above(lead), how: text(how), howAbove: above(how), legend: text(legend), legendAbove: above(legend)};
      });
      s.check(page.lead.length > 80 && /bereikbaar/.test(page.lead) && page.leadAbove, 'Boven de lijst staat geen uitleg over de status.');
      s.check(/minuten/.test(page.how) && /bereikbaar/.test(page.how), 'De pagina legt niet uit hoe er gemeten wordt.');
      s.check(['Bereikbaar', 'Deels bereikbaar', 'Niet bereikbaar', 'Niet gemeten'].every(meaning => page.legend.includes(meaning)), `De legende noemt niet elke kleur van de dagen: “${page.legend}”.`);
      await s.step('Boven de lijst: wat de status van een bron zegt');
      await s.show('.page__lead', 1800);
      await s.show('.uptime__banner', 900);
      await s.step(page.howAbove ? 'Ook boven de lijst: hoe er gemeten wordt, en wanneer een dag als bereikbaar telt' : 'De uitleg over de metingen staat helemaal onderaan, onder de lijst van bronnen', 500);
      await s.show('.uptime__how', 2400);
      s.check(page.howAbove, 'De uitleg over de metingen (“Elke 5 minuten stellen we elke bron één testvraag…”, wanneer een dag als bereikbaar telt) staat onder de lijst van bronnen, niet erboven; boven de lijst staat alleen de inleiding over de status.');
      await s.step(page.legendAbove ? 'En wat de kleuren van de dagen betekenen' : 'De legende van de kleuren staat onder de lijst van bronnen', 300);
      await s.show('.uptime__legend', 1300);
      s.check(page.legendAbove, 'De betekenis van de kleuren (de legende) staat onder de lijst van bronnen, niet erboven.');
      await s.step('Daarna volgt de lijst: per bron een rij dagen in die kleuren', 300);
      await s.show(s.page.locator('.uptime__source').first(), 1600);
    },
  },
};

// ---- the run ------------------------------------------------------------------------------------------------

async function readList(source) {
  if (/^https?:\/\//.test(source)) {
    const response = await fetch(source);
    if (!response.ok) {
      throw new Error(`De acceptatielijst is niet op te halen (${response.status}): ${source}`);
    }
    return response.json();
  }
  return JSON.parse(fs.readFileSync(source, 'utf8'));
}

async function launch() {
  const from = process.env.PLAYWRIGHT_FROM ?? DEFAULT_PLAYWRIGHT;
  let chromium;
  try {
    ({chromium} = createRequire(from)('playwright'));
  } catch {
    throw new Error(`Playwright is niet te laden via ${from}. Zet PLAYWRIGHT_FROM op de package.json van een project met playwright.`);
  }
  try {
    return await chromium.launch({headless: true});
  } catch (error) {
    // The Chromium of that Playwright version is not installed: the installed Chrome can stand in for it.
    console.error(`Chromium van Playwright start niet (${String(error.message).split('\n')[0]}); Chrome wordt geprobeerd.`);
    return chromium.launch({headless: true, channel: 'chrome'});
  }
}

function firstLine(error) {
  const message = String(error?.message ?? error).split('\n')[0].replace(/\u001b\[\d+m/g, '');
  return error instanceof Failed ? message : `De stap lukte niet in de interface: ${message}`;
}

/** Runs one test in its own browser context and returns the result with the recording still to convert. */
async function runTest(browser, test, videoDir) {
  const scenario = SCENARIOS[test.id];
  const context = await browser.newContext({
    viewport: VIEWPORT,
    recordVideo: {dir: videoDir, size: VIEWPORT},
    locale: 'nl-BE',
    timezoneId: 'Europe/Brussels',
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  // The feedback widget writes to the client's board: its script is never loaded, and nothing goes to its host.
  await context.route(url => /feedback-widget/.test(url.pathname) || /(^|\.)blackbadge\.studio$/.test(url.hostname), route => route.abort());
  await context.addInitScript(overlay, {heading: `${test.id} · ${test.title}`, opening: 'De pagina van de test opent…'});
  context.setDefaultTimeout(25_000);
  // The recording starts while the tab is being made, so the clock starts before it.
  const startedAt = Date.now();
  const page = await context.newPage();
  const stage = new Stage(page, test);
  let error = '';
  let watchdog;
  try {
    if (!scenario) {
      throw new Failed('Voor dit punt van de lijst is er nog geen scenario in e2e/acceptatie.mjs.');
    }
    await Promise.race([
      scenario.run(stage),
      new Promise((_, reject) => { watchdog = setTimeout(() => reject(new Failed('Het scenario duurde langer dan drie minuten.')), 180_000); }),
    ]);
    await stage.page.evaluate(() => window.__acceptatie?.clear()).catch(() => {});
    await stage.caption(scenario.checked, 'ok');
    await page.waitForTimeout(3000);
  } catch (reason) {
    error = firstLine(reason);
    await stage.caption(error, 'fail');
    await page.waitForTimeout(3500).catch(() => {});
  } finally {
    clearTimeout(watchdog);
  }
  const video = page.video();
  await context.close();
  return {
    ok: !error,
    error,
    checked: scenario?.checked ?? '',
    recording: await video.path(),
    // The recording starts with the empty tab; the clip starts when the first page stands, so that its first
    // frame (what a player shows before it plays) is the page and not a white screen.
    skip: Math.max(0, ((stage.readyAt || startedAt) - startedAt) / 1000 + 0.25),
  };
}

function toMp4(recording, skip, target) {
  const converted = spawnSync(FFMPEG, [
    '-y', '-loglevel', 'error', '-ss', skip.toFixed(2), '-i', recording,
    '-an', '-c:v', 'libx264', '-preset', 'slow', '-crf', '31', '-pix_fmt', 'yuv420p', '-vf', 'fps=20',
    '-movflags', '+faststart', target,
  ], {encoding: 'utf8'});
  if (converted.status !== 0) {
    throw new Error(`ffmpeg kon de clip niet maken: ${converted.stderr || converted.error?.message}`);
  }
  const probed = spawnSync(path.join(path.dirname(FFMPEG), 'ffprobe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', target], {encoding: 'utf8'});
  return Number.parseFloat(probed.stdout) || 0;
}

async function main() {
  const list = await readList(LIST);
  const all = list.tests.filter(test => test.group === 'ui');
  const unknown = (args.only ?? []).filter(id => !all.some(test => test.id === id));
  if (unknown.length > 0) {
    throw new Error(`Geen ui-test met dit nummer in de lijst: ${unknown.join(', ')}`);
  }
  const tests = args.only ? all.filter(test => args.only.includes(test.id)) : all;

  fs.mkdirSync(OUT, {recursive: true});
  const resultFile = path.join(OUT, 'resultaat.json');
  let earlier = {};
  if (args.only && fs.existsSync(resultFile)) {
    const previous = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
    earlier = previous.site === BASE ? previous.tests : {};
  }

  const videoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'acceptatie-'));
  const browser = await launch();
  const results = {};
  console.log(`${tests.length} ${tests.length === 1 ? 'punt' : 'punten'} tegen ${BASE}\n`);
  try {
    for (const test of tests) {
      const outcome = await runTest(browser, test, videoDir);
      const target = path.join(OUT, `${test.id}.mp4`);
      const seconds = toMp4(outcome.recording, outcome.skip, target);
      results[test.id] = {
        ok: outcome.ok,
        title: test.title,
        checked: outcome.checked,
        seconds: Math.round(seconds * 10) / 10,
        video: `/acceptatie/${test.id}.mp4`,
        ...(outcome.ok ? {} : {error: outcome.error}),
      };
      const size = `${Math.round(fs.statSync(target).size / 1024)} kB`.padStart(7);
      console.log(`${outcome.ok ? 'PASS' : 'FAIL'}  ${test.id}  ${seconds.toFixed(1).padStart(5)} s ${size}  ${test.title}${outcome.ok ? '' : `\n      ${outcome.error}`}`);
    }
  } finally {
    await browser.close();
    fs.rmSync(videoDir, {recursive: true, force: true});
  }

  // In the order of the list; a partial run keeps what it did not run.
  const merged = Object.fromEntries(all.map(test => [test.id, results[test.id] ?? earlier[test.id]]).filter(([, result]) => result));
  fs.writeFileSync(resultFile, `${JSON.stringify({ranAt: new Date().toISOString(), site: BASE, tests: merged}, null, 2)}\n`);

  const failed = Object.values(results).filter(result => !result.ok).length;
  console.log(`\n${tests.length - failed} geslaagd, ${failed} niet geslaagd. Clips en resultaat.json in ${OUT}`);
  process.exitCode = failed > 0 ? 1 : 0;
}

main().catch((error) => {
  console.error(error.message ?? error);
  process.exitCode = 2;
});
