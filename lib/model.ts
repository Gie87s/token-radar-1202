// Token radar assessment engine (version radar-2).
// Transforms snapshots into ranked lists.
//
// Model mechanics:
//   - Price discovery uses category-based mcap/tvl medians as benchmarks, falling back to a global median, then a fixed multiplier.
//   - Growth adjusts implied value based on 7-day change (clamped).
//   - Maturity factors in age (capped).
//   - Airdrop premium targets young, high-growth protocols.
//   - Scoring is deterministic and category-agnostic.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface ModelConstants {
  base_multiple: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  premium_max: number;
  premium_half_life_days: number;
  min_category_sample: number;
}

export const MODEL: ModelConstants = {
  base_multiple: 0.25,
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
  premium_max: 0.5,
  premium_half_life_days: 540,
  min_category_sample: 4,
};

export const MODEL_VERSION = 'radar-2';
export const EARLY_ROWS = 160;
export const LIVE_ROWS = 24;

export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    cat_ratio: number;
    ratio_source: 'category' | 'global' | 'default';
    base_value_usd: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    airdrop_premium: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  watchlist: boolean;
  model: {
    cat_ratio: number;
    ratio_source: 'category' | 'global' | 'default';
    base_value_usd: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    airdrop_premium: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  mcap_tvl_ratio: number;
  change_7d: number | null;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  formula: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  cat_ratios: { category: string; ratio: number; sample: number }[];
  global_ratio: number;
  rows: RadarRow[];
  live: LiveRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const MS_PER_DAY = 86_400_000;

function toSafeNum(n: unknown, fallback: number): number {
  return typeof n === 'number' && Number.isFinite(n) ? n : fallback;
}

function roundToFour(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const snapDate = Date.parse(`${asOf}T00:00:00Z`);
  const listDate = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(snapDate) || !Number.isFinite(listDate)) return null;
  return Math.max(0, Math.floor((snapDate - listDate) / MS_PER_DAY));
}

export function median(list: number[]): number {
  const sorted = [...list].sort((a, b) => a - b);
  const len = sorted.length;
  if (len === 0) return 0;
  return len % 2 === 1 ? sorted[(len - 1) / 2]! : (sorted[len / 2 - 1]! + sorted[len / 2]!) / 2;
}

export interface RatioBenchmarks {
  perCategory: Map<string, { ratio: number; sample: number }>;
  global: number;
  globalSample: number;
}

export function ratioBenchmarks(protocols: SnapshotProtocol[], model: ModelConstants): RatioBenchmarks {
  const liveProtos = protocols.filter(
    (p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && p.category !== null,
  );
  const allRatios: number[] = [];
  const categoryRatios = new Map<string, number[]>();
  for (const p of liveProtos) {
    const ratio = p.mcap_usd! / p.tvl_usd;
    allRatios.push(ratio);
    const catList = categoryRatios.get(p.category!) ?? [];
    catList.push(ratio);
    categoryRatios.set(p.category!, catList);
  }
  const perCategory = new Map<string, { ratio: number; sample: number }>();
  for (const [cat, ratios] of categoryRatios) {
    if (ratios.length >= model.min_category_sample) {
      perCategory.set(cat, { ratio: median(ratios), sample: ratios.length });
    }
  }
  const globalRatio = allRatios.length > 0 ? median(allRatios) : model.base_multiple;
  return { perCategory, global: globalRatio, globalSample: allRatios.length };
}

export function impliedValue(
  p: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
  benchmarks?: RatioBenchmarks,
): {
  implied: number;
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  premium: number;
  catRatio: number;
  ratioSource: 'category' | 'global' | 'default';
  age: number | null;
} {
  const age = ageDays(asOf, p.listed_at);
  const rawGrowth = toSafeNum(p.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;

  let catRatio = model.base_multiple;
  let ratioSource: 'category' | 'global' | 'default' = 'default';
  if (benchmarks !== undefined && p.category !== null) {
    const catMatch = benchmarks.perCategory.get(p.category);
    if (catMatch !== undefined) {
      catRatio = catMatch.ratio;
      ratioSource = 'category';
    } else {
      catRatio = benchmarks.global;
      ratioSource = 'global';
    }
  }

  const ageForCalc = age ?? model.unknown_age_days;
  const maturityMult =
    model.maturity_floor +
    (Math.min(Math.max(ageForCalc, 0), model.maturity_days) / model.maturity_days) *
      model.maturity_range;

  const youngness = age === null ? 0.5 : Math.exp(-Math.max(ageForCalc, 0) / model.premium_half_life_days);
  const momentum = Math.min(1, Math.max(0, growthPct / 25)) * 0.5 + 0.5;
  const premium = 1 + model.premium_max * youngness * momentum;

  const implied = Math.max(1, Math.round(p.tvl_usd * catRatio * growthMult * maturityMult * premium));
  return { implied, growthPct, growthMult, maturityMult, premium, catRatio, ratioSource, age };
}

const VERSION_PATTERN = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSION_PATTERN.test(p.name);
}

export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const benchmarks = ratioBenchmarks(snapshot.protocols, model);
  const protoMap = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const boardProtos = new Map<string, SnapshotProtocol>();

  for (const slug of snapshot.watchlist) {
    const p = protoMap.get(slug);
    if (p) boardProtos.set(slug, p);
  }

  const candidates = snapshot.protocols
    .filter((p) => !boardProtos.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, EARLY_ROWS);

  for (const p of candidates) boardProtos.set(p.slug, p);

  const scored = [...boardProtos.values()].map((p) => {
    const result = impliedValue(p, snapshot.as_of, model, benchmarks);
    return { p, ...result };
  });

  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));

  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      cat_ratio: roundToFour(s.catRatio),
      ratio_source: s.ratioSource,
      base_value_usd: Math.round(s.p.tvl_usd * s.catRatio),
      growth_pct: s.growthPct,
      growth_multiplier: roundToFour(s.growthMult),
      maturity_multiplier: roundToFour(s.maturityMult),
      airdrop_premium: roundToFour(s.premium),
      age_days: s.age,
    },
    farm_steps: generateFarmPlan(s.p, s.age).map(formatStep),
  }));
}

