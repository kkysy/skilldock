import { BIN_COUNT, BIN_MS } from "../shared/usage.js";

const WINDOW = 20;

// A tool round and a final answer each represent one chat request.
// Old conversations only have provider usage on the final answer.
export function recentCalls(messages = []) {
  return messages.filter(m => m.role === "assistant")
    .map(m => m.callUsage ?? m.usage).filter(Boolean).slice(-WINDOW);
}

// Align request starts with the corresponding output bins. A long request
// can outlive the visible window, in which case its input peak has passed.
export function timeline(samples) {
  const input = [], output = [];
  for (const sample of samples) {
    if (!sample.activity) continue;
    const bins = sample.activity;
    for (let i = 0; i < bins.length; i++) {
      input.push(i === 0 && sample.tick < BIN_COUNT ? sample.prompt : 0);
      output.push(bins[i]);
    }
  }
  return { input, output };
}

// Use a fixed, compressive scale for bursts so one large tool call doesn't
// flatten everything else. Old conversations only have request totals.
export function trace(values, width, base, scale, legacy = false) {
  const series = values.slice(-BIN_COUNT - 1);
  if (!series.length) return null;
  const step = (width - 12) / (legacy ? Math.max(1, series.length - 1) : BIN_COUNT);
  const end = width - 6 - (legacy ? 0 : step);
  const high = Math.max(...series, 1);
  const low = Math.min(...series);
  const y = v => legacy
    ? base - 3 - 12 * (v - low) / Math.max(high - low, 1)
    : base - 15 * Math.sqrt(v / (v + scale));
  const start = end - step * (series.length - 1);
  let prev = legacy ? y(series[0]) : base;
  let d = legacy ? `M${start} ${prev}` : `M0 ${base}H${start - step}`;
  for (let i = legacy ? 1 : 0; i < series.length; i++) {
    const x = start + step * i;
    const next = y(series[i]);
    d += ` C${x - step * .48} ${prev} ${x - step * .52} ${next} ${x} ${next}`;
    prev = next;
  }
  return { d, end, y: prev, step };
}

export function createUsageChart(button, detail, language, format) {
  const scope = button.querySelector(".usage-scope");
  let width = scope.clientWidth || 120;
  if (typeof ResizeObserver === "function") {
    new ResizeObserver(([entry]) => {
      width = Math.max(10, entry.contentRect.width);
      draw();
    }).observe(scope);
  }
  let history = [];
  let pending;
  const lines = [".usage-input-line", ".usage-output-line"].map(selector => ({
    path: scope.querySelector(selector + " path"),
    dot: scope.querySelector(selector + " circle")
  }));
  function paint({path, dot}, data, advance) {
    if (!data) {
      path.removeAttribute("d");
      dot.removeAttribute("cx");
      return;
    }
    if (path.getAttribute("d") === data.d) return;
    const oldY = dot.getAttribute("cy");
    path.setAttribute("d", data.d);
    dot.setAttribute("cx", data.end);
    dot.setAttribute("cy", data.y);
    if (advance > 0 && path.animate && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const shift = data.step;
      const options = { duration: BIN_MS, easing: "linear" };
      path.animate([{transform: `translateX(${shift}px)`}, {transform: "none"}], options);
      if (oldY != null) {
        dot.animate([{transform: `translateY(${Number(oldY) - data.y}px)`}, {transform: "none"}], options);
      }
    }
  }
  function draw(advance = 0) {
    const en = language() === "en";
    const samples = pending ? [...history, pending].slice(-WINDOW) : history;
    const latest = samples.at(-1);
    const value = (key, flag) => Number.isFinite(latest?.[key])
      ? (latest[flag] ? "≈" : "") + format(latest[key]) : "—";
    const input = value("prompt", "estimatedInput");
    const waiting = pending && !pending.completion;
    const output = waiting ? "…" : value("completion", "estimatedOutput");
    const read = value("cached");
    const write = value("cacheWrite");
    const label = en ? `Input ${input} · Output ${output}` : `输入 ${input} · 输出 ${output}`;
    const { input: prompts, output: bursts } = timeline(samples);
    const legacy = !bursts.length;
    const hint = legacy
      ? (en ? "Totals by request" : "历史记录按请求显示总量")
      : (en ? "Request input · estimated output per 0.5 s of streaming" : "蓝线为请求输入 · 橙线为流式期间每 0.5 秒估算输出增量");
    button.title = label + "\n" + hint + (en ? " · independent scales · ≈ estimated" : " · 独立刻度 · ≈ 估算");
    button.setAttribute("aria-label", (en ? "Context usage. " : "上下文占用。") + label);
    button.classList.toggle("is-live", !!pending);
    button.querySelector(".usage-in").textContent = input;
    button.querySelector(".usage-out").textContent = output;
    const w = Math.max(12, width);
    paint(lines[0], trace(legacy ? samples.map(s => s.prompt ?? 0) : prompts, w, 20, 5000, legacy), advance);
    paint(lines[1], trace(legacy ? samples.map(s => s.completion ?? 0) : bursts, w, 39, 20, legacy), advance);
    detail.querySelector("#usageInput").textContent = input;
    detail.querySelector("#usageOutput").textContent = output;
    detail.querySelector("#usageCached").textContent = read;
    const note = detail.querySelector("#usageWrite");
    note.hidden = !latest?.cacheWrite;
    note.textContent = note.hidden ? "" : (en ? "Cache write " : "缓存写入 ") + write;
  }
  return {
    get latest() { return pending ?? history.at(-1); },
    reset(conv) { history = recentCalls(conv?.messages); pending = null; draw(); },
    update(sample, final) {
      const advance = pending ? sample.tick - pending.tick : Number(!!history.at(-1)?.activity);
      if (final) history = [...history, sample].slice(-WINDOW);
      pending = final ? null : sample;
      draw(advance);
    },
    cancel() { pending = null; draw(); }
  };
}
