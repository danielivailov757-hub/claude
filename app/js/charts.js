/* charts.js — Chart.js wrappers, pure-black theme. Win/loss are never colour-only: values carry +/− signs and bars sit above/below a zero baseline. */
(function () {
  'use strict';
  const App = window.App;
  const fmt = App.fmt;

  const C = {
    win: '#22C55E',
    loss: '#EF4444',
    be: '#6B7280',
    accent: '#3B82F6',
    warn: '#F59E0B',
    grid: '#1A1A1A',
    axis: '#262626',
    text: '#8A8A8A',
    ink: '#FFFFFF',
    tile: '#111111',
  };
  App.colors = C;
  const alpha = (hex, a) => {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  };
  App.alpha = alpha;

  let live = [];
  let defaultsSet = false;

  function setDefaults() {
    if (defaultsSet || !window.Chart) return;
    defaultsSet = true;
    const d = Chart.defaults;
    d.color = C.text;
    d.borderColor = C.grid;
    d.font.family = '"Inter", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    d.font.size = 11;
    d.animation = false;
    d.responsive = true;
    d.maintainAspectRatio = false;
    d.plugins.legend.display = false;
    const tt = d.plugins.tooltip;
    tt.backgroundColor = C.tile;
    tt.borderColor = '#262626';
    tt.borderWidth = 1;
    tt.padding = 10;
    tt.titleColor = C.ink;
    tt.bodyColor = C.ink;
    tt.titleFont = { weight: '600', size: 12 };
    tt.bodyFont = { size: 12 };
    tt.boxPadding = 4;
    tt.cornerRadius = 10;
    tt.caretSize = 0;
    tt.usePointStyle = true;
    d.elements.line.borderWidth = 2;
    d.elements.point.radius = 0;
    d.elements.point.hoverRadius = 4;
    d.elements.bar.borderRadius = 4;
  }

  App.charts = {
    available() {
      return typeof window.Chart !== 'undefined';
    },
    destroyAll() {
      live.forEach((c) => c.destroy());
      live = [];
    },
    make(canvas, config) {
      if (!canvas) return null;
      if (!this.available()) {
        canvas.parentElement.innerHTML =
          '<div class="chart-missing">Charts load from the internet the first time.<br>Connect once, then they work offline.</div>';
        return null;
      }
      setDefaults();
      const c = new Chart(canvas, config);
      live.push(c);
      // Canvas text is drawn once; redraw when the web font arrives so labels use Inter.
      if (document.fonts && document.fonts.status !== 'loaded') {
        document.fonts.ready.then(() => live.includes(c) && c.update('none'));
      }
      return c;
    },
  };

  const moneyAxis = (extra) =>
    Object.assign(
      {
        grid: { color: C.grid },
        border: { color: C.axis },
        ticks: { callback: (v) => fmt.usdCompact(v), maxTicksLimit: 6 },
      },
      extra || {}
    );
  const plainAxis = (extra) =>
    Object.assign({ grid: { display: false }, border: { color: C.axis }, ticks: { maxRotation: 0, autoSkipPadding: 8 } }, extra || {});

  const signColor = (v) => (v > 0 ? C.win : v < 0 ? C.loss : C.be);

  App.chartDefs = {
    /** Green when the projection ends in profit, red when it ends in a loss. */
    fanColor(fan) {
      const last = fan[fan.length - 1];
      return last && last.p50 < 0 ? C.loss : C.win;
    },

    /** Cumulative net P&L by trade number. */
    equity(canvas, trades) {
      let eq = 0;
      const data = trades.map((t, i) => {
        eq += t.netUsd;
        return { x: i + 1, y: eq };
      });
      data.unshift({ x: 0, y: 0 });
      const lineColor = eq >= 0 ? C.win : C.loss;
      return App.charts.make(canvas, {
        type: 'line',
        data: {
          datasets: [
            {
              label: 'Equity',
              data,
              parsing: false,
              borderColor: lineColor,
              fill: { target: 'origin', above: alpha(C.win, 0.1), below: alpha(C.loss, 0.12) },
              tension: 0,
            },
          ],
        },
        options: {
          interaction: { mode: 'index', intersect: false },
          scales: {
            x: plainAxis({ type: 'linear', min: 0, max: data.length - 1, title: { display: true, text: 'Trade #' }, ticks: { maxTicksLimit: 6, precision: 0 } }),
            y: moneyAxis(),
          },
          plugins: {
            tooltip: {
              callbacks: {
                title: (items) => {
                  const i = items[0].raw.x;
                  return i ? `Trade #${i} · ${fmt.dateTime(trades[i - 1].datetime)}` : 'Start';
                },
                label: (item) => {
                  const i = item.raw.x;
                  const t = trades[i - 1];
                  return ['Equity ' + fmt.usd(item.raw.y, { sign: true })].concat(t ? ['This trade ' + fmt.usd(t.netUsd, { sign: true })] : []);
                },
              },
            },
          },
        },
      });
    },

    /** R-multiple histogram. */
    rHist(canvas, bins) {
      const total = bins.reduce((a, b) => a + b.count, 0) || 1;
      const color = (b) => (b.center <= -0.5 ? C.loss : b.center >= 0.5 ? C.win : C.be);
      return App.charts.make(canvas, {
        type: 'bar',
        data: {
          labels: bins.map((b) => b.label),
          datasets: [{ label: 'Trades', data: bins.map((b) => b.count), backgroundColor: bins.map(color), categoryPercentage: 0.9, barPercentage: 0.95 }],
        },
        options: {
          scales: {
            x: plainAxis({ title: { display: true, text: 'R multiple' }, ticks: { maxRotation: 0, autoSkipPadding: 6 } }),
            y: { grid: { color: C.grid }, border: { color: C.axis }, ticks: { precision: 0, maxTicksLimit: 5 } },
          },
          plugins: {
            tooltip: {
              callbacks: {
                title: (items) => {
                  const b = bins[items[0].dataIndex];
                  return `${fmt.signed(b.from, 2)}R to ${fmt.signed(b.to, 2)}R`;
                },
                label: (item) => `${item.raw} trades (${fmt.pct(item.raw / total)})`,
              },
            },
          },
        },
      });
    },

    /** Net P&L per group (day of week, hour, setup, coin…). opts.cur: account currency (default USD). */
    pnlBars(canvas, groups, opts) {
      opts = opts || {};
      const horizontal = !!opts.horizontal;
      const money = (v, o) => fmt.money(v, opts.cur || 'USD', o);
      const valueAxis = moneyAxis(opts.cur && opts.cur !== 'USD' ? { ticks: { callback: (v) => fmt.moneyCompact(v, opts.cur), maxTicksLimit: 6 } } : null);
      const catAxis = plainAxis(horizontal ? { ticks: { autoSkip: false } } : {});
      return App.charts.make(canvas, {
        type: 'bar',
        data: {
          labels: groups.map((g) => g.label),
          datasets: [
            {
              label: 'Net P&L',
              data: groups.map((g) => g.net),
              backgroundColor: groups.map((g) => signColor(g.net)),
              categoryPercentage: 0.8,
              barPercentage: 0.9,
              maxBarThickness: 34,
            },
          ],
        },
        options: {
          indexAxis: horizontal ? 'y' : 'x',
          scales: horizontal ? { x: valueAxis, y: catAxis } : { x: catAxis, y: valueAxis },
          plugins: {
            tooltip: {
              callbacks: {
                label: (item) => {
                  const g = groups[item.dataIndex];
                  return [
                    'Net ' + money(g.net, { sign: true }),
                    `${g.count} trades · ${money(g.net / g.count, { sign: true })}/trade`,
                    `Win ${fmt.pct(g.winPct)} · BE ${fmt.pct(g.bes / g.count)} · Loss ${fmt.pct(g.losses / g.count)}`,
                  ];
                },
              },
            },
          },
        },
      });
    },

    /**
     * Crypto balance over time (TradeCrypto.balanceCurve) with markers for deposits (▲),
     * withdrawals (▼), transfers (◆) and balance adjustments (●). cur: account currency.
     */
    balanceCurve(canvas, curve, cur) {
      const pts = curve.points;
      const line = pts.map((p) => ({ x: p.ts, y: p.bal, p }));
      const MARK = {
        deposit: { label: 'Deposit', style: 'triangle', rotation: 0, color: C.win },
        withdrawal: { label: 'Withdrawal', style: 'triangle', rotation: 180, color: C.warn },
        transfer: { label: 'Transfer', style: 'rectRot', rotation: 0, color: C.accent },
        adjustment: { label: 'Adjustment', style: 'circle', rotation: 0, color: C.be },
      };
      const markers = Object.keys(MARK).map((k) => ({
        type: 'scatter',
        label: MARK[k].label,
        data: line.filter((d) => d.p.kind === k),
        parsing: false,
        pointStyle: MARK[k].style,
        rotation: MARK[k].rotation,
        pointRadius: 6,
        pointHoverRadius: 8,
        backgroundColor: MARK[k].color,
        borderColor: '#000000',
        borderWidth: 1.5,
      }));
      const last = pts[pts.length - 1];
      const up = last.bal >= pts[0].bal;
      const day = 864e5;
      const span = Math.max(day, last.ts - pts[0].ts);
      const dateLabel = (ts) => {
        const d = new Date(ts);
        const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()];
        return span > 300 * day ? mon + ' ’' + String(d.getFullYear()).slice(2) : mon + ' ' + d.getDate();
      };
      const kindLabel = { start: 'Start', trade: 'Trade', cost: 'Open position fees', deposit: 'Deposit', withdrawal: 'Withdrawal', transfer: 'Transfer', adjustment: 'Adjustment' };
      return App.charts.make(canvas, {
        type: 'line',
        data: {
          datasets: [
            {
              label: 'Balance',
              data: line,
              parsing: false,
              borderColor: up ? C.win : C.loss,
              backgroundColor: alpha(up ? C.win : C.loss, 0.08),
              fill: 'start',
              stepped: false,
              tension: 0,
              order: 2,
            },
          ].concat(markers.map((m) => Object.assign(m, { order: 1 }))),
        },
        options: {
          interaction: { mode: 'nearest', intersect: false, axis: 'x' },
          scales: {
            x: plainAxis({ type: 'linear', min: pts[0].ts, max: pts[0].ts + span, ticks: { maxTicksLimit: 5, callback: (v) => dateLabel(v) } }),
            y: moneyAxis({ ticks: { callback: (v) => fmt.moneyCompact(v, cur), maxTicksLimit: 6 } }),
          },
          plugins: {
            legend: { display: false },
            tooltip: {
              filter: (item, i, all) => all.findIndex((o) => o.raw.p === item.raw.p) === i,
              callbacks: {
                title: (items) => {
                  const d = new Date(items[0].raw.x);
                  return fmt.dateTime(App.isoDate(d)) + ' · ' + (kindLabel[items[0].raw.p.kind] || '');
                },
                label: (item) => {
                  const p = item.raw.p;
                  const out = ['Balance ' + fmt.money(p.bal, cur)];
                  if (p.kind !== 'start') out.push((p.kind === 'trade' ? 'P&L ' : 'Amount ') + fmt.money(p.amount, cur, { sign: true }));
                  return out;
                },
              },
            },
          },
        },
      });
    },

    /** 50 Monte Carlo balance paths with each path's max-loss line. */
    paths(canvas, mc) {
      const p = mc.params;
      const colorOf = { pass: C.win, blow: C.loss, timeout: C.be };
      const datasets = [];
      let maxX = 1;
      mc.paths.forEach((path, i) => {
        maxX = Math.max(maxX, path.path.length - 1);
        datasets.push({
          label: `Path ${i + 1} (${path.result === 'pass' ? 'passed' : path.result === 'blow' ? 'blown' : 'undecided'})`,
          data: path.path.map((y, x) => ({ x, y })),
          parsing: false,
          borderColor: alpha(colorOf[path.result], 0.6),
          borderWidth: 1.4,
          pointRadius: 0,
          order: 2,
        });
      });
      if (p.ddType !== 'static') {
        mc.paths.forEach((path) => {
          datasets.push({
            label: 'Max-loss line',
            data: path.floors.map((y, x) => ({ x, y })),
            parsing: false,
            borderColor: alpha(C.loss, 0.22),
            borderWidth: 1,
            borderDash: [3, 3],
            pointRadius: 0,
            order: 3,
          });
        });
      }
      const line = (label, y, color, dash) => ({
        label,
        data: [
          { x: 0, y },
          { x: maxX, y },
        ],
        parsing: false,
        borderColor: color,
        borderWidth: 2,
        borderDash: dash,
        pointRadius: 0,
        order: 1,
      });
      datasets.push(line('Profit target', p.startBalance + p.profitTarget, C.win, [6, 4]));
      datasets.push(line(p.ddType === 'static' ? 'Max-loss line' : 'Starting max-loss line', p.startBalance - p.maxDrawdown, C.loss, [6, 4]));
      return App.charts.make(canvas, {
        type: 'line',
        data: { datasets },
        options: {
          interaction: { mode: 'nearest', intersect: false },
          scales: {
            x: plainAxis({ type: 'linear', min: 0, max: maxX, title: { display: true, text: 'Trade #' }, ticks: { precision: 0, maxTicksLimit: 6 } }),
            y: moneyAxis(),
          },
          plugins: {
            tooltip: {
              callbacks: {
                title: (items) => items[0].dataset.label,
                label: (item) => `Trade ${item.raw.x}: ${fmt.usd(item.raw.y)}`,
              },
            },
          },
        },
      });
    },

    /** Distribution of a count (e.g. worst losing streak, accounts blown). */
    countHist(canvas, hist, opts) {
      opts = opts || {};
      return App.charts.make(canvas, {
        type: 'bar',
        data: {
          labels: hist.map((h) => h.value),
          datasets: [
            {
              label: opts.label || 'Runs',
              data: hist.map((h) => h.pct * 100),
              backgroundColor: hist.map((h) => (opts.colorFn ? opts.colorFn(h.value) : C.be)),
              categoryPercentage: 0.9,
              barPercentage: 0.95,
              maxBarThickness: 40,
            },
          ],
        },
        options: {
          scales: {
            x: plainAxis({ title: { display: true, text: opts.xTitle || '' } }),
            y: { grid: { color: C.grid }, border: { color: C.axis }, ticks: { callback: (v) => v + '%', maxTicksLimit: 5 } },
          },
          plugins: {
            tooltip: {
              callbacks: {
                title: (items) => (opts.titleFn ? opts.titleFn(hist[items[0].dataIndex].value) : String(items[0].label)),
                label: (item) => `${fmt.num(item.raw, 1)}% of runs (${fmt.int(hist[item.dataIndex].count)})`,
              },
            },
          },
        },
      });
    },

    /** P(pass) and P(blow) by contract count, with the P(blow) target line. */
    sizeCurve(canvas, rows, target) {
      const xs = rows.map((r) => r.contracts);
      return App.charts.make(canvas, {
        type: 'line',
        data: {
          datasets: [
            { label: 'P(pass)', data: rows.map((r) => ({ x: r.contracts, y: r.pPass * 100 })), parsing: false, borderColor: C.win, pointRadius: 3, pointBackgroundColor: C.win },
            { label: 'P(blow)', data: rows.map((r) => ({ x: r.contracts, y: r.pBlow * 100 })), parsing: false, borderColor: C.loss, pointRadius: 3, pointBackgroundColor: C.loss },
            {
              label: 'P(blow) limit',
              data: [
                { x: xs[0], y: target * 100 },
                { x: xs[xs.length - 1], y: target * 100 },
              ],
              parsing: false,
              borderColor: alpha(C.ink, 0.55),
              borderDash: [6, 4],
              borderWidth: 1.5,
              pointRadius: 0,
            },
          ],
        },
        options: {
          interaction: { mode: 'index', intersect: false },
          scales: {
            x: plainAxis({ type: 'linear', title: { display: true, text: 'Contracts' }, ticks: { precision: 0, stepSize: 1, maxTicksLimit: 10 } }),
            y: { min: 0, max: 100, grid: { color: C.grid }, border: { color: C.axis }, ticks: { callback: (v) => v + '%', maxTicksLimit: 6 } },
          },
          plugins: {
            tooltip: {
              filter: (item) => item.datasetIndex < 2,
              callbacks: {
                title: (items) => `${items[0].raw.x} contracts`,
                label: (item) => `${item.dataset.label}: ${fmt.num(item.raw.y, 1)}%`,
              },
            },
          },
        },
      });
    },

    /** Projection fan: 5th–95th percentile band, median and expected line. */
    fan(canvas, fan) {
      const pt = (k) => [{ x: 0, y: 0 }].concat(fan.map((f) => ({ x: f.trade, y: f[k] })));
      const tone = App.chartDefs.fanColor(fan);
      return App.charts.make(canvas, {
        type: 'line',
        data: {
          datasets: [
            { label: '5th percentile', data: pt('p5'), parsing: false, borderColor: alpha(tone, 0.45), borderWidth: 1 },
            { label: '95th percentile', data: pt('p95'), parsing: false, borderColor: alpha(tone, 0.45), borderWidth: 1, fill: { target: 0, above: alpha(tone, 0.12), below: alpha(tone, 0.12) } },
            { label: 'Median', data: pt('p50'), parsing: false, borderColor: tone },
            { label: 'Expected', data: pt('expected'), parsing: false, borderColor: alpha(C.ink, 0.7), borderDash: [5, 4], borderWidth: 1.2 },
          ],
        },
        options: {
          interaction: { mode: 'index', intersect: false },
          scales: {
            x: plainAxis({ type: 'linear', min: 0, title: { display: true, text: 'Trade #' }, ticks: { precision: 0, maxTicksLimit: 6 } }),
            y: moneyAxis(),
          },
          plugins: {
            tooltip: {
              itemSort: (a, b) => b.raw.y - a.raw.y,
              callbacks: {
                title: (items) => `After ${items[0].raw.x} trades`,
                label: (item) => `${item.dataset.label}: ${fmt.usd(item.raw.y, { sign: true })}`,
              },
            },
          },
        },
      });
    },
  };
})();
