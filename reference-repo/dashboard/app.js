// Token Radar dashboard — vanilla JS, no framework, no network. Reads window.RADAR from data.js.
(() => {
  'use strict';
  const R = window.RADAR;
  const $ = (id) => document.getElementById(id);
  const fmt$ = (v) => v >= 1e9 ? `$${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(0)}K` : `$${v}`;
  const pct = (v) => v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(1)}%`;
  const ageTxt = (d) => d === null || d === undefined ? '—' : d >= 365 ? `${(d / 365).toFixed(1)}y` : `${d}d`;
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const mult = (x) => `${x.toFixed(3)}×`;

  // ---- header / footer: state the model, always ----------------------------------------------
  $('meta').innerHTML =
    `Snapshot <b>${esc(R.as_of)}</b> · ${esc(R.source.replace(/^DefiLlama /, 'DefiLlama '))}<br>` +
    `Model <b>${esc(R.model_version)}</b> · global mcap/TVL benchmark <b>${mult(R.global_ratio)}</b> · ` +
    `<b>${R.board_size}</b> ranked rows · <b>${R.watchlist_size}</b> watchlist · <b>${R.early_size}</b> early finds · <b>${R.live_size}</b> live`;
  $('formula').innerHTML =
    `<b>implied = TVL × cat_ratio × growthMult × maturity × airdrop_premium</b> · ` +
    `cat_ratio = median mcap/TVL of live tokens in the category (≥${R.model.min_category_sample} sample), else global median, else ${R.model.base_multiple} · ` +
    `growthMult = 1 + clamp(7d, ${R.model.growth_floor}, ${R.model.growth_cap})% × ${R.model.growth_weight} · ` +
    `maturity = ${R.model.maturity_floor} + min(age, ${R.model.maturity_days}d)/${R.model.maturity_days} × ${R.model.maturity_range} · ` +
    `airdrop_premium = 1 + ${R.model.premium_max} × exp(−age/${R.model.premium_half_life_days}d) × momentum`;
  $('footmeta').textContent =
    `All figures derive from the snapshot itself — no protocol is special-cased. Live tokens are benchmarks, never ranked rows. Data as of ${R.as_of}.`;

  // ---- tabs ------------------------------------------------------------------------------------
  const views = ['board', 'live', 'bench'];
  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
    views.forEach((v) => $('view-' + v).classList.toggle('hidden', v !== t.dataset.tab));
  }));

  // ---- board filters ---------------------------------------------------------------------------
  const state = { q: '', cat: '', chain: '', watch: false, sort: 'rank', dir: 1 };
  const cats = [...new Set(R.rows.map((r) => r.category).filter(Boolean))].sort();
  const chains = [...new Set(R.rows.flatMap((r) => r.chains))].sort();
  for (const c of cats) $('fCategory').append(new Option(c, c));
  for (const c of chains) $('fChain').append(new Option(c, c));

  const filtered = () => {
    const q = state.q.toLowerCase();
    let rows = R.rows.filter((r) =>
      (!state.cat || r.category === state.cat) &&
      (!state.chain || r.chains.includes(state.chain)) &&
      (!state.watch || r.watchlist) &&
      (!q || r.name.toLowerCase().includes(q) || r.slug.includes(q) || r.chains.some((c) => c.toLowerCase().includes(q))));
    const k = state.sort;
    const val = (r) => k === 'name' ? r.name.toLowerCase() : k === 'category' ? (r.category || '') :
      k === 'age_days' ? (r.age_days === null ? Infinity : r.age_days) :
      k === 'change_7d' ? (r.change_7d === null ? -999 : r.change_7d) : r[k];
    rows = rows.slice().sort((a, b) => {
      const x = val(a), y = val(b);
      return (x < y ? -1 : x > y ? 1 : 0) * state.dir || a.rank - b.rank;
    });
    return rows;
  };

  let selected = null;
  const renderBoard = () => {
    const rows = filtered();
    $('count').textContent = `${rows.length} of ${R.rows.length} rows`;
    $('boardBody').innerHTML = rows.map((r) => {
      const ch = r.change_7d === null || r.change_7d === undefined ? 'flat' : r.change_7d >= 0 ? 'up' : 'down';
      return `<tr data-slug="${esc(r.slug)}" class="${selected === r.slug ? 'selected' : ''}">` +
        `<td class="num">${r.rank}</td>` +
        `<td><span class="proto">${esc(r.name)}</span><span class="slug">${esc(r.slug)}</span>${r.watchlist ? '<span class="badge watch">WATCHLIST</span>' : ''}</td>` +
        `<td>${r.category ? `<span class="badge cat">${esc(r.category)}</span>` : '—'}</td>` +
        `<td class="num">${fmt$(r.tvl_usd)}</td>` +
        `<td class="num ${ch}">${pct(r.change_7d)}</td>` +
        `<td class="num">${ageTxt(r.age_days)}</td>` +
        `<td class="num implied">${fmt$(r.implied_value_usd)}</td></tr>`;
    }).join('') || `<tr><td colspan="7" style="color:var(--dim)">No rows match the filters.</td></tr>`;
  };

  // sorting: click a header to sort by it, click again to flip
  document.querySelectorAll('#board thead th[data-k]').forEach((th) => {
    th.addEventListener('click', () => {
      const k = th.dataset.k;
      if (state.sort === k) state.dir = -state.dir;
      else { state.sort = k; state.dir = k === 'name' || k === 'category' ? 1 : -1; if (k === 'rank') state.dir = 1; }
      document.querySelectorAll('#board thead th').forEach((x) => {
        const old = x.querySelector('.arrow'); if (old) old.remove();
      });
      const a = document.createElement('span'); a.className = 'arrow'; a.textContent = state.dir === 1 ? ' ↑' : ' ↓';
      th.append(a);
      renderBoard();
    });
  });

  $('search').addEventListener('input', (e) => { state.q = e.target.value; renderBoard(); });
  $('fCategory').addEventListener('change', (e) => { state.cat = e.target.value; renderBoard(); });
  $('fChain').addEventListener('change', (e) => { state.chain = e.target.value; renderBoard(); });
  $('fWatch').addEventListener('change', (e) => { state.watch = e.target.checked; renderBoard(); });

  // ---- detail panel: the full model breakdown --------------------------------------------------
  $('boardBody').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-slug]');
    if (!tr) return;
    const r = R.rows.find((x) => x.slug === tr.dataset.slug);
    if (!r) return;
    selected = r.slug;
    renderBoard();
    const m = r.model;
    const step = (label, value) => `<div class="bk"><span class="lbl">${label}</span><span class="val">${value}</span></div>`;
    const op = (sym) => `<div class="bk op">${sym}</div>`;
    const steps = r.farm_steps.map((s) => {
      const costAt = s.lastIndexOf(' Cost: ');
      const timeAt = s.lastIndexOf(' Time: ');
      const text = s.slice(0, costAt > 0 ? costAt : s.length);
      const cost = costAt > 0 ? s.slice(costAt + 7, timeAt > costAt ? timeAt : s.length).replace(/\.$/, '') : '';
      const time = timeAt > costAt ? s.slice(timeAt + 7).replace(/\.$/, '') : '';
      return `<li><div>${esc(text)}</div><div class="cost">${esc(cost)}</div><div class="time">Time: ${esc(time)}</div></li>`;
    }).join('');
    $('detail').className = 'detail';
    $('detail').innerHTML =
      `<h2>${esc(r.name)}${r.watchlist ? '<span class="badge watch">WATCHLIST</span>' : ''}${r.category ? `<span class="badge cat">${esc(r.category)}</span>` : ''}</h2>` +
      `<p class="sub">rank #${r.rank} · ${esc(r.slug)} · TVL ${fmt$(r.tvl_usd)} · 7d ${pct(r.change_7d)} · age ${ageTxt(r.age_days)} · chains: ${r.chains.map(esc).join(', ') || '—'}</p>` +
      `<h3>Model breakdown — ${esc(R.model_version)}</h3>` +
      `<div class="breakdown">` +
      step('TVL', fmt$(r.tvl_usd)) + op('×') +
      step(`cat_ratio · ${m.ratio_source}${m.ratio_source === 'category' ? ' median' : ''}`, mult(m.cat_ratio)) + op('=') +
      step('base', fmt$(m.base_value_usd)) + op('×') +
      step(`growth ${pct(m.growth_pct)}`, mult(m.growth_multiplier)) + op('×') +
      step('maturity', mult(m.maturity_multiplier)) + op('×') +
      step('airdrop premium', mult(m.airdrop_premium)) + op('=') +
      step('implied value', fmt$(r.implied_value_usd)) +
      `</div>` +
      `<h3>Farm plan — ${r.farm_steps.length} steps, costs and time included</h3>` +
      `<ol class="steps">${steps}</ol>`;
    $('detail').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });

  // ---- live tokens tab --------------------------------------------------------------------------
  $('liveBody').innerHTML = R.live.map((r, i) => {
    const ch = r.change_7d === null || r.change_7d === undefined ? 'flat' : r.change_7d >= 0 ? 'up' : 'down';
    return `<tr><td class="num">${i + 1}</td><td><span class="proto">${esc(r.name)}</span>${r.symbol ? `<span class="slug">$${esc(r.symbol)}</span>` : ''}</td>` +
      `<td>${r.category ? `<span class="badge cat">${esc(r.category)}</span>` : '—'}</td>` +
      `<td class="num">${fmt$(r.tvl_usd)}</td><td class="num">${fmt$(r.mcap_usd)}</td>` +
      `<td class="num ratio">${mult(r.mcap_tvl_ratio)}</td><td class="num ${ch}">${pct(r.change_7d)}</td></tr>`;
  }).join('');
  $('tabLiveCount').textContent = R.live.length;

  // ---- benchmarks tab ---------------------------------------------------------------------------
  const maxRatio = Math.max(...R.cat_ratios.map((c) => c.ratio), R.global_ratio, 1);
  const bar = (v) => {
    const w = Math.max(2, Math.round((Math.min(v, maxRatio) / maxRatio) * 100));
    return `<div style="background:var(--panel-2);border-radius:4px;height:10px;width:100%"><div style="background:var(--lime);border-radius:4px;height:10px;width:${w}%"></div></div>`;
  };
  $('benchBody').innerHTML =
    R.cat_ratios.map((c) =>
      `<tr><td><span class="badge cat">${esc(c.category)}</span></td><td class="num ratio">${mult(c.ratio)}</td><td class="num">${c.sample}</td><td style="width:30%">${bar(c.ratio)}</td></tr>`).join('') +
    `<tr><td><span class="badge cat" style="color:var(--lime)">Global fallback</span></td><td class="num ratio">${mult(R.global_ratio)}</td><td class="num">all live</td><td>${bar(R.global_ratio)}</td></tr>`;
  $('tabBenchCount').textContent = R.cat_ratios.length;
  $('minSample').textContent = R.model.min_category_sample;
  $('tabBoardCount').textContent = R.board_size;

  renderBoard();
})();
