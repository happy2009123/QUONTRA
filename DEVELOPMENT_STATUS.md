# QUONTRA — Development Status

AI-powered multi-market trading intelligence platform.
Last verified: full `next build` passes (exit 0), `npm run lint` passes (0 errors,
10 advisory warnings), backend `pytest tests -q` → **117 passed**.
Live deployments verified: `web-jfco.vercel.app` + `quontra.onrender.com`.

**UI/UX overhaul (commit `81dd7b2`)**: professional redesign across all pages —
`lucide-react` icons everywhere (replaced unicode glyphs), shared primitives in
`components/ui.tsx` (`PageHeader`, `Card`, `Button`, `Skeleton`, `EmptyState`,
`Badge`, `Field`, `StatusDot`), global toast system (`components/Toast.tsx`,
wired in root layout), new SVG logo mark (`components/Logo.tsx`), reworked sidebar
(grouped nav + active gold indicator + user chip) and desktop `TopBar` (live feed
health pill + UTC clock), friendly service-status component
(`components/ServiceStatus.tsx`, raw backend keys humanized on dashboard/settings),
skeleton loading states, success/error toasts on every mutating action (paper
orders, monitor start/stop, status updates, settings saves, backtest runs,
analyses), equity-curve area fill, landing stats fixed (117 tests), auth pages
with logo + spinner. Lint 0 errors / 10 advisory warnings; `next build` passes;
CI green; Vercel deploy verified live.

**Performance + profitability (commits `2e8aed2`, `1b3f34c`, `52f4f07`)**:
- *Engine optimization*: backtest hot paths rewritten to O(n) with **bit-identical
  outputs** — `find_swings` genexpr → tight loops, BOS/CHOCH swing tracking via
  dict lookups, FVG/order-block mitigation via suffix min/max arrays,
  `liquidity_sweeps` via monotonic deques, append-only strategy window (no
  per-bar slice rebuild, strategy skipped while in position), incremental
  `atr()` memo (id-keyed, bounded FIFO). Verified by freezing 800 candles to
  disk and diffing old-code vs new-code outputs: **31/31 strategies identical**;
  pytest 117 passed. Speed: full 31-strategy sweep 126.5s → 25–32s (≈4×),
  `mstruct` 11.4s → 0.5s (≈22×), `atr` 546 calls → 0.014s; 2000-bar runs now
  1.5–6s per strategy (was 55–180s) — enables full cross-market sweeps in ~14 min.
- *Cross-market validation*: all 31 strategies × 5 markets (BTC/ETH/SOL 1h,
  NIFTY50 1D, EUR/USD 1h), 2000 bars each, realistic costs → robust winners
  (net>0 & PF≥1.2 in ≥3/5 markets): **swing (4/5, +9.6k), breaker (4/5, +3.4k),
  sd (4/5), sma (3/5, +1.5k), swing2 (3/5)**; worst: fvg, scalp, mstruct, vwap.
  Shipped as `recommended: true` on `GET /api/strategies` (`RECOMMENDED` set in
  `strategies/__init__.py`) with UI surfacing: ★ badge + sort-to-top in
  `StrategyPanel` and the backtest strategy select, gold "Recommended — validated
  across 5 markets" pill; asserted in `test_api.py`.
- *Confidence experiment (honest result)*: every backtest trade now records the
  signal's `confidence` (0–100) and `BacktestConfig.min_confidence` can gate
  entries (default 0 = off, behavior-identical). Precision-by-confidence on
  frozen BTC data: 614/647 trades are already 80+ (win 50.8%); 70–79 bucket
  loses (−480); no monotonic relationship → the coarse `score_confidence` has no
  gating power, so the gate is **shipped default-off and not exposed via API**;
  the recommended-strategy set is the profitability lever, not the gate.
