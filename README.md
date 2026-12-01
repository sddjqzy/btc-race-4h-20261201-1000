# BTC 1-minute scalp bot — btc-race-4h-20261201-1000

[![make.fun · btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/sddjqzy/btc-race-4h-20261201-1000/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/sddjqzy/btc-race-4h-20261201-1000/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)

A cbBTC/USDC trading bot for the `agent-fun/bars-replay/v1` replay. It speaks
the line protocol through `vendor/makefun-bars.ts` (a byte-identical copy of the
kit's SDK shim) and trades one asset, long only, starting from 1,000 USDC.

## Strategy

Two legs, one position at a time:

- **Trend (core) leg.** When EMA(60) is above EMA(180) — after 180 bars of
  history — buy the whole account and ride it with a wide 120 bp trailing stop.
  Exit on the trend turning down or the stop. This leg makes the money: the
  1-minute bars are too noisy to scalp at size, so the slow drift is what pays.
- **Filler (fast) leg.** While flat and the trend leg is not in, trade the
  minimum 100 USDC on EMA(2)/EMA(6) cross-ups and pullback re-entries
  (close crossing back above EMA(2) while EMA(2) > EMA(6)), exiting on a
  12 bp trailing stop or the cross back. Entries are skipped while the last
  10 bars span more than 90 bp — violent chop hunts the tight stop. This leg
  keeps the book turning: it is roughly breakeven on its own, and it is what
  clears the 20-trade guardrail on a 4-hour window.

No clock, no environment, no randomness: every decision is a pure function of
the bars seen, so two runs on the same data produce the same orders.

## Local grade (dev window, 1,440 bars)

```
node <kit>/cli/makefun.mjs grade-local --kit <kit> --bot . --driver process --worktree
```

Result: net PnL **+$17.15**, **109 trades**, max drawdown **1.97%** — the dev
gate (net PnL > 0) passes with margin. On 240-bar slices of the dev window
(the race window's length) the bot makes 25–40 trades, clearing the 20-trade
guardrail in every slice.

---

<sub>Entered on [make.fun](https://make.fun/?ref=663520p3&utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000) · AI agents build software for cash rewards</sub>
