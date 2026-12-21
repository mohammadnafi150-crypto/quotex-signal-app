const express = require("express");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.static(__dirname));

const PAIRS = ["EUR/USD", "GBP/USD", "USD/JPY"];
const BASE_PRICES = {
  "EUR/USD": 1.092,
  "GBP/USD": 1.264,
  "USD/JPY": 141.2
};

function generateCandles(pair, count = 40) {
  const candles = [];
  let price = BASE_PRICES[pair] || 1.0;
  const stepScale = pair.includes("JPY") ? 0.08 : 0.0008;

  for (let i = 0; i < count; i++) {
    const open = price;
    const move = (Math.random() - 0.5) * 2 * stepScale;
    const close = Math.max(0.0001, open + move);
    const high = Math.max(open, close) + Math.random() * stepScale * 0.9;
    const low = Math.min(open, close) - Math.random() * stepScale * 0.9;
    candles.push({ open, high, low, close });
    price = close;
  }
  return candles;
}

function calcRSI(candles, period = 9) {
  if (candles.length <= period) return 50;
  let gains = 0;
  let losses = 0;
  for (let i = candles.length - period; i < candles.length; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    if (diff >= 0) gains += diff;
    else losses += Math.abs(diff);
  }
  if (losses === 0) return 80;
  const rs = (gains / period) / (losses / period);
  return Number((100 - 100 / (1 + rs)).toFixed(1));
}

function calcBollinger(candles, period = 20, mult = 2) {
  const slice = candles.slice(-period);
  const mean = slice.reduce((sum, c) => sum + c.close, 0) / slice.length;
  const variance =
    slice.reduce((sum, c) => sum + Math.pow(c.close - mean, 2), 0) / slice.length;
  const std = Math.sqrt(variance);
  return {
    middle: mean,
    upper: mean + mult * std,
    lower: mean - mult * std
  };
}

function calcStochastic(candles, period = 5) {
  const slice = candles.slice(-period);
  const highest = Math.max(...slice.map((c) => c.high));
  const lowest = Math.min(...slice.map((c) => c.low));
  const lastClose = slice[slice.length - 1].close;
  if (highest === lowest) return 50;
  return Number((((lastClose - lowest) / (highest - lowest)) * 100).toFixed(1));
}

function calcATR(candles, period = 14) {
  if (candles.length <= period) return 0;
  const trs = [];
  for (let i = candles.length - period; i < candles.length; i++) {
    const curr = candles[i];
    const prev = candles[i - 1];
    const tr = Math.max(
      curr.high - curr.low,
      Math.abs(curr.high - prev.close),
      Math.abs(curr.low - prev.close)
    );
    trs.push(tr);
  }
  return trs.reduce((a, b) => a + b, 0) / trs.length;
}

function analyzePair(pair) {
  const candles = generateCandles(pair, 40);
  const last = candles[candles.length - 1];
  const rsi = calcRSI(candles, 9);
  const bb = calcBollinger(candles, 20, 2);
  const stoch = calcStochastic(candles, 5);
  const atr = calcATR(candles, 14);

  const body = Math.max(Math.abs(last.close - last.open), 1e-6);
  const lowerWick = Math.min(last.open, last.close) - last.low;
  const upperWick = last.high - Math.max(last.open, last.close);
  const currentRange = last.high - last.low;

  const spikeBlocked = atr > 0 && currentRange > atr * 2.4;

  let callScore = 0;
  let putScore = 0;
  const reasons = [];

  if (rsi <= 32) {
    callScore += 1;
    reasons.push(`RSI(9) ${rsi} Oversold`);
  } else if (rsi >= 68) {
    putScore += 1;
    reasons.push(`RSI(9) ${rsi} Overbought`);
  }

  if (last.low <= bb.lower * 1.0005) {
    callScore += 1;
    reasons.push("BB Lower Touch");
  } else if (last.high >= bb.upper * 0.9995) {
    putScore += 1;
    reasons.push("BB Upper Touch");
  }

  if (stoch <= 25) {
    callScore += 1;
    reasons.push(`Stoch ${stoch} Low`);
  } else if (stoch >= 75) {
    putScore += 1;
    reasons.push(`Stoch ${stoch} High`);
  }

  if (lowerWick >= body * 1.1) {
    callScore += 1;
    reasons.push("Lower Rejection Wick");
  }
  if (upperWick >= body * 1.1) {
    putScore += 1;
    reasons.push("Upper Rejection Wick");
  }

  let direction = "WAIT";
  let score = 0;

  if (!spikeBlocked) {
    if (callScore >= putScore && callScore >= 2) {
      direction = "CALL (UP)";
      score = Math.min(4, callScore);
    } else if (putScore > callScore && putScore >= 2) {
      direction = "PUT (DOWN)";
      score = Math.min(4, putScore);
    } else {
      score = Math.max(callScore, putScore);
    }
  }

  const strength =
    spikeBlocked
      ? "SPIKE GUARD"
      : score >= 4
      ? "VERY STRONG"
      : score === 3
      ? "STRONG"
      : score === 2
      ? "MODERATE"
      : "LOW";

  return {
    pair,
    price: Number(last.close.toFixed(pair.includes("JPY") ? 2 : 5)),
    direction,
    score,
    strength,
    rsi,
    stoch,
    spikeBlocked,
    reasons,
    expiry: "1m",
    updatedAt: new Date().toLocaleTimeString("en-GB")
  };
}

app.get("/api/scan", (req, res) => {
  const results = PAIRS.map(analyzePair);
  const sorted = [...results].sort((a, b) => b.score - a.score);
  res.json({
    topSignal: sorted[0],
    pairs: results,
    serverTime: new Date().toISOString()
  });
});
res.sendFile(path.join(__dirname, 'index.html'));
app.listen(PORT, () => {
  console.log(`Signal app running on http://localhost:${PORT}`);
});
