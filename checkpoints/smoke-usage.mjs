import assert from "node:assert/strict";
import { trackCall, estimateTextTokens } from "../shared/usage.js";
import { recentCalls, createUsageChart } from "../sidepanel/usage-chart.js";
import { streamChat } from "../shared/providers.js";

const events = [];
const emit = e => events.push(e);
const first = trackCall(100, emit);
first.observe({ type: "usage", usage: { prompt: 98, completion: 4 } });
first.observe({ type: "usage", usage: { prompt: 98, completion: 12, cached: 30 } });
assert.equal(first.finish().sample.completion, 12);
const next = trackCall(150, emit);
for (const text of ["a", "b", "你好"]) next.observe({ type: "text", text });
const { sample, usage } = next.finish();
assert.equal(usage, undefined);
assert.equal(sample.prompt, 150);
assert.equal(sample.completion, estimateTextTokens("ab你好"));
assert.equal(sample.estimatedOutput, true);
assert.equal(events.filter(e => e.final).length, 2);
const messages = Array.from({length: 25}, (_, prompt) => ({ role: "assistant", usage: { prompt } }));
assert.equal(recentCalls(messages)[0].prompt, 5);
const els = {};
const button = { setAttribute(){}, classList:{toggle(){}}, querySelector(key){ return els[key] ??= {setAttribute(){}}; } };
const chart = createUsageChart(button, {}, () => "en", String);
chart.reset({ messages });
chart.update(sample, false);
assert.match(els[".usage-input-line"].innerHTML, /stroke-dasharray/);
chart.cancel();
assert.equal(els[".usage-in"].textContent, "↑ 24");
chart.reset();
assert.equal(els[".usage-input-line"].innerHTML, "");

async function readUsage(kind, chunks) {
  globalThis.fetch = async () => new Response(chunks.map(c => "data: " + JSON.stringify(c) + "\n\n").join("") + "data: [DONE]\n\n");
  let result;
  for await (const e of streamChat({provider:{kind,baseUrl:"https://example.test",apiKey:"test"},model:"test",
    messages:[{role:"user",content:"test"}],toolNames:[]})) if (e.type === "usage") result = e.usage;
  return result;
}
assert.deepEqual(await readUsage("anthropic", [
  {type:"message_start",message:{usage:{input_tokens:10,cache_read_input_tokens:80,cache_creation_input_tokens:20}}},
  {type:"message_delta",usage:{output_tokens:9}}, {type:"message_stop"}
]), {prompt:110,cached:80,cacheWrite:20,completion:9});
assert.equal((await readUsage("openai", [{usage:{prompt_tokens:98,prompt_cache_hit_tokens:50}}])).cached,50);
assert.equal((await readUsage("gemini", [{usageMetadata:{promptTokenCount:90},candidates:[{finishReason:"STOP"}]}])).completion,undefined);
console.log("Usage tracking, chart and provider checks passed");
