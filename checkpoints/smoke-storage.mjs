import assert from "node:assert/strict";
import { loadPanelState, loadState, saveSettings, upsertConversation, deleteConversation, updateState, importBundle, exportBundle } from "../shared/storage.js";

const history = Array.from({length: 200}, (_, i) => ({
  id: "c" + i, title: "Chat " + i, messages: [{ role: "user", content: "x".repeat(20000), display:"question" }]
}));
const db = { skilldock_v1: {settings:{model:"m"}, conversations:history, activeConversationId:"c1"} };
const reads = [];
let lastWrite, fail = true;
globalThis.chrome = { storage: { local: {
  async get(keys) {
    const list = [keys].flat();
    reads.push(...list);
    return structuredClone(Object.fromEntries(list.map(k => [k, db[k]])));
  },
  async set(patch) {
    if (fail) throw new Error("simulated quota failure");
    lastWrite = structuredClone(patch);
    Object.assign(db, lastWrite);
  },
  async remove(keys) { for (const key of keys) delete db[key]; }
}}};
const bytes = item => Buffer.byteLength(JSON.stringify(item));
const before = bytes(db);
const chat = (await loadState("c9")).conversations[0];
chat.title = "changed";
await assert.rejects(upsertConversation(chat), /quota/);
assert.equal((await loadState()).conversations.length, 200);
assert.equal(db.skilldock_v1.conversations[9].title, "Chat 9");
fail = false;
await saveSettings({theme:"light"});
await upsertConversation(chat);
assert.equal((await loadState()).conversations.length, 200);
assert.equal((await loadState(null)).conversations.length, 0);
reads.length = 0;
const panel = await loadPanelState("c9");
assert.equal(panel.conversations.length,200);
assert.equal(panel.conversations.filter(c => c.messages).length, 1);
assert.deepEqual(reads.filter(k => k.startsWith("skilldock_chat:")), ["skilldock_chat:c9"]);
reads.length = 0;
await upsertConversation(chat);
assert.equal(reads.some(k => k.startsWith("skilldock_chat:")),false);
assert.deepEqual(Object.keys(lastWrite).sort(),["skilldock_chat:c9","skilldock_chat_index"]);
console.log("200 chats, JSON bytes per checkpoint:", before, "->", bytes(lastWrite));
await Promise.all([saveSettings({model:"new"}), upsertConversation({id:"fresh",messages:[]})]);
assert.equal(db["skilldock_chat:c199"],undefined);
assert.equal((await loadState()).settings.model,"new");
assert.equal((await loadState()).activeConversationId,"fresh");
await deleteConversation("fresh");
assert.equal(db["skilldock_chat:fresh"],undefined);
assert.equal((await loadState()).activeConversationId,"c9");
const backup = exportBundle(await loadState());
assert.equal(backup.conversations[0].messages[0].content,"question");
backup.conversations = backup.conversations.slice(0, 2);
await updateState(s => importBundle(s, backup));
assert.equal((await loadState()).conversations.length,2);
assert.equal(db["skilldock_chat:c10"],undefined);
const ac = new AbortController();
ac.abort();
await assert.rejects(upsertConversation(chat,{signal:ac.signal}), {name:"AbortError"});
