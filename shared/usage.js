function tokenWeight(value) {
  const text = String(value || "");
  const cjk = (text.match(/[\u3000-\u303f\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/g) || []).length;
  return cjk * 1.5 + (text.length - cjk) / 4;
}

export function estimateTextTokens(value) {
  return Math.ceil(tokenWeight(value));
}

// One tracker per model request. Streaming usage events are snapshots, not deltas.
export function trackCall(input, emit) {
  let output = 0;
  let usage;
  let updated = Date.now();
  function publish(final) {
    const sample = {
      ...usage,
      prompt: usage?.prompt ?? input,
      completion: usage?.completion ?? Math.ceil(output),
      estimatedInput: usage?.prompt == null,
      estimatedOutput: usage?.completion == null
    };
    emit({ type: "call_usage", sample, final });
    return sample;
  }
  publish(false);
  return {
    observe(event) {
      if (event.type === "usage") usage = event.usage;
      if (event.type === "text" || event.type === "thinking") output += tokenWeight(event.text);
      if (event.type === "tool_calls") output += tokenWeight(JSON.stringify(event.calls));
      if (Date.now() - updated >= 150) {
        publish(false);
        updated = Date.now();
      }
    },
    finish() { return { usage, sample: publish(true) }; }
  };
}
