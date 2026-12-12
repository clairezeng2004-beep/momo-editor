import { useState, type RefObject } from "react";
import { getFontEmbedCSS, toBlob } from "html-to-image";
import { Download } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

type ExportScope = "all" | "current" | "custom";

function parsePageRange(input: string, pageCount: number) {
  const pages = new Set<number>();
  for (const part of input.split(/[,，、]/u)) {
    const match = part.trim().match(/^(\d+)(?:\s*[-–—－]\s*(\d+))?$/u);
    if (!match) return null;
    const first = Number(match[1]);
    const last = Number(match[2] ?? match[1]);
    if (first < 1 || first > last || last > pageCount) return null;
    for (let page = first; page <= last; page++) pages.add(page);
  }
  return [...pages].sort((a, b) => a - b);
}

function getCurrentPage(pages: HTMLElement[], viewport: HTMLElement) {
  const bounds = viewport.getBoundingClientRect();
  const top = Math.max(0, bounds.top);
  const bottom = Math.min(window.innerHeight, bounds.bottom);
  const center = (top + bottom) / 2;
  let best = { page: 1, visibleHeight: -1, distance: Infinity };

  pages.forEach((page, index) => {
    const rect = page.getBoundingClientRect();
    const visibleHeight = Math.max(0, Math.min(rect.bottom, bottom) - Math.max(rect.top, top));
    const distance = Math.abs((rect.top + rect.bottom) / 2 - center);
    if (visibleHeight > best.visibleHeight || (visibleHeight === best.visibleHeight && distance < best.distance)) {
      best = { page: index + 1, visibleHeight, distance };
    }
  });
  return best.page;
}

const folderWindow = window as Window & {
  showDirectoryPicker?: (options: { mode: "readwrite" }) => Promise<FileSystemDirectoryHandle>;
};

