// Token Radar dashboard — vanilla JS, no framework, no network. Reads window.RADAR from data.js.
(() => {
  'use strict';
  const radarData = window.RADAR;
  const getEl = (id) => document.getElementById(id);
  const formatCurrency = (v) => v >= 1e9 ? `$${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(0)}K` : `$${v}`;
  const formatPercent = (v) => v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(1)}%`;
  const formatAge = (d) => d === null || d === undefined ? '—' : d >= 365 ? `${(d / 365).toFixed(1)}y` : `${d}d`;
  const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const formatMultiple = (x) => `${x.toFixed(3)}×`;

  // ---- header / footer: display model info ----------------------------------------------------
  getEl('data-header-info').innerHTML =
    `Snapshot <b>${escapeHtml(radarData.as_of)}</b> · ${escapeHtml(radarData.source.replace(/^DefiLlama /, 'DefiLlama '))}<br>` +
    `Model <b>${escapeHtml(radarData.model_version)}</b> · global mcap/TVL benchmark <b>${formatMultiple(radarData.global_ratio)}</b> · ` +
    `<b>${radarData.board_size}</b> ranked rows · <b>${radarData.watchlist_size}</b> watchlist · <b>${radarData.early_size}</b> early finds · <b>${radarData.live_size}</b> live`;
  getEl('calc-formula').innerHTML =
    `<b>implied = TVL × cat_ratio × growthMult × maturity × airdrop_premium</b> · ` +
    `cat_ratio = median mcap/TVL of live tokens in the category (≥${radarData.model.min_category_sample} sample), else global median, else ${radarData.model.base_multiple} · ` +
    `growthMult = 1 + clamp(7d, ${radarData.model.growth_floor}, ${radarData.model.growth_cap})% × ${radarData.model.growth_weight} · ` +
    `maturity = ${radarData.model.maturity_floor} + min(age, ${radarData.model.maturity_days}d)/${radarData.model.maturity_days} × ${radarData.model.maturity_range} · ` +
    `airdrop_premium = 1 + ${radarData.model.premium_max} × exp(−age/${radarData.model.premium_half_life_days}d) × momentum`;
  getEl('footer-meta').textContent =
    `All figures derive from the snapshot itself — no protocol is special-cased. Live tokens are benchmarks, never ranked rows. Data as of ${radarData.as_of}.`;

  // ---- tabs logic -----------------------------------------------------------------------------
  const viewTypes = ['board', 'live', 'bench'];
  document.querySelectorAll('.menu-tab').forEach((tabEl) => tabEl.addEventListener('click', () => {
    document.querySelectorAll('.menu-tab').forEach((x) => x.classList.toggle('active', x === tabEl));
    viewTypes.forEach((v) => getEl('section-' + v).classList.toggle('hidden', v !== tabEl.dataset.tab));
  }));

  // ---- filters setup --------------------------------------------------------------------------
  const dashboardState = { query: '', category: '', chain: '', watchlistOnly: false, sortKey: 'rank', sortDir: 1 };
  const availableCategories = [...new Set(radarData.rows.map((r) => r.category).filter(Boolean))].sort();
  const availableChains = [...new Set(radarData.rows.flatMap((r) => r.chains))].sort();
  for (const c of availableCategories) getEl('filter-category').append(new Option(c, c));
  for (const c of availableChains) getEl('filter-chain').append(new Option(c, c));

  const getFilteredRows = () => {
    const q = dashboardState.query.toLowerCase();
    let rows = radarData.rows.filter((r) =>
      (!dashboardState.category || r.category === dashboardState.category) &&
      (!dashboardState.chain || r.chains.includes(dashboardState.chain)) &&
      (!dashboardState.watchlistOnly || r.watchlist) &&
      (!q || r.name.toLowerCase().includes(q) || r.slug.includes(q) || r.chains.some((c) => c.toLowerCase().includes(q))));
    const k = dashboardState.sortKey;
    const getValue = (r) => k === 'name' ? r.name.toLowerCase() : k === 'category' ? (r.category || '') :
      k === 'age_days' ? (r.age_days === null ? Infinity : r.age_days) :
      k === 'change_7d' ? (r.change_7d === null ? -999 : r.change_7d) : r[k];
    rows = rows.slice().sort((a, b) => {
      const x = getValue(a), y = getValue(b);
      return (x < y ? -1 : x > y ? 1 : 0) * dashboardState.sortDir || a.rank - b.rank;
    });
    return rows;
  };

  let selectedSlug = null;
  const updateBoardDisplay = () => {
    const rows = getFilteredRows();
    getEl('result-count').textContent = `${rows.length} of ${radarData.rows.length} rows`;
    getEl('table-body-board').innerHTML = rows.map((r) => {
      const changeClass = r.change_7d === null || r.change_7d === undefined ? 'flat' : r.change_7d >= 0 ? 'up' : 'down';
      return `<tr data-slug="${escapeHtml(r.slug)}" class="${selectedSlug === r.slug ? 'selected' : ''}">` +
        `<td class="column-num">${r.rank}</td>` +
        `<td><span class="proto">${escapeHtml(r.name)}</span><span class="slug">${escapeHtml(r.slug)}</span>${r.watchlist ? '<span class="badge watch">WATCHLIST</span>' : ''}</td>` +
        `<td>${r.category ? `<span class="badge cat">${escapeHtml(r.category)}</span>` : '—'}</td>` +
        `<td class="column-num">${formatCurrency(r.tvl_usd)}</td>` +
        `<td class="column-num ${changeClass}">${formatPercent(r.change_7d)}</td>` +
        `<td class="column-num">${formatAge(r.age_days)}</td>` +
        `<td class="column-num implied">${formatCurrency(r.implied_value_usd)}</td></tr>`;
    }).join('') || `<tr><td colspan="7" style="color:var(--dim)">No rows match the filters.</td></tr>`;
  };

  // Sorting functionality: header click triggers sorting
  document.querySelectorAll('#protocol-table thead th[data-k]').forEach((th) => {
    th.addEventListener('click', () => {
      const k = th.dataset.k;
      if (dashboardState.sortKey === k) dashboardState.sortDir = -dashboardState.sortDir;
      else { dashboardState.sortKey = k; dashboardState.sortDir = k === 'name' || k === 'category' ? 1 : -1; if (k === 'rank') dashboardState.sortDir = 1; }
      document.querySelectorAll('#protocol-table thead th').forEach((x) => {
        const oldArrow = x.querySelector('.arrow'); if (oldArrow) oldArrow.remove();
      });
      const arrow = document.createElement('span'); arrow.className = 'arrow'; arrow.textContent = dashboardState.sortDir === 1 ? ' ↑' : ' ↓';
      th.append(arrow);
      updateBoardDisplay();
    });
  });

  getEl('search-input').addEventListener('input', (e) => { dashboardState.query = e.target.value; updateBoardDisplay(); });
  getEl('filter-category').addEventListener('change', (e) => { dashboardState.category = e.target.value; updateBoardDisplay(); });
  getEl('filter-chain').addEventListener('change', (e) => { dashboardState.chain = e.target.value; updateBoardDisplay(); });
  getEl('filter-watchlist').addEventListener('change', (e) => { dashboardState.watchlistOnly = e.target.checked; updateBoardDisplay(); });

  // ---- details panel: full breakdown display --------------------------------------------------
  getEl('table-body-board').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-slug]');
    if (!tr) return;
    const r = radarData.rows.find((x) => x.slug === tr.dataset.slug);
    if (!r) return;
    selectedSlug = r.slug;
    updateBoardDisplay();
    const m = r.model;
    const stepMarkup = (label, value) => `<div class="bk"><span class="lbl">${label}</span><span class="val">${value}</span></div>`;
    const opMarkup = (sym) => `<div class="bk op">${sym}</div>`;
    const stepsList = r.farm_steps.map((s) => {
      const costAt = s.lastIndexOf(' Cost: ');
      const timeAt = s.lastIndexOf(' Time: ');
      const text = s.slice(0, costAt > 0 ? costAt : s.length);
      const cost = costAt > 0 ? s.slice(costAt + 7, timeAt > costAt ? timeAt : s.length).replace(/\.$/, '') : '';
      const time = timeAt > costAt ? s.slice(timeAt + 7).replace(/\.$/, '') : '';
      return `<li><div>${escapeHtml(text)}</div><div class="cost">${escapeHtml(cost)}</div><div class="time">Time: ${escapeHtml(time)}</div></li>`;
    }).join('');
    getEl('details-panel').className = 'details-panel';
    getEl('details-panel').innerHTML =
      `<h2>${escapeHtml(r.name)}${r.watchlist ? '<span class="badge watch">WATCHLIST</span>' : ''}${r.category ? `<span class="badge cat">${escapeHtml(r.category)}</span>` : ''}</h2>` +
      `<p class="sub">rank #${r.rank} · ${escapeHtml(r.slug)} · TVL ${formatCurrency(r.tvl_usd)} · 7d ${formatPercent(r.change_7d)} · age ${formatAge(r.age_days)} · chains: ${r.chains.map(escapeHtml).join(', ') || '—'}</p>` +
      `<h3>Model breakdown — ${escapeHtml(radarData.model_version)}</h3>` +
      `<div class="breakdown">` +
      stepMarkup('TVL', formatCurrency(r.tvl_usd)) + opMarkup('×') +
      stepMarkup(`cat_ratio · ${m.ratio_source}${m.ratio_source === 'category' ? ' median' : ''}`, formatMultiple(m.cat_ratio)) + opMarkup('=') +
      stepMarkup('base', formatCurrency(m.base_value_usd)) + opMarkup('×') +
      stepMarkup(`growth ${formatPercent(m.growth_pct)}`, formatMultiple(m.growth_multiplier)) + opMarkup('×') +
      stepMarkup('maturity', formatMultiple(m.maturity_multiplier)) + opMarkup('×') +
      stepMarkup('airdrop premium', formatMultiple(m.airdrop_premium)) + opMarkup('=') +
      stepMarkup('implied value', formatCurrency(r.implied_value_usd)) +
      `</div>` +
      `<h3>Farm plan — ${r.farm_steps.length} steps, costs and time included</h3>` +
      `<ol class="steps">${stepsList}</ol>`;
    getEl('details-panel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });

  // ---- live tokens display ----------------------------------------------------------------------
  getEl('table-body-live').innerHTML = radarData.live.map((r, i) => {
    const changeClass = r.change_7d === null || r.change_7d === undefined ? 'flat' : r.change_7d >= 0 ? 'up' : 'down';
    return `<tr><td class="column-num">${i + 1}</td><td><span class="proto">${escapeHtml(r.name)}</span>${r.symbol ? `<span class="slug">$${escapeHtml(r.symbol)}</span>` : ''}</td>` +
      `<td>${r.category ? `<span class="badge cat">${escapeHtml(r.category)}</span>` : '—'}</td>` +
      `<td class="column-num">${formatCurrency(r.tvl_usd)}</td><td class="column-num">${formatCurrency(r.mcap_usd)}</td>` +
      `<td class="column-num ratio">${formatMultiple(r.mcap_tvl_ratio)}</td><td class="column-num ${changeClass}">${formatPercent(r.change_7d)}</td></tr>`;
  }).join('');
  getEl('count-live').textContent = radarData.live.length;

  // ---- benchmarks display -----------------------------------------------------------------------
  const maxRatio = Math.max(...radarData.cat_ratios.map((c) => c.ratio), radarData.global_ratio, 1);
  const getBarMarkup = (v) => {
    const widthPercent = Math.max(2, Math.round((Math.min(v, maxRatio) / maxRatio) * 100));
    return `<div style="background:var(--panel-2);border-radius:4px;height:10px;width:100%"><div style="background:var(--lime);border-radius:4px;height:10px;width:${widthPercent}%"></div></div>`;
  };
  getEl('table-body-bench').innerHTML =
    radarData.cat_ratios.map((c) =>
      `<tr><td><span class="badge cat">${escapeHtml(c.category)}</span></td><td class="column-num ratio">${formatMultiple(c.ratio)}</td><td class="column-num">${c.sample}</td><td style="width:30%">${getBarMarkup(c.ratio)}</td></tr>`).join('') +
    `<tr><td><span class="badge cat" style="color:var(--lime)">Global fallback</span></td><td class="column-num ratio">${formatMultiple(radarData.global_ratio)}</td><td class="column-num">all live</td><td>${getBarMarkup(radarData.global_ratio)}</td></tr>`;
  getEl('count-bench').textContent = radarData.cat_ratios.length;
  getEl('label-min-sample').textContent = radarData.model.min_category_sample;
  getEl('count-board').textContent = radarData.board_size;

  updateBoardDisplay();
})();
