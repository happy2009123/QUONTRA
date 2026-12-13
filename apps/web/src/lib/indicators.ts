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
  | "obv"
  | "cci"
  | "willr"
  | "mfi"
  | "roc"
  | "momentum"
  | "aroon"
  | "psar"
  | "wma"
  | "hma"
  | "stochrsi"
  | "kc"
  | "donchian";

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
  {
    key: "cci",
    name: "Commodity Channel Index",
    kind: "oscillator",
    params: [{ key: "period", label: "Length", def: 20, min: 2, max: 200, step: 1 }],
    outputs: [{ key: "cci", label: "CCI", color: "#ff9800", kind: "line" }],
  },
  {
    key: "willr",
    name: "Williams %R",
    kind: "oscillator",
    params: [{ key: "period", label: "Length", def: 14, min: 2, max: 200, step: 1 }],
    outputs: [{ key: "willr", label: "%R", color: "#ea3943", kind: "line" }],
  },
  {
    key: "mfi",
    name: "Money Flow Index",
    kind: "oscillator",
    params: [{ key: "period", label: "Length", def: 14, min: 2, max: 200, step: 1 }],
    outputs: [{ key: "mfi", label: "MFI", color: "#16c784", kind: "line" }],
  },
  {
    key: "roc",
    name: "Rate of Change",
    kind: "oscillator",
    params: [{ key: "period", label: "Length", def: 12, min: 1, max: 200, step: 1 }],
    outputs: [{ key: "roc", label: "ROC", color: "#2196f3", kind: "line" }],
  },
  {
    key: "momentum",
    name: "Momentum",
    kind: "oscillator",
    params: [{ key: "period", label: "Length", def: 10, min: 1, max: 200, step: 1 }],
    outputs: [{ key: "mom", label: "Mom", color: "#ab47bc", kind: "line" }],
  },
  {
    key: "aroon",
    name: "Aroon",
    kind: "oscillator",
    params: [{ key: "period", label: "Length", def: 14, min: 2, max: 200, step: 1 }],
    outputs: [
      { key: "up", label: "Aroon Up", color: "#2196f3", kind: "line" },
      { key: "down", label: "Aroon Down", color: "#ea3943", kind: "line" },
    ],
  },
  {
    key: "psar",
    name: "Parabolic SAR",
    kind: "overlay",
    params: [
      { key: "step", label: "Step", def: 0.02, min: 0.001, max: 0.2, step: 0.001 },
      { key: "max", label: "Max AF", def: 0.2, min: 0.01, max: 1, step: 0.01 },
    ],
    outputs: [{ key: "psar", label: "PSAR", color: "#7e57c2", kind: "line" }],
  },
  {
    key: "wma",
    name: "Weighted Moving Average",
    kind: "overlay",
    params: [{ key: "period", label: "Length", def: 20, min: 1, max: 500, step: 1 }],
    outputs: [{ key: "wma", label: "WMA", color: "#26c6da", kind: "line" }],
  },
  {
    key: "hma",
    name: "Hull Moving Average",
    kind: "overlay",
    params: [{ key: "period", label: "Length", def: 20, min: 2, max: 500, step: 1 }],
    outputs: [{ key: "hma", label: "HMA", color: "#16c784", kind: "line" }],
  },
  {
    key: "stochrsi",
    name: "Stochastic RSI",
    kind: "oscillator",
    params: [
      { key: "rsiPeriod", label: "RSI Length", def: 14, min: 2, max: 100, step: 1 },
      { key: "k", label: "%K", def: 14, min: 1, max: 100, step: 1 },
      { key: "d", label: "%D", def: 3, min: 1, max: 100, step: 1 },
    ],
    outputs: [
      { key: "k", label: "%K", color: "#2196f3", kind: "line" },
      { key: "d", label: "%D", color: "#ff9800", kind: "line" },
    ],
  },
  {
    key: "kc",
    name: "Keltner Channels",
    kind: "overlay",
    params: [
      { key: "period", label: "Length", def: 20, min: 2, max: 500, step: 1 },
      { key: "mult", label: "Multiplier", def: 2, min: 0.5, max: 10, step: 0.1 },
    ],
    outputs: [
      { key: "upper", label: "KC Up", color: "rgba(212,175,55,0.55)", kind: "line" },
      { key: "mid", label: "KC Mid", color: "rgba(139,139,147,0.9)", kind: "line" },
      { key: "lower", label: "KC Low", color: "rgba(212,175,55,0.55)", kind: "line" },
    ],
  },
  {
    key: "donchian",
    name: "Donchian Channels",
    kind: "overlay",
    params: [{ key: "period", label: "Length", def: 20, min: 2, max: 500, step: 1 }],
    outputs: [
      { key: "upper", label: "DC Up", color: "rgba(33,150,243,0.7)", kind: "line" },
      { key: "mid", label: "DC Mid", color: "rgba(139,139,147,0.9)", kind: "line" },
      { key: "lower", label: "DC Low", color: "rgba(33,150,243,0.7)", kind: "line" },
    ],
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

function cciArr(bars: Candle[], period: number): (number | null)[] {
  const n = bars.length;
  const out = nulls(n);
  if (n < period || period <= 0) return out;
  const tp = bars.map((b) => (b.high + b.low + b.close) / 3);
  for (let i = period - 1; i < n; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += tp[j];
    const sma = sum / period;
    let dev = 0;
    for (let j = i - period + 1; j <= i; j++) dev += Math.abs(tp[j] - sma);
    dev /= period;
    out[i] = dev === 0 ? 0 : (tp[i] - sma) / (0.015 * dev);
  }
  return out;
}

function willrArr(bars: Candle[], period: number): (number | null)[] {
  const n = bars.length;
  const out = nulls(n);
  if (n < period || period <= 0) return out;
  for (let i = period - 1; i < n; i++) {
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      if (bars[j].high > hh) hh = bars[j].high;
      if (bars[j].low < ll) ll = bars[j].low;
    }
    out[i] = hh === ll ? -50 : (-100 * (hh - bars[i].close)) / (hh - ll);
  }
  return out;
}

