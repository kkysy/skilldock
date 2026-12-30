import assert from "node:assert/strict";
import { trackCall, estimateTextTokens } from "../shared/usage.js";
import { timeline, recentCalls, createUsageChart } from "../sidepanel/usage-chart.js";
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
const button = {
  setAttribute(){}, classList:{toggle(){}},
  querySelector(key){
    return els[key] ??= {
      querySelector: button.querySelector,
      getAttribute(k){ return this[k]; },
      setAttribute(k,v){ this[k] = v; },
      removeAttribute(k){ delete this[k]; }
    };
  }
};
const chart = createUsageChart(button, button, () => "en", String);
chart.reset({ messages });
chart.update(sample, false);
assert.doesNotMatch(els[".usage-input-line path"].d, /NaN|Infinity|dasharray/);
chart.cancel();
assert.equal(els[".usage-in"].textContent, "24");
chart.reset();
assert.equal(els[".usage-input-line path"].d, undefined);

const realNow = Date.now;
let now = 0;
Date.now = () => now;
try {
  const live = trackCall(5000, e => chart.update(e.sample, e.final));
  live.observe({type:"usage", usage:{prompt:4900,completion:0}});
  assert.equal(els[".usage-out"].textContent, "…");
  live.observe({type:"text", text:"abcd"});
  now = 1050;
  live.observe({type:"thinking", text:"12345678"});
  assert.equal(els[".usage-out"].textContent, "≈1");
  now += 500;
  live.observe({type:"usage", usage:{prompt:4900,completion:70}});
  assert.equal(els["#usageOutput"].textContent, "≈3");
  const saved = live.finish().sample;
  assert.equal(els["#usageCached"].textContent, "—");
  assert.equal(els["#usageInput"].textContent, "4900");
  assert.equal(els["#usageOutput"].textContent, "70");
  assert.deepEqual(timeline([saved]), {input:[4900,0,0,0],output:[1,0,2,0]});
  const path = els[".usage-output-line path"].d;
  chart.reset({messages:[{role:"assistant",callUsage:saved}]});
  assert.equal(els[".usage-output-line path"].d, path);
  assert.equal(els[".usage-out"].textContent, "70");
  const zero = trackCall(100, emit);
  zero.observe({type:"usage", usage:{prompt:100,completion:0}});
  zero.observe({type:"text", text:"abcd"});
  const finalZero = zero.finish().sample;
  assert.equal(finalZero.completion, 0);
  assert.equal(finalZero.estimatedOutput, false);
  chart.update({prompt:19000, completion:1100, cached:18200},true);
  assert.equal(els["#usageCached"].textContent, "18200");
  assert.equal(chart.latest.cached,18200);
  chart.update({prompt:19000, completion:1100, cached:0},true);
  assert.equal(els["#usageCached"].textContent, "0");
  const long = trackCall(100, emit);
  now += 30000;
  long.observe({type:"text",text:"abcd"});
  const tail = timeline([long.finish().sample]);
  assert.equal(tail.output.length, 40);
  assert.ok(tail.input.every(v => v === 0));
} finally { Date.now = realNow; }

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