function formatStep(step: FarmStep): string {
  let text = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (text.length > 600) text = `${text.slice(0, 596)}...`;
  if (text.length < 20) text = `${text} Hold the position and check the protocol's own page.`;
  return text;
}

export function stepText(step: FarmStep): string {
  return formatStep(step);
}

export function isL1Chain(chain: string): boolean {
  const c = chain.toLowerCase();
  return ['ethereum', 'bitcoin', 'solana', 'binance', 'tron', 'avalanche', 'near', 'cardano'].includes(c);
}

function getMainChain(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

function getGasExpectation(chain: string): { bridging: string; weekly: string } {
  return isL1Chain(chain)
    ? { bridging: `about $2-10 to bridge onto and off ${chain}`, weekly: `about $1-5 of gas a week on ${chain}` }
    : { bridging: `about $0.10-0.50 to bridge onto and off ${chain}`, weekly: `a few cents of gas a week on ${chain}` };
}

function getTieredCapital(p: SnapshotProtocol): { capital: number; tier: string } {
  if (p.tvl_usd >= 5_000_000_000) return { capital: 500, tier: 'a whale-tier pool ($5B+ TVL)' };
  if (p.tvl_usd >= 1_000_000_000) return { capital: 250, tier: 'a deep pool ($1B+ TVL)' };
  if (p.tvl_usd >= 100_000_000) return { capital: 150, tier: 'a solid pool ($100M+ TVL)' };
  if (p.tvl_usd >= 50_000_000) return { capital: 100, tier: 'a mid pool ($50M+ TVL)' };
  return { capital: 50, tier: 'an early pool (under $50M TVL)' };
}

function getHoldDays(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

function getCoreAction(p: SnapshotProtocol, capital: number, chain: string, tier: string): string {
  const cat = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (cat.includes('lend') || cat.includes('cdp') || cat.includes('collateral') || cat.includes('borrow'))
    return `Supply $${capital} of USDC as collateral to ${name} (${tier}) on ${chain}, then borrow back 30-40% of it in one asset.`;
  if (cat.includes('dex'))
    return `Provide $${capital} of liquidity (half USDC, half the quote token) to ${name}'s deepest pool (${tier}) on ${chain}.`;
  if (cat.includes('liquid staking') || cat.includes('liquid restaking') || cat.includes('restak'))
    return `Stake $${capital} of the chain's native asset through ${name} (${tier}) on ${chain} and keep the liquid receipt token.`;
  if (cat.includes('bridge'))
    return `Bridge $${capital} of USDC to ${chain} through ${name} (${tier}), then use the bridged funds in one app on the destination.`;
  if (cat.includes('perpetual') || cat.includes('derivative') || cat.includes('basis') || cat.includes('option'))
    return `Deposit $${capital} of USDC as margin on ${name} (${tier}) on ${chain} and open one small, low-leverage position.`;
  if (cat.includes('yield'))
    return `Deposit $${capital} into ${name}'s top vault by TVL (${tier}) on ${chain} and keep the vault shares.`;
  if (cat.includes('rwa'))
    return `Mint $${capital} of ${name}'s yield-bearing real-world asset (${tier}) on ${chain} and hold the receipt.`;
  if (cat.includes('curator') || cat.includes('allocator') || cat.includes('liquidity manager'))
    return `Deposit $${capital} into a ${name}-curated vault on ${chain} (${tier}) and keep the shares.`;
  if (cat.includes('staking'))
    return `Stake $${capital} of the protocol's asset through ${name} (${tier}) on ${chain} and keep the receipt.`;
  if (cat.includes('insurance'))
    return `Buy $${capital} of cover from ${name} (${tier}) on ${chain} and keep the policy token.`;
  if (cat.includes('launchpad') || cat.includes('ido'))
    return `Deposit $${capital} into ${name}'s launch queue (${tier}) on ${chain} and hold the allocation ticket.`;
  if (cat.includes('stable'))
    return `Mint or deposit $${capital} of the stable asset through ${name} (${tier}) on ${chain}.`;
  if (cat.includes('chain'))
    return `Bridge $${capital} of USDC onto ${name} (${tier}) and make one transaction a week in its top native app.`;
  return `Deposit $${capital} of USDC into ${name} (${tier}) on ${chain} and keep the position open.`;
}

function getRiskWarning(p: SnapshotProtocol, chain: string): string {
  const cat = (p.category ?? '').toLowerCase();
  const others = p.chains.filter((ch) => ch !== chain).slice(0, 3);
  const altText = others.length > 0 ? ` (also on ${others.join(', ')})` : '';
  if (cat.includes('lend') || cat.includes('cdp')) return `Smart contract and oracle risk: a bad debt event on ${p.name} could haircut depositors; withdraw if its TVL drops more than 30% in a week.${altText}`;
  if (cat.includes('dex')) return `Impermanent loss and contract risk: ${p.name}'s pool can lose to a price swing; prefer stable or correlated pairs if you only farm points.${altText}`;
  if (cat.includes('bridge')) return `Bridge risk is the highest in DeFi: only bridge through ${p.name}'s audited contracts, and never leave idle funds bridged longer than the farming window.${altText}`;
  if (cat.includes('liquid') || cat.includes('restak')) return `Unstaking queue risk: ${p.name}'s receipt can trade under par during exits; keep enough liquid assets for emergencies.${altText}`;
  if (cat.includes('perpetual') || cat.includes('derivative') || cat.includes('basis')) return `Liquidation risk: size the position on ${p.name} so a 20% move cannot liquidate the margin.${altText}`;
  if (cat.includes('curator') || cat.includes('allocator')) return `Curator risk: the ${p.name} vault's strategy can drift; check its weekly report before adding more.${altText}`;
  if (cat.includes('chain')) return `New-chain risk: bridges and apps on ${p.name} are young; keep most of the capital on a settled chain.${altText}`;
  return `General smart contract risk: ${p.name} is unaudited until proven otherwise, and an early token generation event can rug the incentives.${altText}`;
}

function getExitInstructions(p: SnapshotProtocol, chain: string, hold: number): string {
  return `After at least ${hold} days, unwind in one calm session on ${chain}: withdraw from ${p.name}, bridge back if needed, and record every tx hash in your farm log.`;
}

function generateFarmPlan(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = getMainChain(p);
  const gas = getGasExpectation(chain);
  const { capital, tier } = getTieredCapital(p);
  const hold = getHoldDays(age);
  return [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`,
      cost: gas.weekly.split(' a week')[0]!.replace('about ', 'under '),
      time: '5 minutes',
    },
    {
      text: getCoreAction(p, capital, chain, tier),
      cost: `$${capital} of capital plus ${gas.bridging} if the funds start on another chain`,
      time: '15-30 minutes to bridge and position',
    },
    {
      text: `Make one qualifying action each week on ${chain} - a deposit, a swap, a borrow or a vote - so the wallet is active in more than one points snapshot.`,
      cost: gas.weekly,
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days before any token generation event${age !== null && age < 180 ? ` - ${p.name} launched ${age} days ago, so a TGE inside this window is plausible and abandoning early forfeits the run` : ' so the activity spans multiple snapshots'}.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: getRiskWarning(p, chain),
      cost: 'no fee to monitor - set TVL and price alerts on the protocol page',
      time: '15 minutes to set the alerts',
    },
    {
      text: getExitInstructions(p, chain, hold),
      cost: gas.bridging.replace('to bridge onto and off', 'to unwind through'),
      time: '20 minutes',
    },
    {
      text: `Before you claim anything, open ${p.name}'s own points or rewards page and claim only from the link it publishes - never pay anyone to claim an airdrop.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Write the wallet address, dates and every transaction hash in a farm log so you can repeat the position or unwind it later.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  return generateFarmPlan(p, age);
}

export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      mcap_tvl_ratio: roundToFour(p.mcap_usd! / Math.max(p.tvl_usd, 1)),
      change_7d: p.change_7d,
    }));
}

