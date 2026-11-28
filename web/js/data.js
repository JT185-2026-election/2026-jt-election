// Data loading, decoding and shared aggregations (2026 + 2022).

const cache = {};
export const LEVELS = [
  { key: 'mayor', name: '縣市長', full: '直轄市長、縣市長' },
  { key: 'council', name: '議員', full: '直轄市議員、縣市議員' },
  { key: 'township', name: '鄉鎮市長', full: '鄉鎮市長、直轄市原住民區長' },
  { key: 'rep', name: '代表', full: '鄉鎮市民代表、原住民區民代表' },
  { key: 'village', name: '村里長', full: '村里長' },
];

// ---- parties ---------------------------------------------------------------
const PARTY = {
  中國國民黨: { key: 'kmt', short: '國民黨' },
  民主進步黨: { key: 'dpp', short: '民進黨' },
  台灣民眾黨: { key: 'tpp', short: '民眾黨' },
  時代力量: { key: 'npp', short: '時代力量' },
  新黨: { key: 'np', short: '新黨' },
  無黨籍: { key: 'ind', short: '無黨籍' },
  其他候選人: { key: 'rest', short: '其他候選人' },
  其他政黨: { key: 'other', short: '其他政黨' },
};
export const MAJOR = ['中國國民黨', '民主進步黨', '台灣民眾黨', '時代力量', '新黨', '無黨籍'];
export const partyKey = (p) => (PARTY[p] ? PARTY[p].key : 'other');
export const partyShort = (p) => (PARTY[p] ? PARTY[p].short : p);
export const partyColor = (p) => `var(--p-${partyKey(p)})`;
/** text-safe (>= 4.5:1) variant of the party color, for names */
export const partyText = (p) => `var(--pt-${partyKey(p)})`;
export const partyDarkText = (p) => ['npp', 'tpp', 'ind', 'rest'].includes(partyKey(p));
export const partyOrder = (a, b) => {
  const ia = MAJOR.indexOf(a), ib = MAJOR.indexOf(b);
  return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b, 'zh-Hant');
};

// ---- loading ---------------------------------------------------------------
async function getJSON(url) {
  // revalidate every time (cheap 304s) so meta and data never come from different builds
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
}
const dir = (year) => (year === '2026' ? 'data/' : `data/${year}/`);

export let META = null; // 2026 meta: names, counties, coverage
const metas = {};
export function loadMeta(year = '2026') {
  if (!metas[year])
    metas[year] = getJSON(`${dir(year)}meta.json`).then((m) => {
      if (year === '2026') {
        m.countyByCode = Object.fromEntries(m.counties.map((c) => [c.code, c]));
        META = m;
      }
      return m;
    });
  return metas[year];
}

export const raceKey = (level, r) =>
  ({
    mayor: () => r.county,
    council: () => `${r.county}|${r.kind}|${r.y}`,
    township: () => `${r.county}|${r.code}`,
    rep: () => `${r.county}|${r.code}|${r.kind}|${r.y}`,
    village: () => `${r.county}|${r.code}|${r.v}`,
  })[level]();
/** the area a person "belongs" to when matching candidates across years */
const personArea = (level, r) => ({ mayor: r.county, council: r.county, township: r.county + r.code, rep: r.county + r.code, village: `${r.county}${r.code}${r.v}` })[level];

