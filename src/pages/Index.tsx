import { useRef, useState, useCallback, useEffect, useLayoutEffect, useMemo } from "react";
import momoLogo from "@/assets/momo-logo.jpg";
import { marked, type Token, type Tokens } from "marked";
import { TEMPLATES, ASPECT_RATIOS } from "@/lib/templates";
import { COLOR_PALETTE } from "@/lib/colors";
import type { TemplateStyle, AspectRatio } from "@/lib/templates";
import { Type, Ratio, Eye, Edit3, Undo2, Redo2, Plus, FileText, Trash2, ChevronDown, Palette, Pencil, ChevronRight, Menu, LogIn, LogOut, Upload, Pipette } from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";
import { useAuth } from "@/contexts/AuthContext";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import FormatToolbar from "@/components/FormatToolbar";
import FloatingToolbar from "@/components/FloatingToolbar";
import ImageExport from "@/components/ImageExport";
import PaginatedPreview from "@/components/PaginatedPreview";
import TemplateEditor from "@/components/TemplateEditor";
import { getDefaultMarkdown } from "@/components/DefaultMarkdownEditor";
import { useHistory } from "@/hooks/use-history";
import { useCloudDrafts } from "@/hooks/use-cloud-drafts";
import { useDrafts } from "@/hooks/use-drafts";
import { useCustomTemplates } from "@/hooks/use-custom-templates";
import type { CustomTemplate } from "@/hooks/use-custom-templates";
import {
  ResizablePanelGroup,
  ResizablePanel,
  ResizableHandle,
} from "@/components/ui/resizable";
import {
  Sheet,
  SheetContent,
  SheetTrigger,
} from "@/components/ui/sheet";

const CARD_WIDTH = 420;
const DESKTOP_MEDIA_QUERY = "(min-width: 1024px)";
const DRAFT_FOOTER_PREFIX = "momo-draft-footer:";
const DEFAULT_FOOTER = { enabled: true, text: "@热可可", color: "#C8A951" };
type DraftFooter = typeof DEFAULT_FOOTER;
const LEGACY_DEFAULT_FOOTER_TEXT = "页脚可以在这里编辑或删除";

function loadDraftFooter(draftId: string | undefined): DraftFooter {
  if (!draftId) return DEFAULT_FOOTER;

  try {
    const saved = JSON.parse(localStorage.getItem(DRAFT_FOOTER_PREFIX + draftId) ?? "null") as Partial<DraftFooter> | null;
    return {
      enabled: typeof saved?.enabled === "boolean" ? saved.enabled : DEFAULT_FOOTER.enabled,
      text: typeof saved?.text === "string" && saved.text !== LEGACY_DEFAULT_FOOTER_TEXT
        ? saved.text
        : DEFAULT_FOOTER.text,
      color: typeof saved?.color === "string" ? saved.color : DEFAULT_FOOTER.color,
    };
  } catch {
    return DEFAULT_FOOTER;
  }
}

function useDraftFooter(draftId: string | undefined) {
  const savedFooter = useMemo(() => loadDraftFooter(draftId), [draftId]);
  const [override, setOverride] = useState<{ draftId: string; footer: DraftFooter }>();
  const footer = override && override.draftId === draftId ? override.footer : savedFooter;

  const updateFooter = (changes: Partial<DraftFooter>) => {
    if (!draftId) return;

    const next = { ...footer, ...changes };
    setOverride({ draftId, footer: next });
    try {
      localStorage.setItem(DRAFT_FOOTER_PREFIX + draftId, JSON.stringify(next));
    } catch {
      toast.error("浏览器无法保存本次页脚设置。");
    }
  };

  return { footer, updateFooter };
}

function restorePunctuationBold(token: Token) {
  if (token.type !== "text" || token.tokens || token.escaped) return;

  // Marked leaves invalid delimiter pairs as plain text. Recover punctuation at
  // the edges of an intended bold phrase without touching code or escaped stars.
  const parts = token.text.split(/(?<!\*)\*\*(?!\*)([^*\r\n]+?)\*\*(?!\*)/u);
  const isPunctuationPhrase = (part: string, index: number) =>
    index % 2 === 1 && /(^\p{P}|\p{P}$)/u.test(part.trim());
  if (!parts.some(isPunctuationPhrase)) return;

  const toText = (text: string): Tokens.Text => ({ type: "text", raw: text, text });
  token.tokens = parts.flatMap((part, index): Token[] => {
    if (index % 2 === 0) return [toText(part)];
    if (!isPunctuationPhrase(part, index)) return [toText(`**${part}**`)];

    const text = part.trim();
    const strong: Tokens.Strong = { type: "strong", raw: `**${part}**`, text, tokens: [toText(text)] };
    return [toText(part.slice(0, part.length - part.trimStart().length)), strong, toText(part.slice(part.trimEnd().length))];
  });
}