function mfiArr(bars: Candle[], period: number): (number | null)[] {
  const n = bars.length;
  const out = nulls(n);
  if (n < period + 1 || period <= 0) return out;
  const tp = bars.map((b) => (b.high + b.low + b.close) / 3);
  const pos: number[] = [0];
  const neg: number[] = [0];
  for (let i = 1; i < n; i++) {
    const flow = tp[i] * bars[i].volume;
    pos[i] = tp[i] > tp[i - 1] ? flow : 0;
    neg[i] = tp[i] < tp[i - 1] ? flow : 0;
  }
  for (let i = period; i < n; i++) {
    let p = 0;
    let m = 0;
    for (let j = i - period + 1; j <= i; j++) {
      p += pos[j];
      m += neg[j];
    }
    out[i] = m === 0 ? 100 : 100 - 100 / (1 + p / m);
  }
  return out;
}

function rocArr(closes: number[], period: number): (number | null)[] {
  const out = nulls(closes.length);
  if (period <= 0) return out;
  for (let i = period; i < closes.length; i++) {
    const base = closes[i - period];
    out[i] = base === 0 ? null : (100 * (closes[i] - base)) / base;
  }
  return out;
}

function momentumArr(closes: number[], period: number): (number | null)[] {
  const out = nulls(closes.length);
  if (period <= 0) return out;
  for (let i = period; i < closes.length; i++) out[i] = closes[i] - closes[i - period];
  return out;
}

function aroonArr(
  bars: Candle[],
  period: number
): [(number | null)[], (number | null)[]] {
  const n = bars.length;
  const up = nulls(n);
  const down = nulls(n);
  if (n <= period || period <= 0) return [up, down];
  for (let i = period; i < n; i++) {
    let hh = -Infinity;
    let ll = Infinity;
    let hhIdx = i;
    let llIdx = i;
    for (let j = i - period; j <= i; j++) {
      if (bars[j].high >= hh) {
        hh = bars[j].high;
        hhIdx = j;
      }
      if (bars[j].low <= ll) {
        ll = bars[j].low;
        llIdx = j;
      }
    }
    up[i] = (100 * (period - (i - hhIdx))) / period;
    down[i] = (100 * (period - (i - llIdx))) / period;
  }
  return [up, down];
}

function psarArr(bars: Candle[], step: number, maxAf: number): (number | null)[] {
  const n = bars.length;
  const out = nulls(n);
  if (n < 3) return out;
  let isLong = bars[1].close >= bars[0].close;
  let sar = isLong
    ? Math.min(bars[0].low, bars[1].low)
    : Math.max(bars[0].high, bars[1].high);
  let ep = isLong
    ? Math.max(bars[0].high, bars[1].high)
    : Math.min(bars[0].low, bars[1].low);
  let af = step;
  for (let i = 2; i < n; i++) {
    const c = bars[i];
    const prev = bars[i - 1];
    sar = sar + af * (ep - sar);
    if (isLong) {
      sar = Math.min(sar, prev.low, bars[i - 2].low);
      if (c.low <= sar) {
        isLong = false;
        sar = ep;
        ep = c.low;
        af = step;
      } else if (c.high > ep) {
        ep = c.high;
        af = Math.min(af + step, maxAf);
      }
    } else {
      sar = Math.max(sar, prev.high, bars[i - 2].high);
      if (c.high >= sar) {
        isLong = true;
        sar = ep;
        ep = c.high;
        af = step;
      } else if (c.low < ep) {
        ep = c.low;
        af = Math.min(af + step, maxAf);
      }
    }
    out[i] = sar;
  }
  return out;
}

function wmaArr(vals: number[], period: number): (number | null)[] {
  const n = vals.length;
  const out = nulls(n);
  if (period <= 0) return out;
  const denom = (period * (period + 1)) / 2;
  for (let i = period - 1; i < n; i++) {
    let s = 0;
    for (let j = 0; j < period; j++) s += vals[i - j] * (period - j);
    out[i] = s / denom;
  }
  return out;
}

