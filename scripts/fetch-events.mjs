#!/usr/bin/env node
import './failures.mjs';
import { spawnSync } from 'node:child_process';
import { parsePoeMonths, parsePoeEvents, parseSquarespaceEvents, parseNwacIcal, parseCivicPlusRss, parseBiblioCommonsEvents, parseJsonLdEvents, parseMillCreekEvents, millCreekTime } from './sources.mjs';
import { CITY } from './badges.mjs';
import { build, tmPages, tmEvent, keepPrimary, BROWSER_UA, WINDOW_DAYS } from './build.mjs';

const TM_ROOM_IDS = new Set(Object.values(CITY.venues).filter((v) => v.tm).map((v) => v.tm.id));
async function ticketmasterEverett() {
  const rows = (await tmPages({ city: 'Everett', stateCode: 'WA' }, 'Everett sweep'))
    .filter((e) => !TM_ROOM_IDS.has(e._embedded?.venues?.[0]?.id))
    .filter((e) => !/parking/i.test(e.name || ''));
  return keepPrimary(rows).map((e) => tmEvent(e, (e._embedded?.venues?.[0]?.name || 'Everett').trim(), e.url || 'https://www.ticketmaster.com/'));
}

const POE_DB = 'https://www.portofeverett.com/calendar_app/db/';
async function portOfEverett() {
  const idx = await fetch(`${POE_DB}calendar_1_activemonth_list.xml`, { headers: { 'user-agent': BROWSER_UA } });
  if (!idx.ok) { console.error(`Port of Everett month index HTTP ${idx.status}`); return []; }
  const nowYm = new Date().toISOString().slice(0, 7).replace('-', '');
  const horizonYm = new Date(Date.now() + WINDOW_DAYS * 86400e3).toISOString().slice(0, 7).replace('-', '');
  const months = parsePoeMonths(await idx.text()).filter((m) => m >= nowYm && m <= horizonYm);
  const events = [];
  for (const ym of months) {
    try {
      const r = await fetch(`${POE_DB}calendar_1_activemonthsdata_${ym.slice(0, 4)}-${ym.slice(4)}.xml`, { headers: { 'user-agent': BROWSER_UA } });
      if (!r.ok) { console.error(`Port of Everett ${ym} HTTP ${r.status}`); continue; }
      for (const e of parsePoeEvents(await r.text())) {
        events.push({ venue: 'Port of Everett', ...e, url: 'https://www.portofeverett.com/calendar.php' });
      }
    } catch (err) {
      console.error(`Port of Everett ${ym} failed:`, err.message);
    }
  }
  console.log(`Port of Everett: ${events.length} occurrences from ${months.length} months`);
  return events;
}

const NWAC_SPORTS = { mbkb: "Men's Basketball", wbkb: "Women's Basketball", msoc: "Men's Soccer", wsoc: "Women's Soccer", wvball: "Women's Volleyball", bsb: 'Baseball', sball: 'Softball' };
function academicYear(d = new Date()) { const y = d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1; return `${y}-${String(y + 1).slice(2)}`; }
async function nwacTrojans() {
  const year = academicYear(), out = [];
  let listed = 0;
  for (const [code, sport] of Object.entries(NWAC_SPORTS)) {
    const url = `https://nwacsports.com/sports/${code}/${year}/schedule?print=ical`;
    try {
      const r = await fetch(url, { headers: { 'user-agent': BROWSER_UA } });
      if (r.status === 404) continue;
      if (!r.ok) { console.error(`NWAC ${sport} HTTP ${r.status}`); continue; }
      const evs = parseNwacIcal(await r.text(), { sport });
      listed++;
      out.push(...evs);
    } catch (err) { console.error(`NWAC ${sport} failed:`, err.message); }
  }
  console.log(`NWAC Trojans: ${out.length} home games across ${listed} sports (${year})`);
  return out;
}

function squarespace(label, base, path, venue) {
  return async function () {
    const res = await fetch(`${base}${path}?format=json`, { headers: { 'user-agent': BROWSER_UA } });
    if (!res.ok) { console.error(`${label} HTTP ${res.status}`); return []; }
    const events = parseSquarespaceEvents(await res.json(), { base, fallbackVenue: 'Everett', venue });
    console.log(`${label}: ${events.length} upcoming`);
    return events;
  };
}
const everettMusicInitiative = squarespace('Everett Music Initiative', 'https://www.everettmusicinitiative.com', '/shows');
const lateShiftEverett = squarespace('Late Shift Everett', 'https://www.lateshifteverett.com', '/eventscalendar');
const schackArtCenter = squarespace('Schack Art Center', 'https://www.schack.org', '/classes-workshops-events', 'Schack Art Center');
const scuttlebuttBrewing = squarespace('Scuttlebutt Brewing', 'https://www.scuttlebuttbrewing.com', '/events', 'Scuttlebutt Brewing');

const CFFI = new URL('./cffi-fetch.py', import.meta.url).pathname;
async function fetchText(url, label, { walled = false } = {}) {
  if (walled) {
    for (const [cmd, args] of [['uv', ['run', '--quiet', CFFI, url]], ['python3', [CFFI, url]]]) {
      const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64e6 });
      if (r.status === 0 && r.stdout) return r.stdout;
    }
  }
  const res = await fetch(url, { headers: { 'user-agent': BROWSER_UA } });
  if (!res.ok) throw new Error(`${label} HTTP ${res.status}`);
  return res.text();
}