export async function load(level, year = '2026') {
  const ck = year + level;
  if (cache[ck]) return cache[ck];
  cache[ck] = (async () => {
    await loadMeta('2026');
    const meta = await loadMeta(year);
    const rows = await getJSON(`${dir(year)}${level}.json`);
    return rows.map((r, i) => {
      r.id = i;
      r.level = level;
      r.year = year;
      r.cands = r.cands.map((c) => ({
        no: c[0], name: c[1], female: c[2] === 1, votes: c[3], pct: c[4],
        party: meta.parties[c[5]] || '無黨籍', elected: c[6] === 1, mark: c[7] || '', incumbent: c[8] === 1,
      }));
      r.cands.sort((a, b) => b.votes - a.votes || a.no - b.no);
      const t = r.turnout;
      r.turnout = t ? { electors: t[0], ballots: t[1], valid: t[2], invalid: t[3], turnout: t[4] } : null;
      (r.districts || []).forEach((d) => {
        const x = d.turnout;
        d.turnout = x ? { electors: x[0], ballots: x[1], valid: x[2], invalid: x[3], turnout: x[4] } : null;
      });
      r.countyName = countyName(r.county);
      r.seats = r.seats || r.cands.filter((c) => c.elected).length || 1;
      r.contested = r.cands.length > r.seats;
      r.total = r.cands.reduce((s, c) => s + c.votes, 0);
      r.key = raceKey(level, r);
      return r;
    });
  })();
  return cache[ck];
}

export const loadAll = (year = '2026') => Promise.all(LEVELS.map((l) => load(l.key, year)));

/**
 * For 2026 candidates: were they elected (won22) / did they run (ran22) in 2022
 * at the same level and area? Matched by name within the area.
 */
const annotated = {};
export function annotateReturning(level) {
  if (!annotated[level])
    annotated[level] = (async () => {
      const [now, old] = await Promise.all([load(level, '2026'), load(level, '2022')]);
      const won22 = new Set(old.flatMap((r) => r.cands.filter((c) => c.elected).map((c) => `${personArea(level, r)}|${c.name}`)));
      const ran22 = new Set(old.flatMap((r) => r.cands.map((c) => `${personArea(level, r)}|${c.name}`)));
      for (const r of now)
        for (const c of r.cands) {
          const k = `${personArea(level, r)}|${c.name}`;
          c.won22 = won22.has(k);
          c.ran22 = ran22.has(k);
        }
    })();
  return annotated[level];
}

let geoP = null;
export function loadGeo() {
  if (!geoP)
    geoP = getJSON('data/geo/towns-mercator-10t.json').then((topo) => ({
      towns: topojson.feature(topo, topo.objects.towns),
      counties: topojson.feature(topo, topo.objects.counties),
      countyMesh: topojson.mesh(topo, topo.objects.towns, (a, b) => a.properties.COUNTYCODE !== b.properties.COUNTYCODE),
      insets: topojson.feature(topo, topo.objects.compBorders),
    }));
  return geoP;
}

// ---- coverage (2026 may still be partially loaded for some levels) -------------
export function coverageOf(level) {
  const exp = (META.expected || {})[level] || META.counts[level];
  return { got: META.counts[level], exp, complete: META.counts[level] >= exp };
}
/** Towns whose 2026 races of this level are all loaded; null = level complete. */
export function completeTowns(level, races26) {
  if (coverageOf(level).complete) return null;
  const expT = (META.expectedTown || {})[level];
  if (!expT) return null;
  const got = new Map();
  for (const r of races26) got.set(r.county + r.code, (got.get(r.county + r.code) || 0) + 1);
  return new Set(Object.keys(expT).filter((t) => got.get(t) === expT[t]));
}

// ---- names -----------------------------------------------------------------
export const countyName = (code) => (META.countyByCode[code] || {}).name || code;
export const districtName = (county, d) => (META.districts[county] || {})[d] || d;
export const raceTitle = (r) => {
  switch (r.level) {
    case 'mayor': return r.name;
    case 'council': return `${r.countyName} ${r.label}`;
    case 'township': return `${r.countyName}${r.name}`;
    case 'rep': return `${r.countyName}${r.dname}${r.label && r.label.startsWith('第') ? ` ${r.label}` : ''}`;
    case 'village': return `${r.countyName}${r.dname}${r.name}`;
  }
  return '';
};

