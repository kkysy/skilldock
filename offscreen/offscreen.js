// Offscreen 文档：在完整 DOM + Web Worker 环境里用 pdf.js 解析 PDF 全文，
// 供后台 service worker 分页（read_page）、全文搜索（search_page）和自动上下文读取。
// 在这里做解析（而非 SW 内联 fake worker），是因为 SW 没有 DOM/Worker 且会被空闲回收。
import { openPdf } from "../shared/pdf.js";

const MAX_PDF_BYTES = 80 * 1024 * 1024;
const MAX_PDF_PAGES = 200;
const MAX_PDF_TEXT_CHARS = 800_000;
const MAX_CACHE_DOCS = 4;
const FETCH_TIMEOUT_MS = 60_000;

// url -> { promise } 或已完成的条目，避免 read_page 连续翻页时重复下载和解析同一篇 PDF
const docCache = new Map();

function hashText(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 7) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function pageText(content) {
  let out = "";
  for (const item of content.items) {
    out += item.str;
    if (item.hasEOL) out += "\n";
  }
  return out
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function titleFromUrl(url) {
  try {
    const seg = new URL(url).pathname.split("/").filter(Boolean).pop() || "";
    return decodeURIComponent(seg) || "document.pdf";
  } catch {
    return "document.pdf";
  }
}

async function fetchAndParse(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    // credentials: "include" 让有机构订阅/登录 cookie 的站点带着会话取 PDF；
    // 扩展源 fetch 配合 host_permissions 不受跨域 CORS 限制
    const res = await fetch(url, {
      credentials: "include",
      redirect: "follow",
      signal: controller.signal
    });
    if (!res.ok) {
      throw new Error(`下载 PDF 返回 HTTP ${res.status}（最终地址：${res.url || url}）`);
    }
    const length = Number(res.headers.get("content-length"));
    if (Number.isFinite(length) && length > MAX_PDF_BYTES) {
      throw new Error("PDF 文件超过 80 MB，未解析。");
    }
    const buf = await res.arrayBuffer();
    if (buf.byteLength > MAX_PDF_BYTES) throw new Error("PDF 文件超过 80 MB，未解析。");
    const bytes = new Uint8Array(buf, 0, Math.min(buf.byteLength, 1024));
    let head = "";
    for (const b of bytes) head += String.fromCharCode(b);
    if (!head.includes("%PDF-")) {
      const type = (res.headers.get("content-type") || "").split(";")[0] || "未知类型";
      throw new Error(`该地址返回的不是 PDF（${type}），可能是登录/订阅验证页或反爬拦截页。可先下载 PDF 到本地再拖入 Skilldock，或改读 HTML 全文。`);
    }

    const doc = await openPdf({ data: new Uint8Array(buf) });
    let metaTitle = "";
    try {
      const meta = await doc.getMetadata();
      metaTitle = String(meta?.info?.Title || "").replace(/\s+/g, " ").trim();
    } catch {
      /* 无元数据就用文件名 */
    }
    const pageCount = doc.numPages;
    const limit = Math.min(pageCount, MAX_PDF_PAGES);
    const parts = [];
    let chars = 0;
    for (let p = 1; p <= limit; p++) {
      const page = await doc.getPage(p);
      const text = pageText(await page.getTextContent());
      // 分页标记沿用 shared/pdf.js 的习惯，方便模型引用页码、用户核对原文
      parts.push(`--- 第 ${p} 页 ---\n${text}`);
      chars += text.length;
      if (chars >= MAX_PDF_TEXT_CHARS) break;
    }
    await doc.destroy();
    const fullText = parts.join("\n\n").slice(0, MAX_PDF_TEXT_CHARS);
    const title = metaTitle && metaTitle.toLowerCase() !== "untitled" ? metaTitle : titleFromUrl(url);
    const scanned = fullText.replace(/--- 第 \d+ 页 ---/g, "").trim().length / Math.max(1, pageCount) < 20;
    return {
      title,
      url,
      text: fullText,
      pageCount,
      truncated: pageCount > limit || chars >= MAX_PDF_TEXT_CHARS,
      scanned
    };
  } catch (err) {
    if (controller.signal.aborted) throw new Error("下载或解析 PDF 超时（60 秒）。");
    throw new Error(err?.message || String(err));
  } finally {
    clearTimeout(timer);
  }
}

function getPdfEntry(url) {
  if (docCache.has(url)) {
    const entry = docCache.get(url);
    // 触到末尾重新插入，维持简单 LRU 顺序
    docCache.delete(url);
    docCache.set(url, entry);
    return entry.promise;
  }
  const promise = fetchAndParse(url).catch((err) => {
    // 失败不留在缓存里，网络/权限恢复后允许重试
    docCache.delete(url);
    throw err;
  });
  docCache.set(url, { promise });
  while (docCache.size > MAX_CACHE_DOCS) {
    const oldest = docCache.keys().next().value;
    docCache.delete(oldest);
  }
  return promise;
}

function sliceResult(entry, startArg, maxLengthArg) {
  const fullText = entry.text || "";
  const totalLength = fullText.length;
  const begin = Math.max(0, Math.min(Number(startArg) || 0, totalLength));
  const maxLength = maxLengthArg === 0 ? totalLength : Math.max(1, Number(maxLengthArg) || 10000);
  const end = Math.min(begin + maxLength, totalLength);
  return {
    ok: true,
    isPdf: true,
    title: entry.title,
    url: entry.url,
    pageCount: entry.pageCount,
    truncated: entry.truncated,
    scanned: entry.scanned,
    version: `${totalLength.toString(36)}-${hashText(entry.title + fullText.slice(0, 2000))}`,
    text: fullText.slice(begin, end),
    contentInfo: {
      isPartial: begin > 0 || end < totalLength,
      startPosition: begin,
      endPosition: end,
      totalLength,
      hasMore: end < totalLength,
      nextStart: end < totalLength ? end : begin
    }
  };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== "skilldock-offscreen" || msg.type !== "PDF_REQUEST") return false;
  getPdfEntry(msg.url)
    .then((entry) => {
      if (msg.mode === "links") {
        const seen = new Set();
        const links = [];
        for (const m of entry.text.matchAll(/https?:\/\/[^\s<>()"'\]]+/g)) {
          const href = m[0].replace(/[.,;]+$/, "");
          if (seen.has(href)) continue;
          seen.add(href);
          links.push({ text: href.slice(0, 120), href });
          if (links.length >= 50) break;
        }
        sendResponse({ ok: true, isPdf: true, inside: [], others: links, insideTotal: 0, othersTotal: links.length });
      } else if (msg.mode === "full") {
        sendResponse({
          ok: true,
          isPdf: true,
          title: entry.title,
          url: entry.url,
          text: entry.text,
          version: `${entry.text.length.toString(36)}-${hashText(entry.title + entry.text.slice(0, 2000))}`,
          pageCount: entry.pageCount,
          truncated: entry.truncated,
          scanned: entry.scanned
        });
      } else {
        sendResponse(sliceResult(entry, msg.start, msg.maxLength));
      }
    })
    .catch((err) => sendResponse({ ok: false, error: `PDF 解析失败：${err.message}` }));
  return true;
});