export function radarRow(row: BoardRow, watchlist: Set<string>): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    watchlist: watchlist.has(row.slug),
    model: row.model,
    farm_steps: row.farm_steps,
  };
}

export const FORMULA =
  'implied = TVL x cat_ratio(median mcap/TVL of live tokens in the category, else global median, else 0.25) x growthMult(1 + clamp(d7, -60, 120)% x 0.5) x maturity(0.6..1.0 by age over 1095d) x airdrop_premium(1 + 0.5 x exp(-age/540d) x momentum)';

export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const benchmarks = ratioBenchmarks(snapshot.protocols, model);
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const watchlist = new Set(snapshot.watchlist);
  const earlyCount = board.filter((r) => !watchlist.has(r.slug)).length;
  const categoryBenchmarks = [...benchmarks.perCategory.entries()]
    .map(([category, v]) => ({ category, ratio: roundToFour(v.ratio), sample: v.sample }))
    .sort((a, b) => (a.category < b.category ? -1 : a.category > b.category ? 1 : 0));
  
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    formula: FORMULA,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: earlyCount,
    live_size: live.length,
    cat_ratios: categoryBenchmarks,
    global_ratio: roundToFour(benchmarks.global),
    rows: board.map((r) => radarRow(r, watchlist)),
    live,
  };
  return { board, radar };
}

