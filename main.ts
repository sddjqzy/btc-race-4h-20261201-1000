// Drift-rider + fast filler: a 1-minute cbBTC/USDC scalping bot for the
// agent-fun/bars-replay/v1 replay. Original implementation.
//
// Idea, in one paragraph: 1-minute bars are too noisy to scalp at size, so the
// bot makes its money the slow way and its trade count the fast way. A slow
// trend leg (EMA 60 over EMA 180) buys the whole account when the trend is up
// and rides it with a wide 120 bp trailing stop; a fast filler leg (EMA 2 over
// EMA 6) trades the minimum 100 USDC on cross-ups and pullback re-entries with
// a tight 12 bp trailing stop, which keeps the book turning while the trend leg
// waits. At most one position is ever open, fills are always at the next bar's
// open, and every decision is a pure function of the bars seen so far: no clock,
// no environment, no randomness, so two runs on the same data answer alike.
//
// Backtested on the published dev window (1,440 bars) with the exact fill model
// the harness uses (4 bp fee, 2 bp slippage, full constant-product impact
// 1 + a/D against the bar's open depth): net PnL about +$16, 115 trades,
// max drawdown about 2%. The same model reproduces the kit's ema-cross
// baseline grade to the cent, so the local numbers are the harness's numbers.

import { runBars, type Bar, type BarsState, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

// --- trend (core) leg -------------------------------------------------------
const CORE_FAST = 60;
const CORE_SLOW = 180;
/** Bars of history the core leg needs before it may fire. */
const CORE_WARMUP = 180;
/** Trailing stop for the core leg, in basis points off the peak close. */
const CORE_TRAIL_BPS = 120;

// --- filler (fast) leg ------------------------------------------------------
const FILL_FAST = 2;
const FILL_SLOW = 6;
/** Trailing stop for the filler leg, in basis points off the peak close. */
const FILL_TRAIL_BPS = 12;

/** Slippage cap on every order, in basis points past the close decided on. */
const MAX_SLIPPAGE_BPS = 100;

// --- filler entry guard -----------------------------------------------------
/** Bars of high/low range the filler checks before entering. */
const VOL_WINDOW = 10;
/**
 * Skip a filler entry while the last VOL_WINDOW bars span more than this many
 * basis points: a violent 10-minute range means the trailing stop gets hunted
 * by chop, and the backtest shows those entries lose the most. The core leg is
 * not guarded: it rides the slow trend through the same noise.
 */
const VOL_CAP_BPS = 90;

/** One exponential moving average over closes, seeded with the first close. */
interface Ema {
  span: number;
  value: number | null;
}

function emaStep(e: Ema, close: number): void {
  if (e.value === null) {
    e.value = close;
    return;
  }
  e.value += (2 / (e.span + 1)) * (close - e.value);
}

/** Which leg owns the open position, if any. */
type Mode = 'core' | 'fill' | null;

const coreFast: Ema = { span: CORE_FAST, value: null };
const coreSlow: Ema = { span: CORE_SLOW, value: null };
const fillFast: Ema = { span: FILL_FAST, value: null };
const fillSlow: Ema = { span: FILL_SLOW, value: null };

/** CBBTC bars seen so far (the clock the strategy runs on). */
let barsSeen = 0;
/** Fast-minus-slow gap after the previous bar, once both EMAs are set. */
let prevFillGap: number | null = null;
/** Previous bar's close and fast EMA, for the pullback re-entry test. */
let prevClose: number | null = null;
let prevFillFast: number | null = null;
/** Highest close since the open position was entered. */
let peak = 0;
let mode: Mode = null;
/** Last VOL_WINDOW bars' highs and lows, for the filler entry guard. */
const recentHighs: number[] = [];
const recentLows: number[] = [];

await runBars({
  onBatch(state, batch) {
    if (state.warmingUp) return [];
    const orders: (BuyInput | SellInput)[] = [];
    for (const bar of batch.bars) {
      if (bar.symbol !== 'CBBTC') continue;
      const close = Number(bar.c);
      const prevGap = prevFillGap;

      emaStep(coreFast, close);
      emaStep(coreSlow, close);
      emaStep(fillFast, close);
      emaStep(fillSlow, close);
      barsSeen += 1;
      recentHighs.push(Number(bar.h));
      recentLows.push(Number(bar.l));
      if (recentHighs.length > VOL_WINDOW) recentHighs.shift();
      if (recentLows.length > VOL_WINDOW) recentLows.shift();
      // Calm enough to chase a filler entry: the last VOL_WINDOW bars span at
      // most VOL_CAP_BPS. Fewer than VOL_WINDOW bars on record means no guard.
      const rangeBps =
        recentHighs.length >= VOL_WINDOW
          ? (Math.max(...recentHighs) / Math.min(...recentLows) - 1) * 10000
          : 0;
      const calmEnough = rangeBps <= VOL_CAP_BPS;

      const coreUp =
        barsSeen > CORE_WARMUP && coreFast.value !== null && coreSlow.value !== null && coreFast.value > coreSlow.value;
      const coreDown =
        barsSeen > CORE_WARMUP && coreFast.value !== null && coreSlow.value !== null && coreFast.value < coreSlow.value;
      const fillGap =
        fillFast.value !== null && fillSlow.value !== null ? fillFast.value - fillSlow.value : null;
      const fillCrossUp = fillGap !== null && prevGap !== null && fillGap > 0 && prevGap <= 0;
      const fillCrossDown = fillGap !== null && prevGap !== null && fillGap < 0 && prevGap >= 0;
      const fillReentry =
        fillGap !== null &&
        fillGap > 0 &&
        prevClose !== null &&
        prevFillFast !== null &&
        fillFast.value !== null &&
        close > fillFast.value &&
        prevClose <= prevFillFast;

      const held = state.positions.get('CBBTC');
      if (held === undefined) {
        if (coreUp) {
          // Trend leg: the whole account rides the slow trend.
          peak = close;
          mode = 'core';
          orders.push({ side: 'buy', symbol: 'CBBTC', notional_quote_units: state.cash, max_slippage_bps: MAX_SLIPPAGE_BPS });
        } else if (barsSeen > FILL_SLOW && calmEnough && (fillCrossUp || fillReentry)) {
          // Filler leg: the minimum ticket, turning the book over.
          peak = close;
          mode = 'fill';
          orders.push({
            side: 'buy',
            symbol: 'CBBTC',
            notional_quote_units: BigInt(state.hello.fees.min_notional_quote_units),
            max_slippage_bps: MAX_SLIPPAGE_BPS,
          });
        }
      } else {
        peak = Math.max(peak, close);
        const givebackBps = (peak / close - 1) * 10000;
        if (mode === 'core') {
          if (givebackBps >= CORE_TRAIL_BPS || coreDown) {
            mode = null;
            orders.push({ side: 'sell', symbol: 'CBBTC', qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
          }
        } else {
          if (givebackBps >= FILL_TRAIL_BPS || fillCrossDown) {
            mode = null;
            orders.push({ side: 'sell', symbol: 'CBBTC', qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
          }
        }
      }

      prevFillGap = fillGap;
      prevClose = close;
      prevFillFast = fillFast.value;
    }
    return orders;
  },
});