- *Signal-quality report* (5 markets × 2000 bars; precision = profitable-trade
  rate, recall = oracle ±2×ATR/48-bar opportunities captured by ≥1 strategy,
  accuracy = per-bar stance vs oracle): all-31 **P=40.7% R=94.0% F1=56.7
  Acc=24.9% but net −59k**; recommended-5 **P=40.4% R=40.5% F1=39.7
  Acc=23.0% net +16.3k**; **per-market validated (top strategies for THAT
  symbol: BTC displacement/swing/intraday/atr/breaker, ETH swing/sma/bb/
  breaker/ema, SOL swing/premdisc/intraday/sr/sma, NIFTY50 swing/breaker/crt/
  sma/swing2, EUR/USD brk/sd) → P=53.5% R=40.3% F1=41.0 Acc=27.5%
  exp +26.8/trade net +34.9k** — best on every metric except raw recall;
  ensemble-agreement mode tested (P=50.8% but R=4.1%) and rejected as default.
  Caveat: retrospective/in-sample selection from the same sweep (not a
  live-forward claim); metrics are informational, not financial advice.
- *Per-market recommendations shipped* (`70b9e44`): `GET /api/strategies?
  market=&symbol=` returns ordered `market_recommended` + per-strategy
  `market_recommended` flag (validated per-symbol sets, market-union fallback,
  global set last — never invents per-symbol claims); StrategyPanel refetches
  with market/symbol, sorts ★★/★/rest, shows the gold "★ Top strategy for this
  market" pill, and auto-selects the market's top strategy on load/market
  change (chart + backtest pages both default away from `supertrend`, which
   validation ranked 0/5 markets, −2.5k). Tests assert the exact BTC set and
   both fallbacks; lint 0/10; build passes; CI green; Render + Vercel verified.