function civicPlus(label, host, venue, { walled = false, reroute } = {}) {
  return async function () {
    const xml = await fetchText(`https://${host}/RSSFeed.aspx?ModID=58&CID=All-calendar.xml`, label, { walled });
    let events = parseCivicPlusRss(xml, { venue });
    if (reroute) events = events.map(reroute);
    console.log(`${label}: ${events.length} events`);
    return events;
  };
}
const toLibrary = (e) => (/\b(?:Main Library|Evergreen Branch)\b/.test(e.title) ? { ...e, venue: 'Everett Public Library' } : e);
const everettPublicLibrary = civicPlus('Everett Public Library', 'epls.org', 'Everett Public Library');
const cityOfEverett = civicPlus('City of Everett', 'www.everettwa.gov', 'City of Everett', { walled: true, reroute: toLibrary });
const cityOfMarysville = civicPlus('City of Marysville', 'www.marysvillewa.gov', 'City of Marysville');
const cityOfMukilteo = civicPlus('City of Mukilteo', 'www.mukilteowa.gov', 'City of Mukilteo');
const cityOfSnohomish = civicPlus('City of Snohomish', 'www.snohomishwa.gov', 'City of Snohomish');

const SNO_ISLE_BRANCHES = { 23: 'Mukilteo', 29: 'Mariner', 20: 'Mill Creek', 25: 'Snohomish', 16: 'Lake Stevens', 19: 'Marysville', 18: 'Lynnwood', 13: 'Edmonds' };
async function snoIsleLibraries() {
  const out = [];
  let pages = 1;
  for (let page = 1; page <= pages && page <= 40; page++) {
    const r = await fetch(`https://gateway.bibliocommons.com/v2/libraries/sno-isle/events?limit=100&page=${page}`, { headers: { 'user-agent': BROWSER_UA } });
    if (!r.ok) { console.error(`Sno-Isle page ${page} HTTP ${r.status}`); break; }
    const data = await r.json();
    out.push(...parseBiblioCommonsEvents(data, { venue: 'Sno-Isle Libraries', branches: SNO_ISLE_BRANCHES }));
    pages = data?.events?.pagination?.pages || 1;
  }
  console.log(`Sno-Isle Libraries: ${out.length} events at ${Object.keys(SNO_ISLE_BRANCHES).length} branches (${pages} pages)`);
  return out;
}

const RECENT = new Date(Date.now() - 7 * 86400e3).toISOString().slice(0, 10);
const notStale = (events) => events.filter((e) => e.date >= RECENT);

async function historicDowntownSnohomish() {
  const base = 'https://www.historicdowntownsnohomish.org';
  const cal = await fetchText(`${base}/calendar`, 'Historic Downtown Snohomish');
  const slugs = [...new Set([...cal.matchAll(/event-details\/([a-z0-9-]+)/g)].map((m) => m[1]))];
  const out = [];
  for (const slug of slugs) {
    try { out.push(...parseJsonLdEvents(await fetchText(`${base}/event-details/${slug}`, slug), { venue: 'Historic Downtown Snohomish' })); }
    catch (err) { console.error(`Historic Downtown Snohomish ${slug}:`, err.message); }
  }
  console.log(`Historic Downtown Snohomish: ${out.length} events from ${slugs.length} pages`);
  return notStale(out);
}

async function cityOfMillCreek() {
  const base = 'https://millcreekwa.gov';
  const events = parseMillCreekEvents(await fetchText(`${base}/events`, 'City of Mill Creek'), { venue: 'City of Mill Creek', base });
  for (const e of events) {
    try { e.time = millCreekTime(await fetchText(e.url, e.title)); } catch (err) { console.error(`Mill Creek ${e.title}:`, err.message); }
  }
  console.log(`City of Mill Creek: ${events.length} events`);
  return events;
}

async function historicEverettTheatre() {
  const html = await fetchText('https://www.songkick.com/venues/823286-historic-everett-theatre', 'Historic Everett Theatre', { walled: true });
  const events = notStale(parseJsonLdEvents(html, { venue: 'Historic Everett Theatre', at: /historic everett/i, titleStrip: /\s*@\s*Historic Everett Theatre\s*$/i }));
  console.log(`Historic Everett Theatre (Songkick): ${events.length} upcoming`);
  return events;
}

await build({
  feedUrl: 'https://everett.here.events/events.json',
  archiveUrl: 'https://raw.githubusercontent.com/sfosdal/everett-events/archive/events-archive.json',
  feedUrlOld: 'https://fosdal.net/everett-events/events.json',
  cityFeedsSecond: true,
  primary: (s) => [
    ...s.tmFirst,
    ...s.feedsFirst,
    ticketmasterEverett,
    portOfEverett,
    nwacTrojans,
    everettPublicLibrary, cityOfEverett, cityOfMarysville, cityOfMukilteo, cityOfSnohomish,
    snoIsleLibraries, historicDowntownSnohomish, cityOfMillCreek, schackArtCenter, historicEverettTheatre,
  ],
  secondary: (s) => [everettMusicInitiative, lateShiftEverett, scuttlebuttBrewing, ...s.tmSecond, ...s.feedsSecond],
});
