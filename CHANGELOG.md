# Changelog

Notable project changes are documented here.

## 0.31.0 — 2026-12-11

- Analyze an inclusive custom date range in Overview and Daily Earnings, including
  ranges that cross months. Partial totals identify months with missing data.
- Select multiple Actors in the earnings legend to highlight their bars and see
  combined revenue, net profit, costs, and profit margin for the period.
- Read daily revenue and profit against a shared dollar axis in Overview.
- Keep the Actor search open with the same query after each selection. Select or
  clear all matching Actors while preserving selections from other searches.

## 0.30.0 — 2026-10-15

- Added yearly earnings, run activity, and user activity with January–December
  bars stacked by Actor, metric controls, filtering, and monthly tooltips.
- Added yearly Actor performance totals, profit rankings, weighted success rates,
  run reliability, and financial comparisons with the previous year.
- Added yearly Traffic & acquisition with summed monthly counts, page-view-weighted
  source/country estimates, and coverage reporting for unavailable data.
- Kept Actor quality independent of timeframe while preserving visible period
  controls and the selected month or year across tab changes.
- Show negative earnings below zero and distinguish unavailable months from
  months with no activity. Mark the current month as partial.
- Keep yearly/background loads from launching per-Actor daily analytics requests.

## 0.29.0 — 2026-09-28

- Fixed duplicate daily earnings caused by treating Apify Console's comma-separated
  multi-Actor profit request as an additional synthetic Actor series, and added
  automatic cleanup for previously stored aggregate series.
- Made Actor colors deterministic from the Actor ID so legends, stacked bars, and
  tooltips stay consistent across earnings, run activity, and user activity views.
- Added expandable Actor legends that highlight matching stacked segments on
  hover or keyboard focus. Every Actor now remains an individual chart segment,
  while daily tooltips rank the true contributors for the hovered day.
- Added compact per-day value labels above the bars while an Actor is highlighted
  from the legend, using currency or count formatting for the active chart.

## 0.28.0 — 2026-09-26

- Added a live recent-run inspector below Run activity that samples each selected
  Actor's latest 200 runs and classifies all outcomes locally.
- Added direct Apify run links, exit codes, duration, build, result and compute
  usage, resource samples, and concise diagnostic signals.
- Limited recent-run loading to one request per selected Actor, shared by all
  status tabs, and stopped failed requests from entering an automatic retry loop.
- Kept recent-run data memory-only and removed user IDs, worker IPs, and internal
  runtime identifiers before passing data to the dashboard.

## 0.27.0 — 2026-09-24

- Published Actor Analytics for Apify (by MintAPI) in the Chrome Web Store.
- Added portfolio overview, daily financial stacks, run and user activity,
  Actor performance, quality, and acquisition dashboards.
- Added month selection, Actor filtering, consolidated chart tooltips,
  fullscreen analysis, and synchronized light/dark themes.
- Added local-only privacy information, an Apify-only request boundary, and
  dependency-free Store marketing assets.

[Chrome Web Store listing](https://chromewebstore.google.com/detail/actor-analytics-for-apify/alhjjaafelbmfphijdidjodejcjiccef)
