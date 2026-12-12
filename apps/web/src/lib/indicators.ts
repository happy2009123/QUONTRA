import type { Candle } from "@/lib/types";

export type IndicatorKey =
  | "ema"
  | "sma"
  | "bb"
  | "supertrend"
  | "vwap"
  | "rsi"
  | "macd"
  | "stoch"
  | "adx"
  | "atr"
  | "obv";

export interface IndicatorParamDef {
  key: string;
  label: string;
  def: number;
  min: number;
  max: number;
  step: number;
}

export interface IndicatorOutputDef {
  key: string;
  label: string;
  color: string;
  kind: "line" | "histogram";
}

export interface IndicatorMeta {
  key: IndicatorKey;
  name: string;
  kind: "overlay" | "oscillator";
  params: IndicatorParamDef[];
  outputs: IndicatorOutputDef[];
}

export const INDICATORS: IndicatorMeta[] = [
  {
    key: "ema",
    name: "Exponential Moving Average",
    kind: "overlay",
    params: [{ key: "period", label: "Length", def: 20, min: 1, max: 500, step: 1 }],
    outputs: [{ key: "ema", label: "EMA", color: "#d4af37", kind: "line" }],
  },
  {
    key: "sma",
    name: "Simple Moving Average",
    kind: "overlay",
    params: [{ key: "period", label: "Length", def: 20, min: 1, max: 500, step: 1 }],
    outputs: [{ key: "sma", label: "SMA", color: "#ff9800", kind: "line" }],
  },
  {
    key: "bb",
    name: "Bollinger Bands",
    kind: "overlay",
    params: [
      { key: "period", label: "Length", def: 20, min: 2, max: 500, step: 1 },
      { key: "std", label: "StdDev", def: 2, min: 0.5, max: 5, step: 0.1 },
    ],
    outputs: [
      { key: "upper", label: "BB Up", color: "rgba(212,175,55,0.55)", kind: "line" },
      { key: "mid", label: "BB Mid", color: "rgba(139,139,147,0.9)", kind: "line" },
      { key: "lower", label: "BB Low", color: "rgba(212,175,55,0.55)", kind: "line" },
    ],
  },
  {
    key: "supertrend",
    name: "Supertrend",
    kind: "overlay",
    params: [
      { key: "period", label: "Length", def: 10, min: 2, max: 100, step: 1 },
      { key: "mult", label: "Multiplier", def: 3, min: 0.5, max: 10, step: 0.5 },
    ],
    outputs: [{ key: "st", label: "ST", color: "#2196f3", kind: "line" }],
  },
  {
    key: "vwap",
    name: "VWAP (session)",
    kind: "overlay",
    params: [],
    outputs: [{ key: "vwap", label: "VWAP", color: "#ab47bc", kind: "line" }],
  },
  {
    key: "rsi",
    name: "Relative Strength Index",
    kind: "oscillator",
    params: [{ key: "period", label: "Length", def: 14, min: 2, max: 100, step: 1 }],
    outputs: [{ key: "rsi", label: "RSI", color: "#7e57c2", kind: "line" }],
  },
  {
    key: "macd",
    name: "MACD",
    kind: "oscillator",
    params: [
      { key: "fast", label: "Fast", def: 12, min: 1, max: 200, step: 1 },
      { key: "slow", label: "Slow", def: 26, min: 2, max: 400, step: 1 },
      { key: "signal", label: "Signal", def: 9, min: 1, max: 100, step: 1 },
    ],
    outputs: [
      { key: "macd", label: "MACD", color: "#2196f3", kind: "line" },
      { key: "signal", label: "Signal", color: "#ff9800", kind: "line" },
      { key: "hist", label: "Hist", color: "#8b8b93", kind: "histogram" },
    ],
  },
  {
    key: "stoch",
    name: "Stochastic",
    kind: "oscillator",
    params: [
      { key: "k", label: "%K", def: 14, min: 1, max: 100, step: 1 },
      { key: "d", label: "%D", def: 3, min: 1, max: 100, step: 1 },
    ],
    outputs: [
      { key: "k", label: "%K", color: "#2196f3", kind: "line" },
      { key: "d", label: "%D", color: "#ff9800", kind: "line" },
    ],
  },
  {
    key: "adx",
    name: "ADX / DMI",
    kind: "oscillator",
    params: [{ key: "period", label: "Length", def: 14, min: 2, max: 100, step: 1 }],
    outputs: [
      { key: "adx", label: "ADX", color: "#d4af37", kind: "line" },
      { key: "pdi", label: "+DI", color: "#16c784", kind: "line" },
      { key: "ndi", label: "-DI", color: "#ea3943", kind: "line" },
    ],
  },
  {
    key: "atr",
    name: "Average True Range",
    kind: "oscillator",
    params: [{ key: "period", label: "Length", def: 14, min: 1, max: 100, step: 1 }],
    outputs: [{ key: "atr", label: "ATR", color: "#ff9800", kind: "line" }],
  },
  {
    key: "obv",
    name: "On-Balance Volume",
    kind: "oscillator",
    params: [],
    outputs: [{ key: "obv", label: "OBV", color: "#2196f3", kind: "line" }],
  },
];