function hmaArr(vals: number[], period: number): (number | null)[] {
  const n = vals.length;
  const out = nulls(n);
  const half = Math.max(1, Math.floor(period / 2));
  const sqrtP = Math.max(1, Math.floor(Math.sqrt(period)));
  if (period < 2 || n < period) return out;
  const wHalf = wmaArr(vals, half);
  const wFull = wmaArr(vals, period);
  const raw: (number | null)[] = vals.map((_, i) =>
    wHalf[i] == null || wFull[i] == null
      ? null
      : 2 * (wHalf[i] as number) - (wFull[i] as number)
  );
  const first = raw.findIndex((v) => v != null);
  if (first < 0) return out;
  const denom = (sqrtP * (sqrtP + 1)) / 2;
  for (let i = first + sqrtP - 1; i < n; i++) {
    let s = 0;
    let ok = true;
    for (let j = 0; j < sqrtP; j++) {
      const v = raw[i - j];
      if (v == null) {
        ok = false;
        break;
      }
      s += v * (sqrtP - j);
    }
    if (ok) out[i] = s / denom;
  }
  return out;
}

function stochRsiArr(
  closes: number[],
  rsiPeriod: number,
  kPeriod: number,
  dPeriod: number
): [(number | null)[], (number | null)[]] {
  const n = closes.length;
  const k = nulls(n);
  const d = nulls(n);
  const rsi = rsiArr(closes, rsiPeriod);
  for (let i = rsiPeriod + kPeriod - 1; i < n; i++) {
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = i - kPeriod + 1; j <= i; j++) {
      const v = rsi[j];
      if (v == null) continue;
      if (v > hh) hh = v;
      if (v < ll) ll = v;
    }
    const v = rsi[i];
    if (v != null && hh > -Infinity) k[i] = hh === ll ? 0 : (100 * (v - ll)) / (hh - ll);
  }
  for (let i = 0; i < n; i++) {
    let s = 0;
    let c = 0;
    for (let j = i - dPeriod + 1; j <= i; j++) {
      if (j >= 0 && k[j] != null) {
        s += k[j] as number;
        c++;
      }
    }
    if (c === dPeriod && dPeriod > 0) d[i] = s / dPeriod;
  }
  return [k, d];
}

function kcArr(
  bars: Candle[],
  period: number,
  mult: number
): [(number | null)[], (number | null)[], (number | null)[]] {
  const n = bars.length;
  const mid = emaArr(
    bars.map((b) => b.close),
    period
  );
  const atrs = atrArr(bars, period);
  const upper = nulls(n);
  const lower = nulls(n);
  for (let i = 0; i < n; i++) {
    const a = atrs[i];
    if (mid[i] == null || a == null) continue;
    upper[i] = (mid[i] as number) + mult * a;
    lower[i] = (mid[i] as number) - mult * a;
  }
  return [upper, mid, lower];
}

function donchianArr(
  bars: Candle[],
  period: number
): [(number | null)[], (number | null)[], (number | null)[]] {
  const n = bars.length;
  const upper = nulls(n);
  const mid = nulls(n);
  const lower = nulls(n);
  if (period <= 0) return [upper, mid, lower];
  for (let i = period - 1; i < n; i++) {
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      if (bars[j].high > hh) hh = bars[j].high;
      if (bars[j].low < ll) ll = bars[j].low;
    }
    upper[i] = hh;
    lower[i] = ll;
    mid[i] = (hh + ll) / 2;
  }
  return [upper, mid, lower];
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
    case "cci":
      put(0, cciArr(bars, pv(inst, "period")));
      break;
    case "willr":
      put(0, willrArr(bars, pv(inst, "period")));
      break;
    case "mfi":
      put(0, mfiArr(bars, pv(inst, "period")));
      break;
    case "roc":
      put(0, rocArr(closes, pv(inst, "period")));
      break;
    case "momentum":
      put(0, momentumArr(closes, pv(inst, "period")));
      break;
    case "aroon": {
      const [u, d] = aroonArr(bars, pv(inst, "period"));
      put(0, u);
      put(1, d);
      break;
    }
    case "psar":
      put(0, psarArr(bars, pv(inst, "step"), pv(inst, "max")));
      break;
    case "wma":
      put(0, wmaArr(closes, pv(inst, "period")));
      break;
    case "hma":
      put(0, hmaArr(closes, pv(inst, "period")));
      break;
    case "stochrsi": {
      const [k, d] = stochRsiArr(
        closes,
        pv(inst, "rsiPeriod"),
        pv(inst, "k"),
        pv(inst, "d")
      );
      put(0, k);
      put(1, d);
      break;
    }
    case "kc": {
      const [u, m, l] = kcArr(bars, pv(inst, "period"), pv(inst, "mult"));
      put(0, u);
      put(1, m);
      put(2, l);
      break;
    }
    case "donchian": {
      const [u, m, l] = donchianArr(bars, pv(inst, "period"));
      put(0, u);
      put(1, m);
      put(2, l);
      break;
    }
  }

  if (inst.color && outs.length > 0) outs[0].color = inst.color;
  return outs;
}