export function parseSnapshot(text: string): Snapshot {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new SnapshotError('Snapshot data is invalid JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new SnapshotError('Snapshot data must be a JSON object');
  }
  const obj = parsed as Record<string, unknown>;
  if (typeof obj.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(obj.as_of)) {
    throw new SnapshotError('Snapshot must have a valid as_of date');
  }
  if (typeof obj.source !== 'string') throw new SnapshotError('Snapshot must have a source');
  if (typeof obj.floor_usd !== 'number' || !Number.isSafeInteger(obj.floor_usd) || obj.floor_usd <= 0) {
    throw new SnapshotError('Snapshot must have a positive floor_usd');
  }
  if (!Array.isArray(obj.protocols)) throw new SnapshotError('Snapshot must contain a protocols array');
  if (!Array.isArray(obj.watchlist) || obj.watchlist.some((s) => typeof s !== 'string')) {
    throw new SnapshotError('Snapshot must contain a watchlist of slugs');
  }

  const protocols = obj.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) {
      throw new SnapshotError(`Protocol ${i} must be an object`);
    }
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`Protocol ${i} is missing required fields (slug, name, TVL)`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: obj.as_of,
    source: obj.source,
    floor_usd: obj.floor_usd,
    protocols,
    watchlist: obj.watchlist as string[],
  };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugsOnBoard = new Set(board.map((r) => r.slug));
  const missingSlugs = snapshot.watchlist.filter((s) => !slugsOnBoard.has(s));
  
  if (missingSlugs.length > 0) {
    return `Board missing watchlist protocols: ${missingSlugs.slice(0, 5).join(', ')}`;
  }
  
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) {
    if (ranks[i] !== i + 1) return `Invalid rank mapping at position ${i + 1}: ${ranks[i]}`;
  }
  
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) {
      return `Ranking violation at row ${i + 1}: outranks row ${i} on implied value`;
    }
  }
  
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `Degenerate ranking: all ${board.length} rows share implied value ${board[0]!.implied_value_usd}`;
  }
  
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `Row ${r.slug} has invalid farm step count: ${steps.length}`;
    for (const stepText of steps) {
      if (stepText.length < 20 || stepText.length > 600) {
        return `Row ${r.slug} has invalid farm step length: ${stepText.length}`;
      }
    }
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) {
      return `Row ${r.slug} has invalid implied value: ${r.implied_value_usd}`;
    }
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
