function tokenWeight(value) {
  const text = String(value || "");
  const cjk = (text.match(/[\u3000-\u303f\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/g) || []).length;
  return cjk * 1.5 + (text.length - cjk) / 4;
}

export function estimateTextTokens(value) {
  return Math.ceil(tokenWeight(value));
}

export const BIN_MS = 500;
export const BIN_COUNT = 40;

// One tracker per model request. Streaming usage events are snapshots, not deltas.
export function trackCall(input, emit) {
  let output = 0;
  let usage;
  const start = Date.now();
  let tick = 0;
  const activity = [0];
  function publish(final) {
    // A streaming zero can be a placeholder. Always respect a reported final count.
    const reported = usage?.completion;
    const estimatedOutput = reported == null || (!final && reported === 0 && output > 0);
    const sample = {
      ...usage,
      // Only retain the tail of the stream. Provider totals can include hidden
      // tokens, so never charge a final correction to the last time bin.
      activity: activity.slice(),
      tick,
      prompt: usage?.prompt ?? input,
      completion: estimatedOutput ? Math.ceil(output) : reported,
      estimatedInput: usage?.prompt == null,
      estimatedOutput
    };
    emit({ type: "call_usage", sample, final });
    return sample;
  }
  publish(false);
  return {
    observe(event) {
      const now = Date.now();
      const next = Math.max(tick, Math.floor((now - start) / BIN_MS));
      if (next > tick) {
        // Publish closed bins so the leading edge doesn't keep dropping to zero.
        activity.push(...Array(Math.min(next - tick - 1, BIN_COUNT)).fill(0));
        activity.splice(0, Math.max(0, activity.length - BIN_COUNT));
        tick = next - 1;
        publish(false);
        tick = next;
        if (activity.length === BIN_COUNT) activity.shift();
        activity.push(0);
      }
      const before = Math.ceil(output);
      if (event.type === "usage") usage = event.usage;
      if (event.type === "text" || event.type === "thinking") output += tokenWeight(event.text);
      if (event.type === "tool_calls") output += tokenWeight(JSON.stringify(event.calls));
      activity[activity.length - 1] += Math.ceil(output) - before;
    },
    finish() { return { usage, sample: publish(true) }; }
  };
}
