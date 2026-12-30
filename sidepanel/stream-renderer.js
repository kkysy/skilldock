import { renderMarkdown } from "../shared/markdown.js";

// Only seal plain paragraphs. Fences, lists, tables and math may depend
// on later lines, so keep them in the mutable suffix until the segment ends.
export function stableBoundary(text) {
  const end = text.lastIndexOf("\n\n");
  if (end < 0) return 0;
  const prefix = text.slice(0, end);
  return /[`$\\]|^\s*(?:\d+\.|[-*]|\|)/m.test(prefix) ? 0 : end + 2;
}

export function createStreamRenderer(getElement, scroll, frame = requestAnimationFrame, cancel = cancelAnimationFrame) {
  let ticket = null;
  let id, text = "", thought = "", offset = 0, saved = 0, dirty = false;
  function paint(final = false) {
    ticket = null;
    if (thought) {
      const el = getElement("think-" + id, "think");
      const body = el.querySelector(".body");
      body.style.whiteSpace = "pre-wrap";
      body.append(thought);
      thought = "";
      const answer = el.parentElement.querySelector(`[data-id="${id}"]`);
      if (answer && (el.compareDocumentPosition(answer) & Node.DOCUMENT_POSITION_PRECEDING)) answer.before(el);
    }
    if (dirty || (final && offset)) {
      const el = getElement(id, "assistant");
      const body = el.querySelector(".body");
      if (final) {
        body.innerHTML = renderMarkdown(text);
      } else {
        while (body.childNodes.length > saved) body.lastChild.remove();
        const tail = text.slice(offset);
        const end = stableBoundary(tail);
        if (end) {
          body.insertAdjacentHTML("beforeend", renderMarkdown(tail.slice(0, end)));
          saved = body.childNodes.length;
          offset += end;
        }
        body.insertAdjacentHTML("beforeend", renderMarkdown(tail.slice(end)));
      }
      dirty = false;
    }
    scroll();
  }
  function finish() {
    if (ticket !== null) cancel(ticket);
    if (id && (dirty || thought || offset)) paint(true);
    ticket = null;
    id = null;
    text = thought = "";
    saved = offset = 0;
    dirty = false;
  }
  return {
    push(segment, type, chunk) {
      if (id !== segment) { finish(); id = segment; }
      if (type === "thinking") thought += chunk;
      else { text += chunk; dirty = true; }
      if (ticket === null) ticket = frame(() => paint());
    },
    finish
  };
}
