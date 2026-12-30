import { streamChat } from "../shared/providers.js";
import { trackCall } from "../shared/usage.js";
import { estimateMessagesTokens, estimateToolTokens } from "./conversation.js";

export async function runModelRound({
  provider, model, roundMessages, names, thinking, signal, checkTask, emit, onDelta
}) {
  const toolCalls = [];
  checkTask();
  const tracker = trackCall(estimateMessagesTokens(roundMessages) + estimateToolTokens(names), emit);
  for await (const ev of streamChat({
    provider,
    model,
    messages: roundMessages,
    toolNames: names,
    thinking,
    signal
  })) {
    checkTask();
    if (ev.type === "text" || ev.type === "thinking" || ev.type === "thinking_sig") {
      onDelta(ev);
    } else if (ev.type === "tool_calls") {
      // 同一请求可能分多次返回工具事件，按调用 id 合并完整记录。
      for (const call of ev.calls || []) {
        const index = toolCalls.findIndex((item) => item.id === call.id);
        if (index < 0) toolCalls.push(call);
        else toolCalls[index] = { ...toolCalls[index], ...call };
      }
    }
    tracker.observe(ev);
  }
  return { toolCalls, ...tracker.finish() };
}
