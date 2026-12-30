const WINDOW = 20;

// A tool round and a final answer each represent one chat request.
// Old conversations only have provider usage on the final answer.
export function recentCalls(messages = []) {
  return messages.filter(m => m.role === "assistant")
    .map(m => m.callUsage ?? m.usage).filter(Boolean).slice(-WINDOW);
}

// SVG uses CSS pixels without a stretched viewBox. The two ranges overlap
// slightly, leaving space for both traces even when their shapes match.
export function trace(samples, key, flag, width, top, height) {
  const values = samples.map(s => Number.isFinite(s[key]) ? Math.max(0, s[key]) : null);
  const valid = values.filter(v => v != null);
  if (!valid.length) return "";
  const high = Math.max(...valid);
  const low = Math.min(...valid);
  const span = Math.max(high - low, high * 0.1, 1);
  const mid = (high + low) / 2;
  let svg = "";
  let prev;
  values.forEach((value, i) => {
    if (value == null) { prev = null; return; }
    const x = values.length === 1 ? width / 2 : 5 + (width - 10) * i / (values.length - 1);
    const y = top + height * (0.5 - (value - mid) / span);
    const estimated = samples[i][flag];
    if (prev) {
      const dash = estimated || prev.estimated ? ' stroke-dasharray="3 3"' : "";
      svg += `<path d="M${prev.x} ${prev.y} L${x} ${y}"${dash}/>`;
    }
    if (values.length <= 6 || i === values.length - 1 || !prev) {
      svg += `<circle cx="${x}" cy="${y}" r="2.4" fill="${estimated ? "var(--top-bg)" : "currentColor"}"/>`;
    }
    prev = { x, y, estimated };
  });
  return svg;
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
  function draw() {
    const en = language() === "en";
    const samples = pending ? [...history, pending].slice(-WINDOW) : history;
    const latest = samples.at(-1);
    const value = (key, flag) => Number.isFinite(latest?.[key])
      ? (latest[flag] ? "≈" : "") + format(latest[key]) : "—";
    const input = value("prompt", "estimatedInput");
    const output = value("completion", "estimatedOutput");
    const read = value("cached");
    const write = value("cacheWrite");
    const label = en ? `Input ${input} · Output ${output}` : `输入 ${input} · 输出 ${output}`;
    const cache = [];
    if (read !== "—") cache.push((en ? "Cache read " : "缓存读取 ") + read);
    if (write !== "—") cache.push((en ? "Cache write " : "缓存写入 ") + write);
    const hint = en ? "Per request · independent scales · ≈ estimated" : "每点一次请求 · 独立刻度 · ≈ 估算";
    button.title = label + "\n" + hint;
    button.setAttribute("aria-label", (en ? "Context usage. " : "上下文占用。") + label);
    button.classList.toggle("is-live", !!pending);
    button.querySelector(".usage-in").textContent = "↑ " + input;
    button.querySelector(".usage-out").textContent = "↓ " + output;
    button.querySelector(".usage-grid").setAttribute("d",
      [1, 2, 3].map(i => `M${width * i / 4} 3V41`).join("") + `M0 22H${width}`);
    button.querySelector(".usage-input-line").innerHTML = trace(samples, "prompt", "estimatedInput", width, 5, 22);
    button.querySelector(".usage-output-line").innerHTML = trace(samples, "completion", "estimatedOutput", width, 17, 22);
    detail.hidden = !cache.length;
    detail.textContent = cache.join(" · ");
  }
  return {
    reset(conv) { history = recentCalls(conv?.messages); pending = null; draw(); },
    update(sample, final) {
      if (final) history = [...history, sample].slice(-WINDOW);
      pending = final ? null : sample;
      draw();
    },
    cancel() { pending = null; draw(); }
  };
}
