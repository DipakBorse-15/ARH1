/**
 * Layout-shift debug panel. Only runs when the address has ?clsdebug=1 (nobody sees it otherwise).
 * It lists every layout shift of this page load: the time, the size of the shift and which element moved from where to where.
 */
interface ShiftSource {
  node?: Node | null;
  previousRect: DOMRectReadOnly;
  currentRect: DOMRectReadOnly;
}
interface ShiftEntry extends PerformanceEntry {
  value: number;
  hadRecentInput: boolean;
  sources?: ShiftSource[];
}

function describe(n?: Node | null): string {
  if (!n) return "(removed element)";
  if (n.nodeType === Node.TEXT_NODE) return `text in <${(n.parentElement?.tagName || "?").toLowerCase()}> "${(n.textContent || "").trim().slice(0, 24)}"`;
  const el = n as Element;
  const cls = (typeof el.className === "string" ? el.className : "").replace(/\s+/g, " ").trim().slice(0, 48);
  return `<${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${cls ? "." + cls : ""}>`;
}

export function startClsDebug(): void {
  if (typeof window === "undefined" || !/[?&]clsdebug=1(&|$)/.test(window.location.search) || !("PerformanceObserver" in window)) return;
  let total = 0;
  const lines: string[] = [];
  const panel = document.createElement("pre");
  panel.style.cssText =
    "position:fixed;left:0;right:0;bottom:0;max-height:55vh;overflow:auto;margin:0;padding:8px;background:#fff;color:#111;font:10px/1.35 monospace;z-index:2147483647;border-top:3px solid #7a1730;white-space:pre-wrap;word-break:break-all";
  const draw = () => {
    panel.textContent = `CLS debug  total=${total.toFixed(3)}  (screenshot this box)\n` + lines.join("\n");
  };
  const mount = () => {
    document.body.appendChild(panel);
    draw();
  };
  if (document.body) mount();
  else window.addEventListener("DOMContentLoaded", mount, { once: true });
  new PerformanceObserver((list) => {
    for (const raw of list.getEntries()) {
      const e = raw as ShiftEntry;
      if (e.hadRecentInput) continue;
      // The panel itself grows as lines are added; its own movement is not a page problem.
      const real = (e.sources || []).filter((s) => s.node !== panel);
      if ((e.sources || []).length && !real.length) continue;
      total += e.value;
      lines.push(`t=${Math.round(e.startTime)}ms  +${e.value.toFixed(3)}`);
      real.slice(0, 4).forEach((s) => {
        const p = s.previousRect;
        const c = s.currentRect;
        lines.push(`   ${describe(s.node)}  y ${Math.round(p.y)}(h${Math.round(p.height)}) -> ${Math.round(c.y)}(h${Math.round(c.height)})  x ${Math.round(p.x)}(w${Math.round(p.width)}) -> ${Math.round(c.x)}(w${Math.round(c.width)})`);
      });
    }
    draw();
  }).observe({ type: "layout-shift", buffered: true });
}
