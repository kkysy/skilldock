import { safeJson, uid } from "../shared/utils.js";
import { TOOL_DEFS } from "../shared/providers.js";

const RISK_TOOLS = new Set(["click_element", "fill_element", "open_tab"]);
// 读取类工具的结果依赖当前工作标签页，去重键必须带上 tabId
const TAB_SCOPED_TOOLS = new Set([
  "read_page", "search_page", "extract_links", "list_page_images", "send_page_image",
  "click_element", "fill_element", "scroll_page"
]);
// 有副作用的操作不能按参数去重（同一轮里重复点击/滚动往往是有意的）
const UNCACHED_TOOLS = new Set(["click_element", "fill_element", "scroll_page", "switch_tab"]);

export async function runToolRound({
  normalized, toolCtx, toolNames, failedTools, browserControl, conv, pendingImages,
  emit, checkTask, requestPermission, execute
}) {
  let allFailed = true;
  const resultCache = new Map();
  for (const call of normalized) {
    checkTask();
    const args = safeJson(call.arguments) || {};
    // 读取类工具的去重键要带工作标签页（同一轮里 switch_tab 后再读是不同结果）；
    // 有副作用的操作不缓存，重复调用照常执行
    const cacheable = !UNCACHED_TOOLS.has(call.name);
    const tabScope = TAB_SCOPED_TOOLS.has(call.name) ? Number(args.tabId) || toolCtx.tabId || "" : "";
    const cacheKey = cacheable ? `${call.name}|${tabScope}|${JSON.stringify(args)}` : "";
    const cached = cacheable && resultCache.has(cacheKey);
    if (!cached) {
      emit({ type: "tool", id: call.id, name: call.name, args: call.arguments, status: "running" });
    }
    let allowed = true;
    // 执行层再校验一次：模型返回的工具若不在本轮冻结的可用集合里，直接拒绝，
    // 不能因为「名字是已知工具 + Key 存在」就放行（例如搜索已被用户关闭）
    const authorized = toolNames.includes(call.name);
    if (!cached && authorized && RISK_TOOLS.has(call.name) && browserControl) {
      allowed = await requestPermission(call);
    }
    let result;
    try {
      if (cached) {
        result = resultCache.get(cacheKey);
      } else if (!authorized) {
        result = `本轮未启用工具 ${call.name}。请不要调用它，直接基于已有信息作答。`;
      } else if (failedTools.has(call.name) && !TOOL_DEFS.some((t) => t.name === call.name)) {
        result = `已拒绝重复调用未知工具 ${call.name}。请根据已有上下文直接作答。`;
      } else {
        result = allowed ? await execute(call.name, args) : "用户拒绝了此操作";
      }
    } catch (e) {
      checkTask();
      result = `工具失败: ${e.message}`;
    }
    if (cacheable) resultCache.set(cacheKey, result);
    // runTool 可能返回 { text, images, label }（如 send_page_image），统一归一化
    const resObj = typeof result === "string" ? { text: result } : result || { text: "" };
    const resText = String(resObj.text ?? "");
    if (!resText.startsWith("未知工具") && !resText.startsWith("已拒绝") && !resText.startsWith("无法") && !resText.startsWith("本轮未启用工具") && !resText.startsWith("工具失败")) allFailed = false;
    if (resText.startsWith("未知工具")) failedTools.add(call.name);
    emit({
      type: "tool",
      id: call.id,
      name: call.name,
      args: call.arguments,
      status: "done",
      result: resText,
      cached
    });
    const toolMsg = {
      id: uid("tool"),
      role: "tool",
      name: call.name,
      toolCallId: call.id,
      content: resText,
      createdAt: Date.now()
    };
    conv.messages.push(toolMsg);
    if (resObj.images?.length) {
      // 图片以 user 消息注入：三家 provider 都已支持 user 多模态输入，
      // 模型本轮及后续轮次都能看到图；UI 按 fromTool 渲染为图片卡片
      const imgMsg = {
        id: uid("msg"),
        role: "user",
        content: `（系统注入：这是模型调用 ${call.name} 发送的页面图片${resObj.label ? `：${resObj.label}` : ""}。）`,
        // display 供导出使用（UI 对 fromTool 消息渲染图片卡片，不读 display）
        display: `（模型发送的页面图片${resObj.label ? `：${resObj.label}` : ""}）`,
        images: resObj.images,
        fromTool: call.name,
        createdAt: Date.now()
      };
      // 同一条 assistant 的全部 tool 结果必须连续，图片放在结果组之后。
      pendingImages.push(imgMsg);
      emit({ type: "toolimg", id: imgMsg.id, images: resObj.images });
    }
  }
  return allFailed;
}