// Extracted outside Index to prevent remount on every render
const CollapsibleSection = ({
  id,
  icon: Icon,
  label,
  collapsed,
  onToggle,
  children,
}: {
  id: string;
  icon: React.ElementType;
  label: string;
  collapsed: boolean;
  onToggle: (id: string) => void;
  children: React.ReactNode;
}) => (
  <section>
    <button
      onClick={() => onToggle(id)}
      className="w-full text-[13px] font-medium mb-3 flex items-center gap-2 text-muted-foreground hover:text-foreground transition-colors"
    >
      <ChevronRight className={`w-3 h-3 transition-transform duration-200 ${collapsed ? "" : "rotate-90"}`} />
      <Icon className="w-3.5 h-3.5" />
      {label}
    </button>
    <div className={`transition-all duration-200 ${collapsed ? "hidden" : ""}`}>
      {children}
    </div>
  </section>
);

const TemplateSelector = ({
  selected,
  onSelect,
  allTemplates,
  onCreateNew,
  onEdit,
  onDelete,
}: {
  selected: TemplateStyle;
  onSelect: (t: TemplateStyle) => void;
  allTemplates: TemplateStyle[];
  onCreateNew: () => void;
  onEdit: (t: CustomTemplate) => void;
  onDelete: (id: string) => void;
}) => (
  <div className="flex gap-2.5 flex-wrap">
    {allTemplates.map((t) => {
      const isCustom = "isCustom" in t;
      return (
        <div key={t.id} className="relative group">
          <button
            onClick={() => onSelect(t)}
            className={`flex flex-col items-center gap-1.5 rounded-xl p-2 transition-all border ${
              selected.id === t.id
                ? "border-foreground/40 bg-secondary/60 shadow-sm"
                : "border-transparent hover:bg-secondary/40"
            }`}
          >
            <div
              className="w-10 h-14 rounded-lg shadow-sm border border-border/60"
              style={{ background: t.previewBg }}
            >
              <div className="mt-2.5 mx-auto w-5 h-0.5 rounded-full" style={{ background: t.previewText }} />
              <div className="mt-1 mx-auto w-6 h-0.5 rounded-full opacity-40" style={{ background: t.previewText }} />
              <div className="mt-1 mx-auto w-4 h-0.5 rounded-full opacity-40" style={{ background: t.previewText }} />
            </div>
            <span className="text-[11px] text-muted-foreground font-medium">{t.name}</span>
          </button>
          {isCustom && (
            <div className="absolute -top-1 -right-1 opacity-0 group-hover:opacity-100 flex gap-0.5 transition-opacity">
              <button
                onClick={(e) => { e.stopPropagation(); onEdit(t as CustomTemplate); }}
                className="w-5 h-5 rounded-full bg-card border border-border shadow flex items-center justify-center hover:bg-secondary"
              >
                <Pencil className="w-2.5 h-2.5" />
              </button>
              <button
                onClick={(e) => { e.stopPropagation(); onDelete(t.id); }}
                className="w-5 h-5 rounded-full bg-card border border-border shadow flex items-center justify-center hover:bg-destructive hover:text-destructive-foreground"
              >
                <Trash2 className="w-2.5 h-2.5" />
              </button>
            </div>
          )}
        </div>
      );
    })}
    <button
      onClick={onCreateNew}
      className="flex flex-col items-center gap-1.5 rounded-xl p-2 transition-all border border-dashed border-border/60 hover:bg-secondary/30"
    >
      <div className="w-10 h-14 rounded-lg border border-dashed border-border/60 flex items-center justify-center">
        <Plus className="w-4 h-4 text-muted-foreground" />
      </div>
      <span className="text-[11px] text-muted-foreground font-medium">自定义</span>
    </button>
  </div>
);

const RatioSelector = ({
  selected,
  onSelect,
}: {
  selected: AspectRatio;
  onSelect: (r: AspectRatio) => void;
}) => (
  <div className="flex gap-1.5 flex-wrap">
    {ASPECT_RATIOS.map((r) => (
      <button
        key={r.id}
        onClick={() => onSelect(r)}
        className={`px-3.5 py-1.5 rounded-full text-[13px] transition-all ${
          selected.id === r.id
            ? "bg-foreground text-background font-medium shadow-sm"
            : "bg-secondary/60 text-secondary-foreground hover:bg-secondary"
        }`}
      >
        {r.label}
      </button>
    ))}
  </div>
);

const Index = () => {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-muted-foreground text-sm">加载中...</div>
      </div>
    );
  }
  return <Editor key={user?.id ?? "local"} />;
};

