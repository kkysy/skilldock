// 冒烟测试：首轮短标题的清理、生成条件和无工具模型请求。
globalThis.chrome = {
  sidePanel: { setPanelBehavior: async () => {} },
  runtime: {
    onInstalled: { addListener: () => {} },
    onStartup: { addListener: () => {} },
    onConnect: { addListener: () => {} },
    onMessage: { addListener: () => {} },
    onMessageExternal: { addListener: () => {} }
  },
  action: { onClicked: { addListener: () => {} } },
  contextMenus: { removeAll: () => {}, create: () => {}, onClicked: { addListener: () => {} } }
};

const { cleanConversationTitle, shouldGenerateConversationTitle, createConversationTitle } = await import("../background/sw.js");

console.assert(cleanConversationTitle("“零会话与主动回忆的区别”") === "零会话与主动回忆的区别", "FAIL: 应去掉引号");
console.assert(cleanConversationTitle("1. 页面上下文状态同步") === "页面上下文状态同步", "FAIL: 应去掉序号");
console.assert(cleanConversationTitle("标题：页面上下文状态同步") === "页面上下文状态同步", "FAIL: 应去掉标题前缀");
console.assert(cleanConversationTitle("**7B 模型的标题**") === "7B 模型的标题", "FAIL: 不应误删标题开头的字母数字");
console.assert(cleanConversationTitle(" \n ") === "", "FAIL: 空标题应返回空字符串");

const firstTurn = {
  titleSource: "heuristic",
  messages: [
    { role: "user", display: "请总结这篇论文" },
    { role: "assistant", content: "这是一段回答" },
    { role: "tool", content: "工具结果" }
  ]
};
console.assert(shouldGenerateConversationTitle(firstTurn), "FAIL: 首个成功回答应生成标题");
console.assert(!shouldGenerateConversationTitle({ ...firstTurn, titleSource: "model" }), "FAIL: 模型标题不应重复生成");
console.assert(!shouldGenerateConversationTitle({ ...firstTurn, titleSource: "manual" }), "FAIL: 手动标题不应被覆盖");
console.assert(!shouldGenerateConversationTitle({
  titleSource: "heuristic",
  messages: [...firstTurn.messages, { role: "user", display: "继续" }, { role: "assistant", content: "第二个回答" }]
}), "FAIL: 第二轮不应生成标题");
console.assert(shouldGenerateConversationTitle({
  titleSource: "heuristic",
  messages: [{ role: "user", display: "第一次请求失败" }, { role: "user", display: "重试" }, { role: "assistant", content: "首个成功回答" }]
}), "FAIL: 先前请求失败后，首个成功回答仍应生成标题");

let requestBody;
function sseResponse(text) {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n`));
      controller.close();
    }
  });
  return { ok: true, status: 200, body: { getReader: () => stream.getReader() } };
}

globalThis.fetch = async (_url, options) => {
  requestBody = JSON.parse(options.body);
  return sseResponse("**零会话与主动回忆的区别**\n");
};

const provider = { id: "test", name: "Test", kind: "openai", baseUrl: "https://example.test/v1", apiKey: "key" };
const title = await createConversationTitle({
  provider,
  model: "test-model",
  userText: "请总结这篇论文",
  answerText: "这是助手回答"
});

console.assert(title === "零会话与主动回忆的区别", "FAIL: 应返回清理后的短标题");
console.assert(requestBody.messages.length === 1, "FAIL: 标题请求应只有一条 prompt");
console.assert(!requestBody.tools, "FAIL: 标题请求不应携带工具");
console.assert(!requestBody.reasoning_effort, "FAIL: 标题请求不应开启思考");
console.assert(requestBody.messages[0].content.includes("请总结这篇论文"), "FAIL: prompt 应包含用户问题");
console.assert(requestBody.messages[0].content.includes("这是助手回答"), "FAIL: prompt 应包含助手回答");
console.log("对话标题冒烟测试通过");