function getExportName(firstCard: HTMLElement) {
  const text = firstCard.querySelector<HTMLElement>(".markdown-body")?.innerText ?? "";
  const firstLine = text.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? "";
  const name = Array.from(firstLine.replace(/[<>:"/\\|?*\p{Cc}]/gu, "-"))
    .slice(0, 60).join("").replace(/[. ]+$/u, "").trim();
  if (!name) return "Momo";
  return /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) ? "_" + name : name;
}

async function createExportDirectory(parent: FileSystemDirectoryHandle, name: string) {
  for (let suffix = 1; ; suffix++) {
    const candidate = suffix === 1 ? name : name + " (" + suffix + ")";
    try {
      await parent.getDirectoryHandle(candidate);
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotFoundError") {
        return parent.getDirectoryHandle(candidate, { create: true });
      }
      if (!(error instanceof DOMException) || error.name !== "TypeMismatchError") throw error;
    }
  }
}

function preserveListLines(source: HTMLElement, target: HTMLElement) {
  const textNode = source.firstChild;
  if (source.childNodes.length !== 1 || !(textNode instanceof Text)) return;

  const range = document.createRange();
  range.selectNodeContents(textNode);
  if (range.getClientRects().length < 2) return;

  const lines: string[] = [];
  let offset = 0;
  let lineStart = 0;
  let lineTop: number | undefined;
  for (const character of textNode.data) {
    range.setStart(textNode, offset);
    const start = offset;
    offset += character.length;
    range.setEnd(textNode, offset);
    const rect = range.getBoundingClientRect();
    if (rect.width === 0 || !character.trim()) continue;
    if (lineTop !== undefined && Math.abs(rect.top - lineTop) > 1) {
      lines.push(textNode.data.slice(lineStart, start).trim());
      lineStart = start;
    }
    lineTop = rect.top;
  }
  lines.push(textNode.data.slice(lineStart).trim());
  if (lines.length < 2) return;

  const align = getComputedStyle(source).textAlign;
  target.replaceChildren(...lines.map((text, index) => {
    const line = document.createElement("span");
    line.textContent = text;
    line.style.display = "block";
    line.style.whiteSpace = "nowrap";
    if (align === "justify" && index < lines.length - 1) line.style.textAlignLast = "justify";
    return line;
  }));
}

function preserveBlockPositions(source: HTMLElement, target: HTMLElement) {
  const sourceBody = source.querySelector<HTMLElement>(".markdown-body");
  const targetBody = target.querySelector<HTMLElement>(".markdown-body");
  if (!sourceBody || !targetBody) return;
  // A loose text node would reflow when its neighboring blocks are positioned.
  if (Array.from(sourceBody.childNodes).some((node) => node instanceof Text && node.data.trim())) return;

  const blocks = Array.from(sourceBody.children);
  if (blocks.some((block) => !(block instanceof HTMLElement) || getComputedStyle(block).display.startsWith("inline"))) return;

  const positionChildren = (sourceParent: HTMLElement, targetParent: HTMLElement) => {
    const parentBounds = sourceParent.getBoundingClientRect();
    targetParent.style.height = `${parentBounds.height}px`;
    Array.from(sourceParent.children).forEach((block, index) => {
      const targetBlock = targetParent.children[index] as HTMLElement;
      const bounds = block.getBoundingClientRect();
      Object.assign(targetBlock.style, {
        position: "absolute",
        top: `${bounds.top - parentBounds.top}px`,
        left: `${bounds.left - parentBounds.left}px`,
        width: `${bounds.width}px`,
        boxSizing: "border-box",
        margin: "0",
      });
      if (block instanceof HTMLElement && block.matches("ol, ul")) {
        positionChildren(block, targetBlock);
      }
    });
  };
  positionChildren(sourceBody, targetBody);
}

async function renderCardPng(card: HTMLElement, fontEmbedCSS: string) {
  const copy = card.cloneNode(true) as HTMLElement;
  const originals = [card, ...card.querySelectorAll<HTMLElement | SVGElement>("*")];
  const copies = [copy, ...copy.querySelectorAll<HTMLElement | SVGElement>("*")];

  // html-to-image rounds computed font sizes down when copying styles. Keep
  // the preview's actual sizes so cloned list items wrap at the same positions.
  originals.forEach((element, index) => {
    const target = copies[index];
    const style = getComputedStyle(element);
    target.style.setProperty("font-size", style.fontSize);
    target.style.setProperty("line-height", style.lineHeight);
    if (element instanceof HTMLImageElement && target instanceof HTMLImageElement) {
      // The export clone can lay out before its images decode. Keep the same
      // image box used to calculate the preview's page boundaries.
      target.style.width = style.width;
      target.style.height = style.height;
    }
    if (element instanceof HTMLCanvasElement && target instanceof HTMLCanvasElement) {
      target.getContext("2d")?.drawImage(element, 0, 0);
    }
  });

  // Lock the visible plain-text list rows before the SVG renderer can rewrap them.
  const cardBounds = card.getBoundingClientRect();
  originals.forEach((element, index) => {
    if (!(element instanceof HTMLElement) || !element.matches(".markdown-body li, .markdown-body li > p")) return;
    const bounds = element.getBoundingClientRect();
    if (bounds.bottom > cardBounds.top && bounds.top < cardBounds.bottom) {
      preserveListLines(element, copies[index] as HTMLElement);
    }
  });

  preserveBlockPositions(card, copy);

  copy.lang = card.closest("[lang]")?.getAttribute("lang") ?? document.documentElement.lang;
  const staging = document.createElement("div");
  staging.style.cssText = "position:fixed;left:-100000px;top:0;pointer-events:none";
  staging.append(copy);
  document.body.append(staging);

  try {
    return await toBlob(copy, {
      pixelRatio: 3,
      cacheBust: true,
      fontEmbedCSS,
      includeStyleProperties: Array.from(getComputedStyle(card)).filter((property) => property !== "font-size"),
    });
  } finally {
    staging.remove();
  }
}

export default function ImageExport({ previewRef }: { previewRef: RefObject<HTMLDivElement> }) {
  const [selection, setSelection] = useState<{ current: number; total: number } | null>(null);
  const [scope, setScope] = useState<ExportScope>("all");
  const [range, setRange] = useState("");
  const [error, setError] = useState("");
  const [exportStatus, setExportStatus] = useState("");
  const exporting = exportStatus !== "";
  const supportsFolders = typeof folderWindow.showDirectoryPicker === "function";

  const changeOpen = (open: boolean) => {
    if (exporting) return;
    if (!open) {
      setSelection(null);
      return;
    }
    const preview = previewRef.current;
    const pages = Array.from(preview?.querySelectorAll<HTMLElement>("[data-page-index]") ?? []);
    if (!preview || pages.length === 0) return;
    setSelection({ current: getCurrentPage(pages, preview), total: pages.length });
    setScope("all");
    setRange("");
    setError("");
  };

  const exportImages = async (destination: "folder" | "download") => {
    if (!selection || exporting) return;
    const cards = Array.from(previewRef.current?.querySelectorAll<HTMLElement>("[data-page-index]") ?? []);
    if (cards.length !== selection.total) {
      setError("页数已变化，请关闭窗口后重新选择导出范围。");
      return;
    }
    const pages = scope === "custom" ? parsePageRange(range, selection.total)
      : scope === "current" ? [selection.current] : cards.map((_, index) => index + 1);
    if (!pages) {
      setError(`请输入 1 到 ${selection.total} 之间的页码，多个页码可用逗号分隔。`);
      return;
    }

    setError("");
    setExportStatus(destination === "folder" ? "请在浏览器中选择保存位置…" : "正在准备图片和字体…");
    let completed = 0;
    let directory: FileSystemDirectoryHandle | undefined;
    const name = getExportName(cards[0]);

    try {
      if (destination === "folder") {
        if (!folderWindow.showDirectoryPicker) return;
        const parent = await folderWindow.showDirectoryPicker({ mode: "readwrite" });
        directory = await createExportDirectory(parent, name);
      }

      setExportStatus("正在准备图片和字体…");
      await document.fonts.ready;
      // Every card renders the same draft and styles, so the embedded fonts can be reused.
      const fontEmbedCSS = await getFontEmbedCSS(cards[pages[0] - 1]);
      for (const page of pages) {
        setExportStatus(`正在导出第 ${completed + 1} / ${pages.length} 张（原第 ${page} 页）…`);
        const card = cards[page - 1];
        const blob = await renderCardPng(card, fontEmbedCSS);
        if (!blob) throw new Error("Could not render PNG");

        const pageName = String(page).padStart(String(selection.total).length, "0");
        if (directory) {
          const file = await directory.getFileHandle(`第${pageName}页.png`, { create: true });
          const stream = await file.createWritable();
          try {
            await stream.write(blob);
            await stream.close();
          } catch (err) {
            await stream.abort().catch(() => {});
            throw err;
          }
        } else {
          const url = URL.createObjectURL(blob);
          const link = document.createElement("a");
          link.href = url;
          link.download = `${name}-${page}.png`;
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 60_000);
          if (completed + 1 < pages.length) await new Promise((resolve) => setTimeout(resolve, 350));
        }
        completed++;
      }
      toast.success(directory ? `已保存 ${completed} 张图片到 ${directory.name}` : `已发起 ${completed} 张 PNG 的下载`);
      setSelection(null);
    } catch (err) {
      if (!directory && err instanceof DOMException && err.name === "AbortError") return;
      console.error(err);
      setError(completed > 0 ? `导出中断，已处理前 ${completed} 张。` : "导出失败，请重试或选择其他保存方式。");
    } finally {
      setExportStatus("");
    }
  };

  return (
    <Dialog open={selection !== null} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <button type="button" aria-label="导出图片" className="flex items-center gap-2 bg-foreground/90 text-background px-3 sm:px-4 py-2 rounded-xl text-[13px] font-medium hover:bg-foreground transition-colors">
          <Download className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">导出图片</span>
        </button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>导出图片</DialogTitle>
          <DialogDescription>共 {selection?.total} 页，每页保存为一张 PNG。</DialogDescription>
        </DialogHeader>
        <fieldset disabled={exporting} className="space-y-3 text-sm">
          <legend className="sr-only">导出范围</legend>
          {([
            ["all", "全部页面"],
            ["current", `当前页（第 ${selection?.current} 页）`],
            ["custom", "自定义页码"],
          ] as const).map(([value, label]) => (
            <label key={value} className="flex items-center gap-2">
              <input type="radio" name="image-export-scope" checked={scope === value} onChange={() => { setScope(value); setError(""); }} />
              {label}
            </label>
          ))}
          {scope === "custom" && (
            <input aria-label="自定义导出页码" placeholder="例如 1, 3-5" value={range} onChange={(event) => { setRange(event.target.value); setError(""); }} className="w-full rounded-lg border border-border bg-background px-3 py-2" />
          )}
        </fieldset>
        {!supportsFolders && <p className="text-xs text-muted-foreground">此浏览器可下载 PNG，暂不支持选择保存文件夹。</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {exporting && <p role="status" className="text-sm text-muted-foreground">{exportStatus}</p>}
        <DialogFooter className="gap-2 sm:gap-0">
          <button type="button" disabled={exporting} onClick={() => void exportImages("download")} className="rounded-lg border border-border px-3 py-2 text-sm hover:bg-secondary disabled:opacity-50">下载 PNG</button>
          {supportsFolders && (
            <button type="button" disabled={exporting} onClick={() => void exportImages("folder")} className="rounded-lg bg-foreground px-3 py-2 text-sm text-background hover:bg-foreground/90 disabled:opacity-50">保存到文件夹</button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