const Editor = () => {
  const { user, signOut } = useAuth();
  const defaultMarkdown = getDefaultMarkdown();
  const localDrafts = useDrafts(defaultMarkdown);
  const cloudDrafts = useCloudDrafts(defaultMarkdown);
  const drafts = user ? cloudDrafts : localDrafts;
  const draftsLoaded = !user || cloudDrafts.loaded;
  const customTemplates = useCustomTemplates();
  const isMobile = useIsMobile();
  const [showDraftList, setShowDraftList] = useState(false);
  const [showTemplateEditor, setShowTemplateEditor] = useState(false);
  
  const [editingTemplate, setEditingTemplate] = useState<CustomTemplate | null>(null);
  const draftDropdownRef = useRef<HTMLDivElement>(null);
  const eyedropperFileRef = useRef<HTMLInputElement>(null);
  const eyedropperCanvasRef = useRef<HTMLCanvasElement>(null);
  const eyedropperImgRef = useRef<HTMLImageElement>(null);
  const [eyedropperImage, setEyedropperImage] = useState<string | null>(null);
  const [pickedColor, setPickedColor] = useState<string | null>(null);

  // Close draft dropdown on click outside
  useEffect(() => {
    if (!showDraftList) return;
    const handler = (e: MouseEvent) => {
      if (draftDropdownRef.current && !draftDropdownRef.current.contains(e.target as Node)) {
        setShowDraftList(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [showDraftList]);

  // Initialize: load current draft or create one
  useEffect(() => {
    if (!draftsLoaded) return;
    if (drafts.drafts.length === 0) {
      drafts.createDraft();
    } else if (!drafts.currentDraftId) {
      drafts.switchDraft(drafts.drafts[0].id);
    }
  }, [draftsLoaded]); // eslint-disable-line react-hooks/exhaustive-deps

  const currentDraft = drafts.getCurrentDraft();
  const allTemplates = [...TEMPLATES, ...customTemplates.templates];
  const history = useHistory(currentDraft?.markdown ?? defaultMarkdown);
  const markdown = history.value;
  const [template, setTemplate] = useState(() =>
    allTemplates.find((t) => t.id === currentDraft?.templateId) ?? TEMPLATES[0]
  );
  const [ratio, setRatio] = useState(() =>
    ASPECT_RATIOS.find((r) => r.id === currentDraft?.ratioId) ?? ASPECT_RATIOS[0]
  );
  const [fontSize, setFontSize] = useState(currentDraft?.fontSize ?? 15);
  const [textAlign] = useState<"justify" | "left" | "center">("justify");
  const [showEditor, setShowEditor] = useState(true);
  const [directHtml, setDirectHtml] = useState<string | null>(null);
  const { footer, updateFooter } = useDraftFooter(currentDraft?.id);
  const contentRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [isDesktop, setIsDesktop] = useState(() => window.matchMedia(DESKTOP_MEDIA_QUERY).matches);

  useEffect(() => {
    const mediaQuery = window.matchMedia(DESKTOP_MEDIA_QUERY);
    const updateLayout = () => setIsDesktop(mediaQuery.matches);
    mediaQuery.addEventListener("change", updateLayout);
    updateLayout();
    return () => mediaQuery.removeEventListener("change", updateLayout);
  }, []);

  // When switching drafts, reload state
  const [editorDraftId, setEditorDraftId] = useState(drafts.currentDraftId);
  useEffect(() => {
    if (drafts.currentDraftId && drafts.currentDraftId !== editorDraftId) {
      const d = drafts.getCurrentDraft();
      if (d) {
        history.reset(d.markdown);
        setTemplate(allTemplates.find((t) => t.id === d.templateId) ?? TEMPLATES[0]);
        setRatio(ASPECT_RATIOS.find((r) => r.id === d.ratioId) ?? ASPECT_RATIOS[0]);
        setFontSize(d.fontSize);
        setDirectHtml(null);
      }
    }
    setEditorDraftId(drafts.currentDraftId);
  }, [drafts.currentDraftId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!editorDraftId || editorDraftId !== drafts.currentDraftId || !currentDraft) return;
    if (
      currentDraft.markdown === markdown &&
      currentDraft.templateId === template.id &&
      currentDraft.ratioId === ratio.id &&
      currentDraft.fontSize === fontSize
    ) return;

    if (!user) {
      drafts.updateDraft(markdown, template.id, ratio.id, fontSize);
      return;
    }

    const timer = setTimeout(() => {
      drafts.updateDraft(markdown, template.id, ratio.id, fontSize);
    }, 500);
    return () => clearTimeout(timer);
  }, [currentDraft, drafts.currentDraftId, drafts.updateDraft, editorDraftId, markdown, template.id, ratio.id, fontSize, user]);

  const syncTextareaHeight = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${el.scrollHeight}px`;
  }, []);

  useLayoutEffect(() => {
    syncTextareaHeight();
  }, [markdown, isMobile, isDesktop, syncTextareaHeight]);

  useEffect(() => {
    window.addEventListener("resize", syncTextareaHeight);
    return () => window.removeEventListener("resize", syncTextareaHeight);
  }, [syncTextareaHeight]);

  const isLongRatio = ratio.id === "long";
  const useNotesLayout = !("isCustom" in template);
  const cardHeight = isLongRatio ? (CARD_WIDTH / 3) * 4 : (CARD_WIDTH / ratio.width) * ratio.height;

  // Preprocess: single newline → double newline for paragraph breaks
  // But preserve special markdown lines (headings, lists, blockquotes, hr, code fences)
  const preprocessMarkdown = useCallback((text: string) => {
    const lines = text.split('\n');
    const result: string[] = [];
    let inCodeBlock = false;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();

      // Track code fences
      if (trimmed.startsWith('```')) {
        inCodeBlock = !inCodeBlock;
        result.push(line);
        continue;
      }

      if (inCodeBlock) {
        result.push(line);
        continue;
      }

      result.push(line);

      // Add extra newline after non-empty lines that are followed by another non-empty line
      // Skip if current or next line is special markdown syntax
      if (i < lines.length - 1) {
        const nextLine = lines[i + 1]?.trim() ?? '';
        const isCurrentEmpty = trimmed === '';
        const isNextEmpty = nextLine === '';
        const isSpecial = (l: string) =>
          l.startsWith('#') || l.startsWith('-') || l.startsWith('*') || l.startsWith('>') ||
          l.startsWith('```') || l.match(/^\d+\./) || l === '---' || l === '***' || l === '';

        if (!isCurrentEmpty && !isNextEmpty && !isSpecial(trimmed) && !isSpecial(nextLine)) {
          result.push('');
        }
      }
    }
    return result.join('\n');
  }, []);

  const getHtml = useCallback(() => {
    if (useNotesLayout) {
      return marked.parse(markdown, { async: false, breaks: true, walkTokens: restorePunctuationBold }) as string;
    }
    const processed = preprocessMarkdown(markdown);
    return marked.parse(processed, { async: false, walkTokens: restorePunctuationBold }) as string;
  }, [markdown, preprocessMarkdown, useNotesLayout]);

  // When markdown changes from textarea, reset directHtml
  const handleMarkdownChange = useCallback(
    (newValue: string) => {
      history.push(newValue);
      setDirectHtml(null);
    },
    [history]
  );

  const toggleMarkdownBold = useCallback((textarea: HTMLTextAreaElement | null) => {
    if (!textarea) return;

    const { value, selectionStart, selectionEnd } = textarea;
    const selected = value.slice(selectionStart, selectionEnd);
    const start = selectionStart + selected.length - selected.trimStart().length;
    const end = selectionEnd - selected.length + selected.trimEnd().length;
    if (selectionStart !== selectionEnd && start >= end) return;

    const before = value.slice(0, start);
    const after = value.slice(end);
    const text = value.slice(start, end);
    const tags = ["<strong>", "</strong>"];
    const opening = before.match(/(?:<strong>|\*\*)[ \t]*$/)?.[0];
    const closing = after.match(/^[ \t]*(?:<\/strong>|\*\*)/)?.[0];
    const hasSurroundingMarkers = opening && closing && !text.includes("\n") &&
      (opening.startsWith("**") === closing.endsWith("**"));

    let newValue: string;
    let nextStart = start;
    let nextEnd: number;
    if (hasSurroundingMarkers) {
      const leadingSpace = opening.slice(opening.trimEnd().length);
      const trailingSpace = closing.slice(0, closing.length - closing.trimStart().length);
      nextStart = start - opening.length + leadingSpace.length;
      nextEnd = nextStart + text.length;
      newValue = before.slice(0, -opening.length) + leadingSpace + text + trailingSpace + after.slice(closing.length);
    } else {
      const [opening, closing] = tags;
      const formatted = text.length === 0 ? opening + closing : text.split("\n").map((line, index) => {
        const startsAtLineBoundary = index > 0 || start === 0 || before.endsWith("\n");
        const blockPrefix = startsAtLineBoundary
          ? line.match(/^(?:[ \t]*(?:#{1,6}|[-+*]|\d+[.)]|>)[ \t]+)+/)?.[0] ?? ""
          : "";
        return blockPrefix + line.slice(blockPrefix.length).replace(/\S(?:.*\S)?/u, (part) => opening + part + closing);
      }).join("\n");
      nextEnd = start + formatted.length;
      if (formatted === opening + closing || (formatted.startsWith(opening) && formatted.endsWith(closing) && !text.includes("\n"))) {
        nextStart += opening.length;
        nextEnd -= closing.length;
      }
      newValue = before + formatted + after;
    }

    handleMarkdownChange(newValue);
    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(nextStart, nextEnd);
    });
  }, [handleMarkdownChange]);

  // Convert HTML back to simple markdown
  const htmlToMarkdown = useCallback((html: string): string => {
    const div = document.createElement("div");
    div.innerHTML = html;
    const lines: string[] = [];
    const processNode = (node: Node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        return node.textContent || "";
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return "";
      const el = node as HTMLElement;
      const tag = el.tagName;
      const inner = Array.from(el.childNodes).map(processNode).join("");
      switch (tag) {
        case "H1": return `# ${inner}`;
        case "H2": return `## ${inner}`;
        case "H3": return `### ${inner}`;
        case "H4": return `#### ${inner}`;
        case "BLOCKQUOTE": return `> ${inner}`;
        case "STRONG": case "B": return `<strong>${inner}</strong>`;
        case "SPAN": {
          const { color, fontWeight } = el.style;
          const isBold = fontWeight === "bold" || fontWeight === "bolder" || Number(fontWeight) >= 600;
          const styled = color ? `<span style="color:${color.replace(/"/g, "&quot;")}">${inner}</span>` : inner;
          return isBold ? `<strong>${styled}</strong>` : styled;
        }
        case "EM": case "I": return `*${inner}*`;
        case "BR": return "\n";
        case "P": case "DIV": return inner;
        case "UL": return Array.from(el.children).map(li => `- ${processNode(li)}`).join("\n");
        case "OL": return Array.from(el.children).map((li, i) => `${i + 1}. ${processNode(li)}`).join("\n");
        case "LI": return inner;
        case "HR": return "---";
        case "CODE":
          if (el.parentElement?.tagName === "PRE") return inner;
          return `\`${inner}\``;
        case "PRE": return `\`\`\`\n${inner}\n\`\`\``;
        default: return inner;
      }
    };
    Array.from(div.childNodes).forEach((node) => {
      lines.push(processNode(node));
    });
    return lines.join("\n");
  }, []);

  // When preview is directly edited
  const handleContentChange = useCallback(() => {
    if (contentRef.current) {
      const currentHtml = contentRef.current.innerHTML;
      setDirectHtml(currentHtml);
      // Sync back to markdown
      const md = htmlToMarkdown(currentHtml);
      history.push(md);
    }
  }, [htmlToMarkdown, history]);

  // Keyboard shortcuts for undo/redo and bold
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "z") {
        if (e.shiftKey) {
          e.preventDefault();
          history.redo();
          setDirectHtml(null);
        } else {
          e.preventDefault();
          history.undo();
          setDirectHtml(null);
        }
      }
      // The Markdown input handles its own shortcut. This one is for the preview.
      const preview = contentRef.current;
      if (!e.defaultPrevented && (e.metaKey || e.ctrlKey) && e.key === "b" && preview?.contains(document.activeElement)) {
        e.preventDefault();
        document.execCommand("bold");
        handleContentChange();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [history, handleContentChange]);

  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({ editor: false, style: true, ratio: true, font: true });
  const toggleSection = (key: string) => setCollapsedSections((prev) => ({ ...prev, [key]: !prev[key] }));
  const [showSettingsSheet, setShowSettingsSheet] = useState(false);

  useEffect(() => {
    if (showSettingsSheet) {
      requestAnimationFrame(syncTextareaHeight);
    }
  }, [showSettingsSheet, syncTextareaHeight]);

  const rgbToHex = (r: number, g: number, b: number) =>
    "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");

  const handleEyedropperUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => { setEyedropperImage(reader.result as string); setPickedColor(null); };
    reader.readAsDataURL(file);
  };

  const handleEyedropperCanvasClick = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = eyedropperCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    const x = Math.floor((e.clientX - rect.left) * (canvas.width / rect.width));
    const y = Math.floor((e.clientY - rect.top) * (canvas.height / rect.height));
    const pixel = ctx.getImageData(x, y, 1, 1).data;
    const hex = rgbToHex(pixel[0], pixel[1], pixel[2]);
    setPickedColor(hex);
  }, []);

  const handleEyedropperImgLoad = useCallback(() => {
    const canvas = eyedropperCanvasRef.current;
    const img = eyedropperImgRef.current;
    if (!canvas || !img) return;
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(img, 0, 0);
  }, []);

  const renderedHtml = directHtml ?? getHtml();

  const settingsContent = (
    <div className="p-5 space-y-5">
      <CollapsibleSection id="style" icon={Eye} label="样式" collapsed={collapsedSections["style"] ?? true} onToggle={toggleSection}>
        <TemplateSelector
          selected={template}
          onSelect={(t) => {
            setTemplate(t);
            if ("isCustom" in t) {
              setFontSize((t as CustomTemplate).defaultFontSize);
            }
          }}
          allTemplates={allTemplates}
          onCreateNew={() => { setEditingTemplate(null); setShowTemplateEditor(true); }}
          onEdit={(t) => { setEditingTemplate(t); setShowTemplateEditor(true); }}
          onDelete={(id) => {
            customTemplates.deleteTemplate(id);
            if (template.id === id) setTemplate(TEMPLATES[0]);
          }}
        />
      </CollapsibleSection>

      <CollapsibleSection id="ratio" icon={Ratio} label="比例" collapsed={collapsedSections["ratio"] ?? true} onToggle={toggleSection}>
        <RatioSelector selected={ratio} onSelect={setRatio} />
      </CollapsibleSection>

      <CollapsibleSection id="font" icon={Type} label={`字号 · ${fontSize}px`} collapsed={collapsedSections["font"] ?? true} onToggle={toggleSection}>
        <input
          type="range"
          min={12}
          max={24}
          value={fontSize}
          onChange={(e) => setFontSize(Number(e.target.value))}
          className="w-full accent-foreground h-1 appearance-none bg-border rounded-full [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-foreground [&::-webkit-slider-thumb]:cursor-pointer"
        />
      </CollapsibleSection>

      <CollapsibleSection id="footer" icon={Edit3} label="页脚" collapsed={collapsedSections["footer"] ?? true} onToggle={toggleSection}>
        <div className="space-y-3">
          <label className="flex items-center gap-2 text-[13px] text-foreground cursor-pointer">
            <input
              type="checkbox"
              checked={footer.enabled}
              disabled={!currentDraft}
              onChange={(e) => updateFooter({ enabled: e.target.checked })}
              className="accent-foreground"
            />
            显示页脚
          </label>
          {footer.enabled && currentDraft && (
            <>
              <input
                type="text"
                value={footer.text}
                onChange={(e) => updateFooter({ text: e.target.value })}
                className="w-full bg-background border border-border/60 rounded-lg px-3 py-1.5 text-[13px] focus:outline-none focus:ring-1 focus:ring-foreground/20"
                placeholder="页脚文本"
              />
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={footer.color}
                  onChange={(e) => updateFooter({ color: e.target.value })}
                  className="w-7 h-7 rounded border border-border/60 cursor-pointer bg-transparent p-0"
                />
                <input
                  type="text"
                  value={footer.color}
                  onChange={(e) => updateFooter({ color: e.target.value })}
                  className="flex-1 bg-background border border-border/60 rounded-lg px-3 py-1.5 text-[13px] font-mono focus:outline-none focus:ring-1 focus:ring-foreground/20"
                />
              </div>
            </>
          )}
        </div>
      </CollapsibleSection>
    </div>
  );


  const editorContent = (
    <div className="border-t border-border/60">
      <div className="p-5 space-y-4">
        <CollapsibleSection id="editor" icon={Edit3} label="编辑" collapsed={collapsedSections["editor"] ?? false} onToggle={toggleSection}>
          <div className="flex items-center justify-end gap-0.5 mb-2">
            <button
              onClick={() => { history.undo(); setDirectHtml(null); }}
              disabled={!history.canUndo}
              className="w-7 h-7 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary/60 transition-colors disabled:opacity-25 disabled:cursor-not-allowed"
              title="撤销 (Ctrl+Z)"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => { history.redo(); setDirectHtml(null); }}
              disabled={!history.canRedo}
              className="w-7 h-7 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary/60 transition-colors disabled:opacity-25 disabled:cursor-not-allowed"
              title="重做 (Ctrl+Shift+Z)"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          </div>
          <FormatToolbar
            textareaRef={textareaRef}
            markdown={markdown}
            onChange={handleMarkdownChange}
            onBold={() => toggleMarkdownBold(textareaRef.current)}
          />
          <div className="mt-3">
          <textarea
            ref={textareaRef}
            rows={1}
            value={markdown}
            onChange={(e) => {
              handleMarkdownChange(e.target.value);
            }}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "b") {
                e.preventDefault();
                toggleMarkdownBold(e.currentTarget);
              }
            }}
            onInput={syncTextareaHeight}
            className="w-full bg-background border border-border/60 rounded-xl p-4 text-[15px] leading-relaxed font-sans resize-none focus:outline-none focus:ring-2 focus:ring-foreground/10 focus:border-foreground/20 text-foreground placeholder:text-muted-foreground/60 transition-all overflow-hidden"
            placeholder="在此输入内容，直接换行即可分段..."
          />
          </div>
        </CollapsibleSection>
      </div>
    </div>
  );




  const mobileColorPicker = (
    <div className="border-t border-border/60 p-5 space-y-4">
      <CollapsibleSection id="colors" icon={Palette} label="文字颜色" collapsed={collapsedSections["colors"] ?? false} onToggle={toggleSection}>
        <div className="space-y-3">
          {Object.entries(COLOR_PALETTE).map(([group, colors]) => (
            <div key={group}>
              <p className="text-[11px] text-muted-foreground mb-1.5">{group}</p>
              <div className="overflow-x-auto pb-1.5 scrollbar-hide" style={{ maxWidth: 'calc(4.5 * 36px)' }}>
                <div className="flex gap-2 w-max">
                  {colors.map((c) => (
                    <button
                      key={c.color}
                      onClick={() => {
                        document.execCommand("foreColor", false, c.color);
                        handleContentChange();
                      }}
                      className="w-7 h-7 shrink-0 rounded-full border border-border/60 hover:scale-110 transition-transform"
                      style={{ backgroundColor: c.color }}
                      title={c.label}
                    />
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      </CollapsibleSection>

      {/* Eyedropper - upload image to pick color */}
      <CollapsibleSection id="eyedropper" icon={Pipette} label="吸管取色" collapsed={collapsedSections["eyedropper"] ?? true} onToggle={toggleSection}>
        <div className="space-y-3">
          <input ref={eyedropperFileRef} type="file" accept="image/*" className="hidden" onChange={handleEyedropperUpload} />
          <button
            onClick={() => eyedropperFileRef.current?.click()}
            className="w-full flex items-center justify-center gap-2 bg-secondary/60 text-secondary-foreground px-4 py-2.5 rounded-xl text-[13px] font-medium hover:bg-secondary transition-colors"
          >
            <Upload className="w-4 h-4" />
            上传图片取色
          </button>

          {eyedropperImage && (
            <div className="space-y-2">
              <div className="relative rounded-lg overflow-hidden border border-border/60">
                <img
                  ref={eyedropperImgRef}
                  src={eyedropperImage}
                  alt="取色图片"
                  className="hidden"
                  onLoad={handleEyedropperImgLoad}
                  crossOrigin="anonymous"
                />
                <canvas
                  ref={eyedropperCanvasRef}
                  onClick={handleEyedropperCanvasClick}
                  className="w-full cursor-crosshair"
                  style={{ imageRendering: "auto" }}
                />
              </div>
              {pickedColor && (
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg border border-border/60" style={{ backgroundColor: pickedColor }} />
                  <span className="text-[13px] font-mono text-muted-foreground">{pickedColor}</span>
                  <button
                    onClick={() => {
                      document.execCommand("foreColor", false, pickedColor);
                      handleContentChange();
                    }}
                    className="ml-auto px-3 py-1.5 rounded-lg bg-foreground/90 text-background text-[12px] font-medium hover:bg-foreground transition-colors"
                  >
                    应用颜色
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </CollapsibleSection>
    </div>
  );

  const desktopColorPicker = (
    <div className="border-t border-border/60 p-5 space-y-4">
      <CollapsibleSection id="colors" icon={Palette} label="文字颜色" collapsed={collapsedSections["colors"] ?? true} onToggle={toggleSection}>
        <div className="space-y-3">
          {Object.entries(COLOR_PALETTE).map(([group, colors]) => (
            <div key={group}>
              <p className="text-[11px] text-muted-foreground mb-1.5">{group}</p>
              <div className="flex gap-2 flex-wrap pb-1">
                {colors.map((c) => (
                  <button
                    key={c.color}
                    onClick={() => {
                      document.execCommand("foreColor", false, c.color);
                      handleContentChange();
                    }}
                    className="w-7 h-7 shrink-0 rounded-full border border-border/60 hover:scale-110 transition-transform"
                    style={{ backgroundColor: c.color }}
                    title={c.label}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      </CollapsibleSection>

      {/* Eyedropper */}
      <CollapsibleSection id="eyedropper" icon={Pipette} label="吸管取色" collapsed={collapsedSections["eyedropper"] ?? true} onToggle={toggleSection}>
        <div className="space-y-3">
          <input ref={eyedropperFileRef} type="file" accept="image/*" className="hidden" onChange={handleEyedropperUpload} />
          <button
            onClick={() => eyedropperFileRef.current?.click()}
            className="w-full flex items-center justify-center gap-2 bg-secondary/60 text-secondary-foreground px-4 py-2.5 rounded-xl text-[13px] font-medium hover:bg-secondary transition-colors"
          >
            <Upload className="w-4 h-4" />
            上传图片取色
          </button>
          {eyedropperImage && (
            <div className="space-y-2">
              <div className="relative rounded-lg overflow-hidden border border-border/60">
                <img ref={eyedropperImgRef} src={eyedropperImage} alt="取色图片" className="hidden" onLoad={handleEyedropperImgLoad} crossOrigin="anonymous" />
                <canvas ref={eyedropperCanvasRef} onClick={handleEyedropperCanvasClick} className="w-full cursor-crosshair" style={{ imageRendering: "auto" }} />
              </div>
              {pickedColor && (
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg border border-border/60" style={{ backgroundColor: pickedColor }} />
                  <span className="text-[13px] font-mono text-muted-foreground">{pickedColor}</span>
                  <button
                    onClick={() => { document.execCommand("foreColor", false, pickedColor); handleContentChange(); }}
                    className="ml-auto px-3 py-1.5 rounded-lg bg-foreground/90 text-background text-[12px] font-medium hover:bg-foreground transition-colors"
                  >
                    应用颜色
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </CollapsibleSection>
    </div>
  );

  const sidebarContent = (
    <>
      {settingsContent}
      {editorContent}
      {desktopColorPicker}
    </>
  );

  const mobileScale = isMobile ? Math.min(1, (window.innerWidth - 48) / CARD_WIDTH) : 1;

  const previewContent = (
    <div ref={previewRef} className="h-full overflow-y-auto overscroll-contain flex flex-col items-center bg-background/80 relative">
      {/* Fixed toolbar above preview - stays at top of scroll container */}
      <div className="sticky top-0 z-10 w-full bg-background/95 backdrop-blur-sm py-2 px-4 lg:px-10 flex justify-center">
        <div className="w-full max-w-lg">
          <FloatingToolbar
            containerRef={contentRef}
            onContentChange={handleContentChange}
          />
        </div>
      </div>
      <div className="px-4 lg:px-10 w-full flex flex-col items-center">
      <p className="text-[11px] text-muted-foreground/70 text-center font-medium tracking-wide mb-4 mt-2">
        {isLongRatio ? `${ratio.label} · ${CARD_WIDTH}×自适应` : `${ratio.label} · ${CARD_WIDTH}×${Math.round(cardHeight)}`}
        <span className="ml-2 hidden sm:inline">选中文字使用上方工具栏</span>
      </p>
      <div style={isMobile ? { transform: `scale(${mobileScale})`, transformOrigin: 'top center' } : undefined}>
        <PaginatedPreview
          html={renderedHtml}
          cardWidth={CARD_WIDTH}
          cardHeight={cardHeight}
          fontSize={fontSize}
          textAlign={textAlign}
          templateClassName={template.className}
          templateBackground={template.background}
          useNotesLayout={useNotesLayout}
          onContentChange={handleContentChange}
          contentRef={contentRef}
          directHtml={directHtml}
          markdown={markdown}
          footerEnabled={footer.enabled}
          footerText={footer.text}
          footerColor={footer.color}
          disablePagination={isLongRatio}
        />
      </div>
      </div>
    </div>
  );

  // Generate dynamic CSS for custom templates
  const customTemplateStyles = customTemplates.templates.map((ct) => `
    .${ct.className} { background: ${ct.background}; color: ${ct.textColor}; }
    .${ct.className} .markdown-body h1, .${ct.className} .markdown-body h2 { color: ${ct.headingColor}; }
  `).join("\n");

  return (
    <div className="h-screen bg-background flex flex-col overflow-hidden">
      <style>{customTemplateStyles}</style>
      <TemplateEditor
        open={showTemplateEditor}
        onClose={() => { setShowTemplateEditor(false); setEditingTemplate(null); }}
        onSave={(t) => {
          customTemplates.addTemplate(t);
          setTemplate(t);
          setFontSize(t.defaultFontSize);
        }}
        onUpdate={(id, updates) => {
          customTemplates.updateTemplate(id, updates);
          if (template.id === id) {
            setTemplate({ ...template, ...updates });
          }
        }}
        editingTemplate={editingTemplate}
      />
      {/* Header */}
      <header className="sticky top-0 border-b border-border/50 bg-card/95 backdrop-blur-xl px-3 sm:px-5 py-2.5 flex items-center justify-between shrink-0 z-[200]">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1 mr-2">
          {/* Menu button - opens settings sheet */}
          <Sheet open={showSettingsSheet} onOpenChange={setShowSettingsSheet}>
            <SheetTrigger asChild>
              <button className="lg:hidden w-8 h-8 rounded-lg flex items-center justify-center hover:bg-secondary/60 transition-colors">
                <Menu className="w-4.5 h-4.5 text-foreground/80" />
              </button>
            </SheetTrigger>
            <SheetContent side="left" className="w-[220px] max-w-[62vw] p-0 overflow-y-auto overscroll-contain sm:w-[240px] sm:max-w-[55vw]">
              <div className="pt-12">
                {settingsContent}
                {mobileColorPicker}
              </div>
            </SheetContent>
          </Sheet>
          <img src={momoLogo} alt="Momo Editor" className="w-7 h-7 rounded-lg object-cover" />
          <h1 className="text-[15px] font-semibold tracking-tight hidden sm:block text-foreground/90">Momo Editor</h1>
          {/* Draft selector */}
          <div className="relative min-w-0 max-w-[200px] sm:max-w-[300px]" ref={draftDropdownRef}>
            <button
              onClick={() => setShowDraftList(!showDraftList)}
              className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-secondary/50 text-[13px] hover:bg-secondary/80 transition-colors w-full"
            >
              <FileText className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate">{currentDraft?.title ?? "未命名"}</span>
              <ChevronDown className="w-3 h-3 shrink-0 text-muted-foreground" />
            </button>
            {showDraftList && (
              <div className="absolute top-full left-0 mt-1.5 w-72 bg-card/95 backdrop-blur-xl border border-border/60 rounded-xl shadow-lg shadow-black/5 z-[100] max-h-80 overflow-y-auto">
                <div className="p-1.5 border-b border-border/40">
                  <button
                    onClick={() => {
                      drafts.createDraft();
                      setShowDraftList(false);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-[13px] hover:bg-secondary/60 transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    新建草稿
                  </button>
                </div>
                <div className="p-1">
                  {drafts.drafts.map((d) => (
                    <div
                      key={d.id}
                      className={`flex items-center gap-2 px-3 py-2 rounded-lg text-[13px] cursor-pointer group transition-colors ${
                        d.id === drafts.currentDraftId ? "bg-secondary/60 font-medium" : "hover:bg-secondary/40"
                      }`}
                      onClick={() => {
                        drafts.switchDraft(d.id);
                        setShowDraftList(false);
                      }}
                    >
                      <FileText className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />
                      <div className="flex-1 min-w-0">
                        <div className="truncate">{d.title}</div>
                        <div className="text-[10px] text-muted-foreground/70">
                          {new Date(d.updatedAt).toLocaleDateString("zh-CN", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                        </div>
                      </div>
                      {drafts.drafts.length > 1 && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            drafts.deleteDraft(d.id);
                          }}
                          className="opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-destructive transition-all"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <ImageExport previewRef={previewRef} />
          {user ? (
            <button
              onClick={signOut}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary/60 transition-colors"
              aria-label="退出登录"
              title="退出登录"
            >
              <LogOut className="w-4 h-4" />
            </button>
          ) : (
            <Link
              to="/auth"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary/60 transition-colors"
              aria-label="登录 · 当前草稿保存在此浏览器"
              title="登录 · 当前草稿保存在此浏览器"
            >
              <LogIn className="w-4 h-4" />
            </Link>
          )}
        </div>
      </header>

      {isDesktop ? (
        <div className="flex-1 flex overflow-hidden">
          <ResizablePanelGroup direction="horizontal">
            <ResizablePanel defaultSize={30} minSize={20} maxSize={50} className="!overflow-hidden">
              <aside className="h-full overflow-y-auto overscroll-contain bg-card/60">
                {sidebarContent}
              </aside>
            </ResizablePanel>
            <ResizableHandle withHandle />
            <ResizablePanel defaultSize={70} className="!overflow-hidden">
              {previewContent}
            </ResizablePanel>
          </ResizablePanelGroup>
        </div>
      ) : (
        <div className="flex-1 flex flex-col overflow-hidden">
          <div className="flex-1 overflow-y-auto overscroll-contain">
            {previewContent}
            {/* Tablet: show editor below preview */}
            <div className="hidden md:block">
              {editorContent}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Index;
