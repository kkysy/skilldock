import assert from "node:assert/strict";
import { createStreamRenderer, stableBoundary } from "../sidepanel/stream-renderer.js";
import { renderMarkdown } from "../shared/markdown.js";
import { trace } from "../sidepanel/usage-chart.js";

const samples = [{prompt:2800}, {prompt:3100}, {prompt:3300}];
for (const width of [100, 240, 560]) {
  const path = trace(samples, "prompt", "estimatedInput", width, 5, 22);
  assert.ok(path.includes('cx="5"') && path.includes('cx="' + (width-5) + '"'));
  assert.equal((path.match(/r="2.4"/g) || []).length,3);
  assert.doesNotMatch(path,/NaN|Infinity/);
}
assert.equal(stableBoundary("plain\n\nnext"),7);
for (const token of ["$$", "```", "- item", "| A |", "1. one"]) assert.equal(stableBoundary(token+"\n\nnext"),0);

let callback, frames = 0, cancelled = 0;
const body = {
  childNodes: [],
  get lastChild(){return this.childNodes.at(-1);},
  insertAdjacentHTML(_, html) {
    if (html) this.childNodes.push({html,remove:()=>this.childNodes.pop()});
  },
  set innerHTML(html) {this.childNodes=[];this.insertAdjacentHTML("",html);},
  get innerHTML(){return this.childNodes.map(n=>n.html).join("");}
};
const renderer = createStreamRenderer(()=>({querySelector:()=>body}),()=>{},
  f=>{callback=f;return ++frames;},()=>{cancelled++;});
const message = "first paragraph\n\nsecond";
for (const c of message) renderer.push("a","delta",c);
assert.equal(frames,1);
callback();
const first = body.childNodes[0];
renderer.push("a","delta"," **bold**");
callback();
assert.equal(first,body.childNodes[0]);
renderer.push("a","delta","\n\nthird");
renderer.finish();
assert.equal(cancelled,1);
assert.equal(body.innerHTML,renderMarkdown(message+" **bold**\n\nthird"));
console.log("Frame batching, final flush, paragraph reuse and adaptive chart passed");
