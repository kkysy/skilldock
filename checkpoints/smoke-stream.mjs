import assert from "node:assert/strict";
import { createStreamRenderer, stableBoundary } from "../sidepanel/stream-renderer.js";
import { renderMarkdown } from "../shared/markdown.js";
import { trace } from "../sidepanel/usage-chart.js";

for (const width of [100, 240, 560]) {
  for (const legacy of [true, false]) {
    const path = trace([2800,3100,3300], width, 20, 5000, legacy);
    assert.equal(path.end, width - 6 - (legacy ? 0 : path.step));
    assert.equal((path.d.match(/ C/g) || []).length, legacy ? 2 : 3);
    assert.doesNotMatch(path.d, /NaN|Infinity/);
  }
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