export const indicatorMeta = (key: IndicatorKey): IndicatorMeta =>
  INDICATORS.find((m) => m.key === key) ?? INDICATORS[0];

export interface IndicatorInst {
  id: string;
  key: IndicatorKey;
  params: Record<string, number>;
  color?: string;
  visible?: boolean;
}

export interface ComputedOutput {
  key: string;
  label: string;
  color: string;
  kind: "line" | "histogram";
  values: (number | null)[];
  barColors?: string[];
}

export function defaultParams(key: IndicatorKey): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of indicatorMeta(key).params) out[p.key] = p.def;
  return out;
}

export function newIndicatorId(): string {
  return `ind-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function instLabel(inst: IndicatorInst): string {
  const meta = indicatorMeta(inst.key);
  const vals = meta.params.map((p) => inst.params[p.key] ?? p.def);
  return vals.length ? `${meta.key.toUpperCase()}(${vals.join(",")})` : meta.key.toUpperCase();
}

const LEGACY: Record<string, { key: IndicatorKey; params: Record<string, number>; color?: string }> = {
  ema20: { key: "ema", params: { period: 20 }, color: "#d4af37" },
  ema50: { key: "ema", params: { period: 50 }, color: "#2196f3" },
  sma50: { key: "sma", params: { period: 50 }, color: "#ff9800" },
  bb20: { key: "bb", params: { period: 20, std: 2 } },
};

export function normalizeIndicators(
  input: readonly (string | IndicatorInst)[] | undefined
): IndicatorInst[] {
  if (!input) return [];
  const out: IndicatorInst[] = [];
  for (const item of input) {
    if (typeof item === "string") {
      const hit = LEGACY[item];
      if (hit) out.push({ id: item, key: hit.key, params: { ...hit.params }, color: hit.color });
    } else if (item && typeof item.key === "string") {
      out.push(item);
    }
  }
  return out;
}

const pv = (inst: IndicatorInst, key: string): number => {
  const def = indicatorMeta(inst.key).params.find((p) => p.key === key)?.def ?? 0;
  const v = inst.params[key];
  return typeof v === "number" && Number.isFinite(v) ? v : def;
};

const nulls = (n: number): (number | null)[] => Array(n).fill(null);

function smaArr(vals: number[], period: number): (number | null)[] {
  const out = nulls(vals.length);
  if (period <= 0) return out;
  let sum = 0;
  for (let i = 0; i < vals.length; i++) {
    sum += vals[i];
    if (i >= period) sum -= vals[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

function emaArr(vals: number[], period: number): (number | null)[] {
  const out = nulls(vals.length);
  if (period <= 0 || vals.length < period) return out;
  const k = 2 / (period + 1);
  let e = 0;
  for (let i = 0; i < period; i++) e += vals[i];
  e /= period;
  out[period - 1] = e;
  for (let i = period; i < vals.length; i++) {
    e = vals[i] * k + e * (1 - k);
    out[i] = e;
  }
  return out;
}

function emaNan(x: number[], period: number): number[] {
  const out = Array(x.length).fill(NaN);
  if (period <= 0 || x.length < period) return out;
  const k = 2 / (period + 1);
  let e = 0;
  for (let i = 0; i < period; i++) e += x[i];
  e /= period;
  out[period - 1] = e;
  for (let i = period; i < x.length; i++) out[i] = x[i] * k + out[i - 1] * (1 - k);
  return out;
}

function emaOnDefined(x: number[], start: number, period: number): (number | null)[] {
  const out = nulls(x.length);
  let idx = start;
  while (idx < x.length && Number.isNaN(x[idx])) idx++;
  if (idx + period > x.length) return out;
  const k = 2 / (period + 1);
  let e = 0;
  for (let i = idx; i < idx + period; i++) e += x[i];
  e /= period;
  out[idx + period - 1] = e;
  for (let i = idx + period; i < x.length; i++) {
    e = x[i] * k + e * (1 - k);
    out[i] = e;
  }
  return out;
}

function rsiArr(closes: number[], period: number): (number | null)[] {
  const n = closes.length;
  const out = nulls(n);
  if (n < period + 1 || period <= 0) return out;
  let ag = 0;
  let al = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) ag += d;
    else al -= d;
  }
  ag /= period;
  al /= period;
  const val = (g: number, l: number) => (l === 0 ? 100 : 100 - 100 / (1 + g / l));
  out[period] = val(ag, al);
  for (let i = period + 1; i < n; i++) {
    const d = closes[i] - closes[i - 1];
    ag = (ag * (period - 1) + (d > 0 ? d : 0)) / period;
    al = (al * (period - 1) + (d < 0 ? -d : 0)) / period;
    out[i] = val(ag, al);
  }
  return out;
}

function macdArr(
  closes: number[],
  fast: number,
  slow: number,
  signal: number
): [(number | null)[], (number | null)[], (number | null)[]] {
  const n = closes.length;
  if (n < slow + signal || fast < 1 || slow < 2 || signal < 1) {
    return [nulls(n), nulls(n), nulls(n)];
  }
  const ef = emaNan(closes, fast);
  const es = emaNan(closes, slow);
  const diff = ef.map((v, i) => v - es[i]);
  const macdLine: (number | null)[] = diff.map((v, i) => (i < slow - 1 || Number.isNaN(v) ? null : v));
  const sigLine = emaOnDefined(diff, slow - 1, signal);
  const hist = macdLine.map((m, i) => {
    const s = sigLine[i];
    return m == null || s == null ? null : m - s;
  });
  return [macdLine, sigLine, hist];
}

function bollingerArr(
  closes: number[],
  period: number,
  stdMult: number
): [(number | null)[], (number | null)[], (number | null)[]] {
  const mid = smaArr(closes, period);
  const upper = nulls(closes.length);
  const lower = nulls(closes.length);
  for (let i = 0; i < closes.length; i++) {
    if (mid[i] == null) continue;
    const from = Math.max(0, i - period + 1);
    const mean = mid[i] as number;
    let acc = 0;
    for (let j = from; j <= i; j++) acc += (closes[j] - mean) * (closes[j] - mean);
    const sd = Math.sqrt(acc / (i - from + 1));
    upper[i] = mean + stdMult * sd;
    lower[i] = mean - stdMult * sd;
  }
  return [upper, mid, lower];
}

function atrArr(bars: Candle[], period: number): (number | null)[] {
  const n = bars.length;
  if (n < period + 1 || period <= 0) return nulls(n);
  const tr: number[] = [bars[0].high - bars[0].low];
  for (let i = 1; i < n; i++) {
    const c = bars[i];
    const p = bars[i - 1];
    tr.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close)));
  }
  const out = nulls(n);
  let s = 0;
  for (let i = 1; i <= period; i++) s += tr[i];
  let prev = s / period;
  out[period] = prev;
  for (let i = period + 1; i < n; i++) {
    prev = (prev * (period - 1) + tr[i]) / period;
    out[i] = prev;
  }
  return out;
}

function vwapArr(bars: Candle[]): (number | null)[] {
  const out = nulls(bars.length);
  let cumPv = 0;
  let cumV = 0;
  let prevDay: number | null = null;
  for (let i = 0; i < bars.length; i++) {
    const c = bars[i];
    const day = Math.floor(c.time / 86400);
    if (prevDay !== null && day !== prevDay) {
      cumPv = 0;
      cumV = 0;
    }
    const typical = (c.high + c.low + c.close) / 3;
    cumPv += typical * c.volume;
    cumV += c.volume;
    out[i] = cumV > 0 ? cumPv / cumV : null;
    prevDay = day;
  }
  return out;
}

function supertrendArr(
  bars: Candle[],
  period: number,
  mult: number
): { values: (number | null)[]; dir: (number | null)[] } {
  const n = bars.length;
  const values = nulls(n);
  const dir: (number | null)[] = nulls(n);
  const atrs = atrArr(bars, period);
  if (n === 0 || atrs[n - 1] == null) return { values, dir };
  const upper: (number | null)[] = nulls(n);
  const lower: (number | null)[] = nulls(n);
  for (let i = 0; i < n; i++) {
    const a = atrs[i];
    if (a == null) continue;
    const hl2 = (bars[i].high + bars[i].low) / 2;
    const bu = hl2 + mult * a;
    const bl = hl2 - mult * a;
    const pu = upper[i - 1];
    const pl = lower[i - 1];
    if (i === 0 || pu == null || pl == null) {
      upper[i] = bu;
      lower[i] = bl;
      continue;
    }
    const pc = bars[i - 1].close;
    upper[i] = bu < pu || pc > pu ? bu : pu;
    lower[i] = bl > pl || pc < pl ? bl : pl;
    const prevDir = dir[i - 1] == null ? 1 : (dir[i - 1] as number);
    if (dir[i - 1] == null) dir[i] = 1;
    else if (prevDir === 1) dir[i] = bars[i].close < (lower[i] as number) ? -1 : 1;
    else dir[i] = bars[i].close > (upper[i] as number) ? 1 : -1;
    values[i] = dir[i] === -1 ? upper[i] : lower[i];
  }
  return { values, dir };
}

function stochArr(
  bars: Candle[],
  kPeriod: number,
  dPeriod: number
): [(number | null)[], (number | null)[]] {
  const n = bars.length;
  const k = nulls(n);
  for (let i = kPeriod - 1; i < n; i++) {
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = i - kPeriod + 1; j <= i; j++) {
      if (bars[j].high > hh) hh = bars[j].high;
      if (bars[j].low < ll) ll = bars[j].low;
    }
    k[i] = hh === ll ? 50 : (100 * (bars[i].close - ll)) / (hh - ll);
  }
  const d = nulls(n);
  for (let i = kPeriod - 1 + dPeriod - 1; i < n; i++) {
    let s = 0;
    let c = 0;
    for (let j = i - dPeriod + 1; j <= i; j++) {
      if (k[j] != null) {
        s += k[j] as number;
        c++;
      }
    }
    if (c) d[i] = s / c;
  }
  return [k, d];
}

function adxArr(
  bars: Candle[],
  period: number
): [(number | null)[], (number | null)[], (number | null)[]] {
  const n = bars.length;
  if (n < 2 * period + 1 || period < 2) return [nulls(n), nulls(n), nulls(n)];
  const tr = Array(n).fill(0);
  const pdm = Array(n).fill(0);
  const ndm = Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    const c = bars[i];
    const p = bars[i - 1];
    const up = c.high - p.high;
    const down = p.low - c.low;
    tr[i] = Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close));
    pdm[i] = up > down && up > 0 ? up : 0;
    ndm[i] = down > up && down > 0 ? down : 0;
  }
  let str = 0;
  let sp = 0;
  let sn = 0;
  for (let i = 1; i <= period; i++) {
    str += tr[i];
    sp += pdm[i];
    sn += ndm[i];
  }
  const dx: number[] = [];
  const pdi = nulls(n);
  const ndi = nulls(n);
  for (let i = period; i < n; i++) {
    if (i > period) {
      str = str - str / period + tr[i];
      sp = sp - sp / period + pdm[i];
      sn = sn - sn / period + ndm[i];
    }
    const p = str > 0 ? (100 * sp) / str : 0;
    const m = str > 0 ? (100 * sn) / str : 0;
    pdi[i] = p;
    ndi[i] = m;
    dx.push(p + m > 0 ? (100 * Math.abs(p - m)) / (p + m) : 0);
  }
  const adx = nulls(n);
  if (dx.length < period) return [adx, pdi, ndi];
  let s = 0;
  for (let i = 0; i < period; i++) s += dx[i];
  let prev = s / period;
  adx[2 * period - 1] = prev;
  for (let j = period; j < dx.length; j++) {
    prev = (prev * (period - 1) + dx[j]) / period;
    adx[period + j] = prev;
  }
  return [adx, pdi, ndi];
}

function obvArr(bars: Candle[]): (number | null)[] {
  const out = nulls(bars.length);
  if (!bars.length) return out;
  let cum = 0;
  out[0] = 0;
  for (let i = 1; i < bars.length; i++) {
    const d = bars[i].close - bars[i - 1].close;
    if (d > 0) cum += bars[i].volume;
    else if (d < 0) cum -= bars[i].volume;
    out[i] = cum;
  }
  return out;
}

export function computeIndicator(inst: IndicatorInst, bars: Candle[]): ComputedOutput[] {
  const meta = indicatorMeta(inst.key);
  const n = bars.length;
  const closes = bars.map((b) => b.close);
  const outs: ComputedOutput[] = meta.outputs.map((o) => ({
    key: o.key,
    label: o.label,
    color: o.color,
    kind: o.kind,
    values: nulls(n),
  }));
  const put = (i: number, vals: (number | null)[]) => {
    outs[i].values = vals;
  };

  switch (inst.key) {
    case "ema":
      put(0, emaArr(closes, pv(inst, "period")));
      break;
    case "sma":
      put(0, smaArr(closes, pv(inst, "period")));
      break;
    case "bb": {
      const [u, m, l] = bollingerArr(closes, pv(inst, "period"), pv(inst, "std"));
      put(0, u);
      put(1, m);
      put(2, l);
      break;
    }
    case "supertrend": {
      const { values, dir } = supertrendArr(bars, pv(inst, "period"), pv(inst, "mult"));
      put(0, values);
      outs[0].barColors = values.map((_, i) =>
        dir[i] === 1 ? "#16c784" : dir[i] === -1 ? "#ea3943" : ""
      );
      break;
    }
    case "vwap":
      put(0, vwapArr(bars));
      break;
    case "rsi":
      put(0, rsiArr(closes, pv(inst, "period")));
      break;
    case "macd": {
      const [m, s, h] = macdArr(closes, pv(inst, "fast"), pv(inst, "slow"), pv(inst, "signal"));
      put(0, m);
      put(1, s);
      put(2, h);
      outs[2].barColors = h.map((v) =>
        v == null ? "" : v >= 0 ? "rgba(22,199,132,0.85)" : "rgba(234,57,67,0.85)"
      );
      break;
    }
    case "stoch": {
      const [k, d] = stochArr(bars, pv(inst, "k"), pv(inst, "d"));
      put(0, k);
      put(1, d);
      break;
    }
    case "adx": {
      const [a, p, m] = adxArr(bars, pv(inst, "period"));
      put(0, a);
      put(1, p);
      put(2, m);
      break;
    }
    case "atr":
      put(0, atrArr(bars, pv(inst, "period")));
      break;
    case "obv":
      put(0, obvArr(bars));
      break;
  }

  if (inst.color && outs.length > 0) outs[0].color = inst.color;
  return outs;
}
