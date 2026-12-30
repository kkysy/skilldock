import assert from "node:assert/strict";
let connect, receive;
const listener = {addListener(){}};
const db = {skilldock_v1: {
  settings:{readPageByDefault:true,providerId:"demo",model:"test"},
  providers:[{id:"demo",kind:"openai",baseUrl:"https://example.test",apiKey:"test"}]
}};
globalThis.chrome = {
  runtime:{getURL:s=>"chrome-extension://example/"+s,onInstalled:listener,onStartup:listener,onMessage:listener,onMessageExternal:listener,
    onConnect:{addListener(f){connect=f;}}},
  action:{onClicked:listener}, contextMenus:{onClicked:listener},
  tabs:{query:async()=>[{id:1,title:"Example",url:"https://example.test/"}]},
  storage:{local:{
    get:async keys=>structuredClone(Object.fromEntries([keys].flat().map(k=>[k,db[k]]))),
    set:async patch=>Object.assign(db,structuredClone(patch))
  }}
};
const requests = [], events = [];
globalThis.fetch = async (url,options) => {
  requests.push(JSON.parse(options.body));
  const n = requests.length;
  const delta = n === 1 ? {tool_calls:[{index:0,id:"t1",type:"function",function:{name:"list_tabs",arguments:"{}"}}]}
    : {content:n === 3 ? "Test title" : "Answer"};
  const chunk = {choices:[{delta,finish_reason:n === 1?"tool_calls":"stop"}]};
  if (n !== 2) chunk.usage={prompt_tokens:n*100, completion_tokens:15};
  return new Response("data: "+JSON.stringify(chunk)+"\n\ndata: [DONE]\n\n");
};
await import("../background/sw.js");
connect({name:"skilldock",onMessage:{addListener(f){receive=f;}},onDisconnect:listener,
  postMessage(m){events.push(structuredClone(m));}});
const chat = {type:"chat",text:"list tabs",includePage:false};
await receive(chat);
const last = events.at(-1);
assert.equal(last.type,"done",last.error);
assert.equal(last.conversation.title,"Test title");
assert.equal(requests.length,3);
assert.equal(requests[1].messages.at(-1).role,"tool");
assert.match(requests[1].messages.at(-1).content,/Example/);
assert.equal(events.filter(m=>m.type==="call_usage" && m.final).length,2);
assert.equal(last.conversation.messages[1].callUsage.prompt,100);
assert.equal(last.conversation.messages.at(-1).callUsage.estimatedInput,true);
assert.equal(last.conversation.messages.at(-1).usage,undefined);
await receive({...chat,text:"continue",conversationId:last.conversation.id});
assert.equal(events.at(-1).type,"done",events.at(-1).error);
assert.equal(requests.length,4);
assert.equal(events.at(-1).conversation.contextUsage.actualTokens,400);
assert.equal(events.at(-1).conversation.messages.length,6);