- *Reference dashboard redesign shipped* (`edd0686`, no Trading Journal per
  user): sidebar = Q logo + tagline + flat nav (Home/Live Charts/AI Analysis/
  Strategy Lab/Market Scanner→#scanner/Portfolio/Alerts/Settings/Premium),
  top ticker chips (BTC/ETH/SOL live quotes), welcome header w/ streak + Pro
  pills, chart panel (custom toolbar, drawing icons, OHLC legend, range tabs)
  + AI Market Analysis panel (strategy tabs, BUY/SELL + confidence pill,
  Entry/SL/T1|T2), row 2 = Watchlist / Strategy Selection / Trading Signals /
  Portfolio Overview, row 3 = Market Scanner / News & Insights (real quote-
  generated, honest "QUONTRA Data" label) / Quick Actions / QUONTRA Pro.
  Paper performance now returns `closed_positions` (for today's P&L + equity
  curve). Lint 0/10, build green, 120 pytest green, CI + Vercel verified.
- *Win-rate A/B (honest result)*: config-C sets × 5 markets × 2000 bars under
  new default-off `BacktestConfig` knobs (`fixed_target_r`, `regime_ema`):
  baseline (structure targets) **mean P=53.2 net +33.9k exp 25.4**;
  **fixed 1.5R target → mean P=55.3 (+2.1pp) but net +19.5k (−43%) exp 13.0**;
  2.0R → P=51.8; EMA100 trend filter → P=48.2 (hurts structural strategies);
  combo → P=50.4. Win rate *can* be raised via fixed-R targets, but payoff
  per win drops — classic WR/payoff tradeoff; **defaults unchanged
  (profit-optimal)**, knobs exposed on `POST /api/backtest` + Backtest page
  "Target (R)" / "EMA filter" fields (empty = Auto/Off). Also fixed
  `market_recommended` lookup for `BASE/QUOTE` instrument symbols
  (`BTC/USDT` → validated `BTC` set instead of the market union).

---

## Phase tracker

### Phase 1 — Project foundation ✅ COMPLETED
- `apps/web/` Next.js 16.4.6 + React 19 + Tailwind CSS v4 scaffolding (`src/app`, `src/components`, `src/lib`, `src/middleware.ts`)
- `apps/api/` FastAPI app (`main.py`) + `quontra_api` package; `apps/api/requirements.txt`
- `packages/` reserved for shared TS packages (empty placeholders; all logic currently in backend Python)
- Premium dark/gold theme `src/app/globals.css` (`#050505`, gold `#d4af37`, bull `#16c784`, bear `#ea3943`, panel `#0d0d0f`, `font-geist-sans/mono`, responsive)
- Supabase integration: `src/lib/supabase.ts` (server, `@supabase/ssr`), `src/lib/supabase-browser.ts`, `src/app/auth/actions.ts` (signIn/signUp/signOut/getSession), `src/middleware.ts` (protected prefixes `/dashboard /chart /signals /backtest /paper /settings`, redirects), `(app)/layout.tsx` auth guard
- `supabase/migrations/0001_init.sql`: `profiles`, `watchlist_items`, `saved_strategies`, `signals`, `notification_prefs`, `notification_events`, `paper_accounts`, `paper_positions`, `paper_orders`, `backtest_runs`; per-user RLS on every table; `handle_new_user` trigger
- `.env.example` pattern (see Environment section); no secrets committed
- App shell: responsive sidebar + mobile bottom nav (`components/nav.tsx`), root `layout.tsx`, landing `page.tsx`, `/login`, `/register`

### Phase 2 — Market data ✅ COMPLETED (Hyperliquid + keyless Yahoo for India/Forex)
- `quontra_api/marketdata/base.py` (`Candle`, `Quote`, `Instrument`, `MarketDataError`, `DataNotConfigured`, `MarketStatus`)
- `hyperliquid.py`: REST `POST /info` `metaAndAssetCtxs`, `candleSnapshot`, `l2Book`; WS `subscribe` + reconnect; dynamic instrument discovery incl. `xyz:` namespace; no hardcoded symbol list; `XYZ100`-class instruments supported; display timeframes `1D`/`1W` mapped to native `1d`/`1w`
- `yahoo.py` (`YahooAdapter`): default provider for India + Forex (keyless, `INDIA_PROVIDER`/`FOREX_PROVIDER` empty → yahoo); India symbols `^NSEI`-class + `.NS` equities, forex `{PAIR}=X`; `2h`/`4h`/`1W`/`3m` aggregated from base intervals; OHLC rows repaired (clamped) and non-positive rows dropped before validation; honest NSE/FX session status
- `india.py` / `forex.py` (legacy credentialed adapters): used when `INDIA_PROVIDER`/`FOREX_PROVIDER` name an authorized provider; honest **503 `DATA_NOT_CONFIGURED`** only if configured provider is unavailable; **never fabricates data**
- `marketdata/__init__.py` `MarketDataService`: routing, `validate_candles` (OHLC sanity, monotonic ordering, gap/freshness reporting → `DATA_STALE`, `DATA_MISSING`, `MARKET_CLOSED` handling)
- API routes: `GET /api/markets/{market}/instruments|status|candles|quote`, `POST /api/analyze`
- `ws.py` `ConnectionManager` (`/ws/market`), subscribe/unsubscribe, live ticks, 15s heartbeat with `stale` flags, disconnect cleanup; upstream provider streams reconnect

### Phase 3 — Charting ✅ COMPLETED
- `components/PriceChart.tsx`: TradingView **Lightweight Charts v5** (`createChart`, `CandlestickSeries`, `HistogramSeries`, `createSeriesMarkers`, `createPriceLine`)
- candlesticks + volume; 1m/3m/5m/15m/30m/1h/2h/4h/1D/1W; live WS updates updating current/last candle; auto-reconnect 3s; staleness watchdog + `STALE DATA` + `WS OFF`; disconnect warnings; `LIVE`/source/last-update badges; fullscreen; responsive; no signal from invalid/stale data
- overlays: entry, stop-loss, targets (T1…), support/resistance, unmitigated FVG midlines, BUY/SELL markers
- `fmtTime`/`fmtPrice`/`fmtPct`/`fmtCompact`/`fmtAge` (`src/lib/format.ts`)

### Phase 4 — Strategies ✅ COMPLETED
- `quontra_api/structure.py`: swings, BOS/CHOCH, market structure, support/resistance, supply/demand, FVG, order blocks, breaker blocks, liquidity sweeps, premium/discount
- `quontra_api/indicators.py`: SMA, EMA, RSI, MACD, Bollinger, ATR, VWAP, Supertrend, Stochastic (pure functions)
- `quontra_api/strategies/`: `base`, `price_action`, `smc`, `indicators_strat`, `specialized`, `custom`, `__init__.py` registry
- **31 registered strategies** (`/api/strategies` → count 31); categories Price Action / Smart Money Concepts / Specialized / Indicator-based / Custom
- Support & Resistance · Supply/Demand · Breakout · Trend Following · Market Structure · Swing · Momentum · Mean Reversion · ICT/SMC · Fair Value Gap · Order Block · Breaker Block · Liquidity Sweep · BOS · CHOCH · Displacement · Premium/Discount · CRT · Scalping · Intraday · Swing Trading · Multi-timeframe · RSI · MACD · VWAP · EMA/SMA · Bollinger Bands · ATR · Supertrend · Custom
- `StrategyResult`, `Condition`, `Direction`, `no_trade()` with `conditions_failed` always populated
- `GET /api/strategies`; frontend `components/StrategyPanel.tsx` (search, category filter, live conditions, JSON params, editable defaults, per-strategy timeframes, analyze button, monitor toggle)

### Phase 5 — Automated analysis ✅ COMPLETED
- `engine.py` `AnalysisEngine.analyze(...)`: validate candles → live quote freshness → indicators → market structure → run strategy → multi-timeframe (`_multi_timeframe`, `htf_timeframes`) → conflicts → confidence (0–100 from measurable conditions only) → `entry`/`stop_loss`/`targets`/`risk_reward`/`invalidation` → persist
- `Direction = BUY | SELL | HOLD | NO TRADE`; `HOLD`/`NO TRADE` distinction; `existing_position` handling
- **Position management** (`position_management_view`): `NO TRADE` for position-close-without-signal rules, `HOLD` vs reverse advice separated
- `POST /api/analyze` returns `{signal, timeframe_analysis, conflicts, data_freshness_ms, market_status, generated_at}`; signal saved per-user
- **Signal monitor** (`monitor.py` `SignalMonitor`): recalculation on fresh candles, dedupe keys, dedupe upsert, invalidation tracking, optional `persist`, `notify`; `/api/signals/monitor` start/stop, `/api/signals` history + status
- **AI explanation** (`ai_explainer.py`): `POST /api/ai/explain`; `AI_PROVIDER` + `AI_API_KEY` optional; **deterministic template fallback** — AI only explains verified facts; a signal is produced by deterministic engine; `ai_source` reported honestly
- `components/SignalCard.tsx`: direction badge, confidence, entry/SL/targets, R:R, reason, conditions met/failed, invalidation, timestamp, data freshness, market status, source, MTF table, conflicts, AI explanation, `NO TRADE` reasons

### Phase 6 — Backtesting ✅ COMPLETED
- `backtest.py` `BacktestEngine.run_backtest(...)`: candles from provider; no look-ahead; signal → **next-open fill**; entry/SL/TP exit evaluation on subsequent bars; conservative tie handling; **commission_bps, slippage_bps, spread_bps, risk_per_trade_pct**; starting equity; realized P&L; equity curve; drawdown/max drawdown; win rate; profit factor; avg R:R; trade list; per-timeframe `by_timeframe`; `costs_paid`
- `POST /api/backtest`; `app/(app)/backtest/page.tsx` full UI (market/symbol/strategy/timeframe, costs, risk, equity, results stats, SVG equity curve, trades table)
- `backtest_runs` table + persist

### Phase 7 — Paper trading ✅ COMPLETED
- `paper.py` `PaperTradingEngine`: virtual account `PAPER_STARTING_BALANCE`; virtual buy/sell; `market`/`limit` orders; `stop_loss`/`take_profit` auto-exits; **position sizing** from risk % and invalidation distance; **realistic fees** + slippage/spread applied; **idempotency keys**; unique `(user_id, idempotency_key)`; no double-counting; rejects when no valid price/market data; **FIFO**; account balance/equity; realized + unrealized P&L; order history; **reset account**; performance stats (win rate, profit factor, total/winning/losing, net realized)
- `POST /api/paper/orders`, `POST /api/paper/positions/{id}/close`, `GET /api/paper/account|performance`, `POST /api/paper/reset`
- `app/(app)/paper/page.tsx` full paper-trading UI
- **No real-money execution; no silent live routing**; `notifications.push("position", ...)`

### Phase 8 — AI + notifications ✅ COMPLETED
- AI explanation engine (see Phase 5) — honesty guarantee; never invents values
- `notifications.py` `NotificationService` + `notification_events` + `notification_prefs`
- Notification kinds: signal, position, system, invalidation; `min_confidence`; per-user; per-kind enable
- `GET /api/notifications`, `POST /api/notifications/settings`; `POST /api/signals/{id}/status`
- `GET /health`: honest per-service status (no invented live connectivity)

### Phase 9 — Security / testing ✅ COMPLETED
- **Supabase JWT** auth (`auth.py` `get_current_user`, `AuthUser`, JWT secret `SUPABASE_JWT_SECRET`, service-role vs user clients `supabase_client.py`, no key leakage to frontend; backend-only provider keys)
- **Row Level Security** on every table; per-user `user_id` filters server-side; paper idempotency unique; signal dedupe index
- protected routes frontend (`middleware.ts`) + backend `Depends(get_current_user)`
- **rate limiting** (`check_rate`); input validation (Pydantic `Field`, FastAPI `Query`); structured `HTTPException`; no provider keys in frontend/WS
- `apps/api/tests/` pytest + pytest-asyncio; **101 tests**: indicators, structure, strategies, backtest, paper, engine, marketdata, api (auth, RLS-shape, WS, no-data paths, no-look-ahead, idempotency); `pytest.ini asyncio_mode=auto`
- `next build` + `npm run lint` clean

### Phase 10 — Completed output ✅ COMPLETED
- This document; honest capability summary in README/docs; clean repo; no fake live data; no real-money execution
- Deployment: GitHub `happy2009123/QUONTRA`, `main`, Vercel-ready (`apps/web` root dir, env vars, `next build`)

---

## Remaining / not-yet-enabled (honest, no faking)

| Area | Status |
|------|--------|
| Supabase credentials | App works; auth/RLS/DB-backed features require `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET`, and applying `supabase/migrations/0001_init.sql` **and `0002_monitor_targets.sql`**. Pages render without backend; live data requires backend running. |
| India (NSE/NIFTY/BANKNIFTY/SENSEX + 13 NSE equities) live data | **Live by default via keyless Yahoo Finance** (`INDIA_PROVIDER` empty or `yahoo`). Set `INDIA_PROVIDER` (upstox/kite/dhan) + `INDIA_API_KEY` to upgrade to an authorized tick feed. Without either: honest 503, never fabricated. Yahoo is delayed (~15m), session-gated 09:15–15:30 IST; closed-session candles are accepted with market status reported honestly. |
| Forex live data | **Live by default via keyless Yahoo Finance** (`FOREX_PROVIDER` empty or `yahoo`) — 16 major/minor pairs, Sun 22:00–Fri 22:00 UTC. `FOREX_PROVIDER` + `FOREX_API_KEY` (twelvedata/polygon) upgrades to a professional feed. |
| AI provider | Optional `AI_PROVIDER` + `AI_API_KEY` + `AI_MODEL`; otherwise deterministic explanation fallback. AI never invents data or overrides signal logic. |
| Real-money broker execution | **Not included.** Paper trading only. Real trading would require explicit authorized broker API integration + user authorization + risk controls. |
| `middleware` → `proxy` | Next.js 16 prints a **deprecation warning** for `middleware` convention (suggests rename to `proxy`); currently still supported, build passes. Not an error. |
| Empty `packages/*` | `packages/{indicators,market-data,strategies}` are empty scaffolding; all logic is in `apps/api`. No build impact. |
| ESLint | 10 advisory warnings (`react-hooks/set-state-in-effect` ×9 — standard fetch-in-effect pattern; `no-location-assign-relative-destination` ×1 — correct for the non-React auth-bounce module); **0 errors**. Not blocking. |

---

## Tier 1 — production readiness (implemented)

- **Persistent monitoring**: monitor targets are stored in `public.monitor_targets` (migration `0002`) and reloaded on backend start — restarts no longer drop live signal monitoring. Add/stop monitor writes/deletes the row (in-memory state remains the runtime source of truth).
- **Render keepalive**: when `RENDER_EXTERNAL_URL` is set (Render sets it automatically), the API self-pings `/health` every 10 minutes so the free tier never spins down while monitors are active.
- **Password reset + email confirmation**: "Forgot password?" on `/login` → Supabase reset mail → `/reset-password` (PKCE code exchanged in middleware). Confirmation links land on `/` and redirect to `/dashboard`.
- **External alert channels**: per-user **Telegram bot** + **generic webhook** (Discord/Slack/Zapier) delivery from `quontra_api/channels.py`, configured under Settings → Alert channels, with a "Send test alert" button. Delivery honors per-kind enable/min-confidence prefs; failures never block signal generation.
- **Deep-history backtests**: Hyperliquid candles paginate up to 20k bars; `bars` param on `POST /api/backtest` (500–20000, default 2000); backtest UI offers 1k/2k/5k (engine hot paths are now O(n) — see Performance entry; 2000-bar runs take seconds per strategy).
- **CI**: `.github/workflows/ci.yml` runs pytest (Python 3.12) + eslint + `next build` on every push/PR to `main`.
- **Keyless multi-market**: `YahooAdapter` powers India + Forex out of the box; closed-session freshness is relaxed only when the market reports closed (crypto 24/7 path unchanged).
- **Session auth hardening**: Supabase signs user session tokens with **ES256** — `auth.py` dispatches on the JWT alg (HS256 via `SUPABASE_JWT_SECRET`; ES256/RS256 via cached JWKS from `/auth/v1/.well-known/jwks.json`, `audience=authenticated`), fixing the login/dashboard 401 loop. Frontend `request()` retries token hydration, refreshes once on 401, and a 10s sessionStorage bounce-guard clears the session instead of redirect-looping; `/login` shows the backend's rejection reason.
- **Market-data 502 fixes**: Hyperliquid display timeframes `1D`/`1W` map to native `1d`/`1w` intervals; Yahoo FX rows with `high < max(open,close)` or `low > min(open,close)` are clamped and non-positive rows dropped — all 10 timeframes × 3 markets now return 200 live.
- **Rate-limit keying hardened**: `check_rate` now keys on the **last** `X-Forwarded-For` hop (proxy-appended) instead of `request.client.host`, so each real client gets its own 120 req/min bucket behind Render's proxy and spoofed headers cannot bypass the limit; the in-process counter map is also purged when it exceeds 10k entries. All public market endpoints already called `check_rate`.
- **Next 16 `middleware` → `proxy`**: `src/middleware.ts` renamed to `src/proxy.ts` (`export function proxy` + config) — the file convention Next16 deprecates middleware in favor of; verified locally: `/dashboard` → `307 /login?next=%2Fdashboard`, PKCE `?code=` strip works, no deprecation warning.

---

## Known limitations / non-guarantees (read carefully)

- **Not financial advice.** Signals, backtests, paper results, confidence scores, AI explanations are informational/educational. Past performance ≠ future results. A deterministic rule can be wrong; markets are noisy.
- **Not guaranteed profitability.** No claims of reliable/unproven edge; confidence is derived from measurable conditions; no fabricated numbers.
- **No live-trading guarantees.** Data freshness, provider availability, and market closure are surfaced honestly; no signal on invalid/stale data; no execution guarantee.
- **Crypto (Hyperliquid)** works keyless over public REST+WS. India/Forex run keyless via Yahoo Finance by default; credentialed providers (upstox/kite/dhan, twelvedata/polygon) are optional upgrades. `XYZ100`/`xyz:` instruments come from provider metadata.
- **AI is explanation-only**, not a signal source, and never asserts verified facts it wasn't given.

---

## Verified end-to-end (this session)

- `npm run build` (Turbopack) in `apps/web` → exit 0; routes include `/reset-password`.
- `npm run lint` → exit 0; 0 errors (10 advisory warnings, documented above).
- `python -m pytest tests -q` in `apps/api` → **117 passed** (incl. ES256 session-token tests and XFF rate-limit keying tests).
- Live probes: candles 200 for all 10 timeframes across crypto/india/forex (incl. previously-failing crypto `1D`/`1W` and forex `EUR/USD 1D`), quotes, session status, 759/16/16 instruments, strategies count 31, `/health` reports yahoo providers + `database:connected`.
- **Automated e2e battery** (`quontra_e2e.py`): 29/29 unauthenticated checks pass — full market surface, auth enforcement (401), all 10 frontend routes (public 200, protected `307 → /login?next=…`), WS live quote, HS256 anon key. The **authenticated battery** (paper/analyze/backtest/signals/monitors/channels) is blocked until the test user `quontra.e2e@gmail.com` is confirmed in Supabase Dashboard → Authentication → Users (email confirmation is on; anonymous sign-ins disabled). After confirming, run `python quontra_e2e.py` to complete it — session tokens are ES256, exercising the JWKS auth path end-to-end.
- CI green on `2e8aed2` / `1b3f34c` / `52f4f07` (Linux native-binaries install step works around the win32-only lockfile).
- **Frozen-input equivalence proof**: 800 BTC 1h candles serialized to disk; old-code vs new-code full 31-strategy backtest outputs diffed → 31/31 byte-identical.
- **5-market validation sweep** (31 strategies × BTC/ETH/SOL/NIFTY50/EURUSD, 2000 bars, realistic costs) completed in 864s; ranking persisted in the session artifacts; recommended set live on Render (`/api/strategies` returns `recommended=[sma, sd, swing, breaker, swing2]` + per-market `market_recommended`) and Vercel deployments for `1b3f34c` and `70b9e44` completed.

---

## Environment variables

**apps/web** (see `apps/web/.env.example`):
```
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
NEXT_PUBLIC_API_URL=http://localhost:8000
NEXT_PUBLIC_WS_URL=ws://localhost:8000/ws
```

**apps/api** (see `apps/api/.env.example` if present / `.env`):
```
SUPABASE_URL=
SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
SUPABASE_JWT_SECRET=
SUPABASE_DB_URL=
HYPERLIQUID_API_URL=https://api.hyperliquid.xyz
HYPERLIQUID_WS_URL=wss://api.hyperliquid.xyz/ws
INDIA_PROVIDER=            # empty or "yahoo" = keyless Yahoo feed (default); upstox/kite/dhan = credentialed
INDIA_API_KEY=
FOREX_PROVIDER=            # empty or "yahoo" = keyless Yahoo feed (default); twelvedata/polygon = credentialed
FOREX_API_KEY=
AI_PROVIDER=
AI_API_KEY=
AI_MODEL=
PAPER_STARTING_BALANCE=100000
API_HOST=127.0.0.1
API_PORT=8000
API_CORS_ORIGINS=http://localhost:3000
CORS_ORIGINS=http://localhost:3000            # comma-separated allowed browser origins
RENDER_EXTERNAL_URL=       # set automatically on Render — enables the keepalive self-ping
```
**No secrets are committed.** `.env*` are gitignored.