// ---- aggregations ----------------------------------------------------------
export function partyTotals(races) {
  const m = new Map();
  for (const r of races)
    for (const c of r.cands) {
      let t = m.get(c.party);
      if (!t) m.set(c.party, (t = { party: c.party, seats: 0, cands: 0, votes: 0, female: 0, femaleSeats: 0 }));
      t.cands++;
      t.votes += c.votes;
      if (c.elected) t.seats++;
      if (c.female) { t.female++; if (c.elected) t.femaleSeats++; }
    }
  return [...m.values()].sort((a, b) => b.seats - a.seats || b.votes - a.votes);
}

export function foldParties(totals, keep = MAJOR) {
  const out = [], other = { party: '其他政黨', seats: 0, cands: 0, votes: 0, female: 0, femaleSeats: 0 };
  for (const t of totals) {
    if (keep.includes(t.party)) out.push(t);
    else for (const k of ['seats', 'cands', 'votes', 'female', 'femaleSeats']) other[k] += t[k];
  }
  if (other.cands) out.push(other);
  return out.sort((a, b) => partyOrder(a.party, b.party));
}

export const winners = (r) => r.cands.filter((c) => c.elected);
export const winner = (r) => r.cands.find((c) => c.elected) || r.cands[0];
/** 政黨輪替: different winner AND different party (same person switching party is not a flip) */
export function isFlip(oldR, newR) {
  if (!oldR || !newR || !oldR.cands?.length || !newR.cands?.length) return false;
  const a = winner(oldR), b = winner(newR);
  return a.party !== b.party && a.name !== b.name;
}
/** same winner name, different party label */
export function partySwitch(oldR, newR) {
  if (!oldR || !newR || !oldR.cands?.length || !newR.cands?.length) return false;
  const a = winner(oldR), b = winner(newR);
  return a.name === b.name && a.party !== b.party;
}
export function margin(r) {
  const [a, b] = r.cands;
  if (!a) return 0;
  return b ? a.pct - b.pct : 100;
}

export function groupBy(arr, fn) {
  const m = new Map();
  for (const x of arr) {
    const k = fn(x);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(x);
  }
  return m;
}

export function sumTurnout(races) {
  const t = { electors: 0, ballots: 0, valid: 0, invalid: 0 };
  for (const r of races) if (r.turnout) for (const k in t) t[k] += r.turnout[k];
  t.turnout = t.electors ? (t.ballots / t.electors) * 100 : 0;
  return t;
}

/** town code (county5+district3) -> Map(party -> votes), from district breakdowns */
export function townPartyVotes(races) {
  const out = new Map();
  for (const r of races)
    for (const d of r.districts || []) {
      const byNo = [...r.cands].sort((a, b) => a.no - b.no);
      const code = r.county + d.code;
      const m = out.get(code) || new Map();
      d.votes.forEach((v, i) => { const p = byNo[i]?.party; if (p) m.set(p, (m.get(p) || 0) + v); });
      out.set(code, m);
    }
  return out;
}
export function shareIn(m, party) {
  if (!m) return null;
  let tot = 0;
  m.forEach((v) => (tot += v));
  return tot ? ((m.get(party) || 0) / tot) * 100 : null;
}

// ---- formatting ------------------------------------------------------------
const nf = new Intl.NumberFormat('zh-TW');
export const fmt = (n) => (n == null ? '–' : nf.format(Math.round(n)));
export const pct = (n, d = 1) => (n == null || isNaN(n) ? '–' : `${n.toFixed(d)}%`);
export const compact = (n) =>
  n >= 1e8 ? `${(n / 1e8).toFixed(2)} 億` : n >= 1e4 ? `${(n / 1e4).toFixed(n >= 1e6 ? 0 : 1)} 萬` : fmt(n);
/** signed number: +3 / −2 / ±0 */
export const signed = (n, d = 0) => (Math.abs(n) < 0.5 * 10 ** -d ? '±0' : n > 0 ? `+${n.toFixed(d)}` : `−${Math.abs(n).toFixed(d)}`);
