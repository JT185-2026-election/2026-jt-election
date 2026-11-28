// 2026 全國性公民投票（獨立分頁，不隨年份切換改變）
import { fmt, pct } from './data.js?v=20261129063433';
import { h, kpi, select } from './ui.js?v=20261129063433';

let dataPromise = null;
const loadReferendum = () => {
  if (!dataPromise)
    dataPromise = fetch('data/referendum.json', { cache: 'no-cache' }).then((r) => {
      if (!r.ok) throw new Error(`referendum.json: HTTP ${r.status}`);
      return r.json();
    }).catch((e) => { dataPromise = null; throw e; });
  return dataPromise;
};

const share = (x, k) => (x.valid ? (x[k] / x.valid) * 100 : 0);
const gapText = (x) => `${x.yes >= x.no ? '同意' : '不同意'}多 ${fmt(Math.abs(x.yes - x.no))} 票（${Math.abs(share(x, 'yes') - share(x, 'no')).toFixed(2)}%）`;

/** 同意 / 不同意 head-to-head on the same 0–100% scale as the mayor cards */
function ballotBars(x) {
  const lead = x.yes >= x.no ? 'yes' : 'no';
  return h('div', { class: 'race-bars' }, [['yes', '同意'], ['no', '不同意']].map(([k, label]) => {
    const p = share(x, k);
    return h('div', { class: 'rb-row' },
      h('div', { class: 'rb-head' },
        h('span', { class: `ref-label ${k}${lead === k ? ' lead' : ''}`, text: label }),
        h('span', null, h('b', { class: 'rb-pct', text: pct(p, 2) }), h('span', { class: 'rb-votes', text: fmt(x[k]) }))),
      h('div', { class: 'rb-track', role: 'img', 'aria-label': `${label} ${pct(p, 2)}` },
        h('div', { class: `rb-bar ref-bar ${k}`, style: { width: `${p}%` } }),
        h('div', { class: 'rb-mid' })));
  }));
}

export async function renderReferendum(main) {
  const d = await loadReferendum();
  const n = d.national;
  const order = new Map(d.counties.map((c, i) => [c.county, i]));
  const sorts = {
    area: (a, b) => order.get(a.county) - order.get(b.county),
    yesDesc: (a, b) => share(b, 'yes') - share(a, 'yes'),
    yesAsc: (a, b) => share(a, 'yes') - share(b, 'yes'),
    turnout: (a, b) => b.turnout - a.turnout,
  };
  const state = { county: '', sort: 'area' };
  const cards = h('div', { class: 'races' });
  const count = h('span', { class: 'small muted' });
  const draw = () => {
    const rows = d.counties.filter((c) => !state.county || c.county === state.county).sort(sorts[state.sort]);
    cards.replaceChildren(...rows.map((c) => h('div', { class: 'race' },
      h('div', { class: 'race-top' }, h('h3', { text: c.name }), h('span', { class: 'tag', text: gapText(c) })),
      ballotBars(c),
      h('div', { class: 'race-meta' }, h('span', { text: `投票率 ${pct(c.turnout, 2)}` })))));
    count.textContent = `顯示 ${rows.length} / ${d.counties.length} 縣市`;
  };
  draw();

  main.replaceChildren(
    h('div', { class: 'page-head' }, h('div', null,
      h('p', { class: 'eyebrow', text: `2026 全國性公民投票 · 第 ${d.no} 案` }),
      h('h1', { text: '公投開票結果' }),
      h('p', { class: 'ref-question', text: d.question }))),
    h('section', { class: 'card ref-national' },
      h('div', { class: 'race-top' }, h('h2', { text: '全國' }), h('span', { class: 'tag ref-result', text: `投票結果：${n.passed}` })),
      ballotBars(n),
      h('p', { class: 'ref-gap num', text: gapText(n) }),
      h('div', { class: 'kpis' },
        kpi('投票率', pct(n.turnout, 2), `投票數 ${fmt(n.ballots)}`),
        kpi('同意票占投票權人', pct(n.yesOfElectors, 2), '通過門檻 25%'),
        kpi('無效票', fmt(n.invalid), pct((n.invalid / n.ballots) * 100, 2))),
      h('p', { class: 'note', text: '通過條件：有效同意票多於不同意票，且有效同意票達投票權人總額四分之一以上。' })),
    h('section', { class: 'section' },
      h('div', { class: 'section-head' }, h('h2', { text: '各縣市結果' })),
      h('div', { class: 'filters sticky' },
        select([{ value: '', label: '全部縣市' }, ...d.counties.map((c) => ({ value: c.county, label: c.name }))], '', (v) => { state.county = v; draw(); }, '篩選縣市'),
        select([{ value: 'area', label: '依縣市' }, { value: 'yesDesc', label: '同意率高→低' }, { value: 'yesAsc', label: '同意率低→高' }, { value: 'turnout', label: '投票率高→低' }], 'area', (v) => { state.sort = v; draw(); }, '公投排序方式'),
        count),
      cards),
    h('p', { class: 'note' }, '公投資料來源：', h('a', { href: d.source, target: '_blank', rel: 'noopener', text: '中央選舉委員會 公投計票查詢網站' }),
      `，資料時間 ${n.time}，開票結果以中選會公告為準。`),
  );

  // the tab sits at the end of the scrolling nav on phones: bring it into view
  const nav = document.getElementById('nav');
  const tab = nav?.querySelector('a[data-route="referendum"]');
  if (tab) nav.scrollLeft = tab.offsetLeft - nav.offsetLeft - nav.clientWidth + tab.offsetWidth;
}
