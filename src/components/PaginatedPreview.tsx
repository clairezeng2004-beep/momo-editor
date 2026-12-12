import { useRef, useEffect, useLayoutEffect, useState, useCallback } from "react";

interface PaginatedPreviewProps {
  html: string;
  cardWidth: number;
  cardHeight: number;
  fontSize: number;
  textAlign: string;
  templateClassName: string;
  templateBackground: string;
  useNotesLayout: boolean;
  onContentChange: () => void;
  contentRef: React.RefObject<HTMLDivElement>;
  directHtml: string | null;
  markdown: string;
  footerEnabled?: boolean;
  footerText?: string;
  footerColor?: string;
  disablePagination?: boolean;
}

interface PaginationState {
  offsets: number[];
  heights: number[];
}

const FOOTER_HEIGHT = 28;
const DEFAULT_LINE_HEIGHT = 2;
const APPLE_NOTES_LINE_HEIGHT = 1.85;
const PAGE_EPSILON = 1;
const CLIP_SAFETY_MARGIN = 2;
const HORIZONTAL_SAFE_GUTTER = 4;

const getContentRects = (container: HTMLDivElement) => {
  const containerRect = container.getBoundingClientRect();
  const rects: Array<{ top: number; bottom: number }> = [];

  // 1. Collect text line rects
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node.textContent?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT,
  });

  while (walker.nextNode()) {
    const textNode = walker.currentNode;
    const range = document.createRange();
    range.selectNodeContents(textNode);

    for (const rect of Array.from(range.getClientRects())) {
      const top = rect.top - containerRect.top;
      const bottom = rect.bottom - containerRect.top;

      if (bottom - top > 1) {
        rects.push({ top, bottom });
      }
    }
  }

  // 2. Also collect rects from non-text block elements (hr, img, canvas, svg, etc.)
  const blockEls = container.querySelectorAll("hr, img, canvas, svg, video, iframe");
  for (const el of Array.from(blockEls)) {
    const elRect = el.getBoundingClientRect();
    const top = elRect.top - containerRect.top;
    const bottom = elRect.bottom - containerRect.top;
    const style = window.getComputedStyle(el);
    const marginTop = parseFloat(style.marginTop) || 0;
    const marginBottom = parseFloat(style.marginBottom) || 0;
    if (bottom - top > 0) {
      rects.push({ top: top - marginTop, bottom: bottom + marginBottom });
    }
  }

  rects.sort((a, b) => a.top - b.top || a.bottom - b.bottom);

  return rects.reduce<Array<{ top: number; bottom: number }>>((lines, rect) => {
    const last = lines[lines.length - 1];

    // Merge by vertical overlap / near-overlap, not exact top/bottom.
    // This prevents the same visual line from being split into multiple entries
    // when it contains bold/italic spans with slightly different metrics.
    if (!last) {
      lines.push({ top: rect.top, bottom: rect.bottom });
      return lines;
    }

    const overlap = Math.min(rect.bottom, last.bottom) - rect.top;
    const substantiallyOverlaps = overlap >= Math.min(rect.bottom - rect.top, last.bottom - last.top) / 2;
    const isNearSameLine = Math.abs(rect.top - last.top) <= 6;

    if (substantiallyOverlaps || isNearSameLine) {
      last.top = Math.min(last.top, rect.top);
      last.bottom = Math.max(last.bottom, rect.bottom);
    } else {
      lines.push({ top: rect.top, bottom: rect.bottom });
    }

    return lines;
  }, []);
};

const PaginatedPreview = ({
  html,
  cardWidth,
  cardHeight,
  fontSize,
  textAlign,
  templateClassName,
  templateBackground,
  useNotesLayout,
  onContentChange,
  contentRef,
  directHtml,
  markdown,
  footerEnabled = true,
  footerText = "@热可可",
  footerColor = "#C8A951",
  disablePagination = false,
}: PaginatedPreviewProps) => {
  const measureRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<(HTMLDivElement | null)[]>([]);
  const editableRef = useRef<HTMLDivElement>(null);
  const [pagination, setPagination] = useState<PaginationState>({ offsets: [0], heights: [1] });
  const isEditingRef = useRef(false);

  const cardClassName = useNotesLayout ? `${templateClassName} notes-card-layout` : templateClassName;
  const lineHeightRatio = useNotesLayout ? APPLE_NOTES_LINE_HEIGHT : DEFAULT_LINE_HEIGHT;
  const lineHeight = fontSize * lineHeightRatio;
  const padding = useNotesLayout
    ? { x: fontSize * 1.35, top: fontSize * 1.45, bottom: fontSize }
    : { x: fontSize * 1.6, top: fontSize * 1.8, bottom: fontSize * 1.8 };
  const cardPadding = `${padding.top}px ${padding.x}px ${padding.bottom}px`;
  const footerHeight = footerEnabled ? (useNotesLayout ? 16 : FOOTER_HEIGHT) : 0;
  const footerGap = footerEnabled && useNotesLayout ? 4 : 0;
  const verticalPadding = padding.top + padding.bottom;
  const rawContentHeight = cardHeight - verticalPadding - footerHeight - footerGap;
  const contentAreaHeight = Math.max(lineHeight, Math.floor(rawContentHeight));
  const contentTextStyle: React.CSSProperties = {
    width: "100%",
    maxWidth: "100%",
    paddingRight: `${HORIZONTAL_SAFE_GUTTER}px`,
    fontSize: `${fontSize}px`,
    lineHeight: lineHeightRatio,
    textAlign: textAlign as React.CSSProperties["textAlign"],
    fontFamily: '"Noto Sans SC", system-ui, -apple-system, sans-serif',
    whiteSpace: "normal",
    wordBreak: "normal",
    overflowWrap: "anywhere",
    overflowX: "hidden",
    display: "flow-root",
    boxSizing: "border-box",
  };

  const paginate = useCallback(() => {
    const container = measureRef.current;
    if (!container) return;

    const totalH = Math.ceil(container.scrollHeight);
    if (totalH <= 0) {
      setPagination({ offsets: [0], heights: [contentAreaHeight] });
      return;
    }

    if (disablePagination) {
      setPagination({ offsets: [0], heights: [Math.max(lineHeight, totalH)] });
      return;
    }

    const lines = getContentRects(container)
      .map((line) => ({
        top: Math.max(0, Math.floor(line.top)),
        bottom: Math.max(0, Math.ceil(line.bottom)),
      }))
      .filter((line) => line.bottom > line.top)
      .sort((a, b) => a.top - b.top || a.bottom - b.bottom);

    if (lines.length === 0) {
      const pageCount = Math.max(1, Math.ceil(totalH / contentAreaHeight));
      setPagination({
        offsets: Array.from({ length: pageCount }, (_, i) => i * contentAreaHeight),
        heights: Array.from({ length: pageCount }, (_, i) =>
          i === pageCount - 1
            ? Math.max(lineHeight, Math.min(contentAreaHeight, totalH - i * contentAreaHeight))
            : contentAreaHeight
        ),
      });
      return;
    }

    const offsets: number[] = [];
    const heights: number[] = [];
    let pageStart = 0;
    let index = 0;

    while (pageStart < totalH - PAGE_EPSILON) {
      // Skip lines already fully above this page
      while (index < lines.length && lines[index].bottom <= pageStart + PAGE_EPSILON) {
        index += 1;
      }

      // No more content lines — don't create an empty trailing page
      if (index >= lines.length) break;

      offsets.push(pageStart);

      let lastFittingBottom = pageStart;
      let cursor = index;
      let firstNonFittingTop = -1;

      while (cursor < lines.length) {
        const line = lines[cursor];

        // Skip lines that start before/at current page start (already consumed)
        if (line.top < pageStart + PAGE_EPSILON) {
          lastFittingBottom = Math.max(lastFittingBottom, line.bottom);
          cursor += 1;
          continue;
        }

        // Check if this line fits entirely within the content area
        // Use a stricter threshold (subtract safety margin) to account for
        // measurement drift between the offscreen container and display containers
        if (line.bottom - pageStart <= contentAreaHeight - CLIP_SAFETY_MARGIN + PAGE_EPSILON) {
          lastFittingBottom = Math.max(lastFittingBottom, line.bottom);
          cursor += 1;
          continue;
        }

        // This line doesn't fit — next page should start before its TOP
        // to ensure it's fully visible even with rendering drift
        firstNonFittingTop = line.top;
        break;
      }

      if (firstNonFittingTop > pageStart + PAGE_EPSILON) {
        // Clip this page at the non-fitting line's top minus safety margin
        const safeBreak = Math.max(pageStart + lineHeight, firstNonFittingTop - CLIP_SAFETY_MARGIN);
        heights.push(Math.max(lineHeight, safeBreak - pageStart));
        pageStart = safeBreak;
      } else if (lastFittingBottom > pageStart + PAGE_EPSILON) {
        // All remaining lines fit, or we reached the end
        const clampedEnd = Math.min(totalH, lastFittingBottom);
        heights.push(Math.max(lineHeight, clampedEnd - pageStart));
        if (clampedEnd >= totalH - PAGE_EPSILON) break;
        pageStart = clampedEnd;
      } else {
        // No lines found — advance by contentAreaHeight
        const clampedEnd = Math.min(totalH, pageStart + contentAreaHeight);
        heights.push(Math.max(lineHeight, clampedEnd - pageStart));
        if (clampedEnd >= totalH - PAGE_EPSILON) break;
        pageStart = clampedEnd;
      }

      index = cursor;
    }

    setPagination({ offsets, heights });
  }, [contentAreaHeight, disablePagination, lineHeight]);

  useLayoutEffect(() => {
    const container = measureRef.current;
    if (!container) return;

    // Measure after the HTML is committed. Late assets can move line breaks
    // after this first measurement, even when the draft itself is unchanged.
    paginate();

    let frame: number | undefined;
    const schedulePagination = () => {
      if (frame !== undefined) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        paginate();
      });
    };

    const observer = new ResizeObserver(schedulePagination);
    observer.observe(container);
    container.addEventListener("load", schedulePagination, true);
    container.addEventListener("error", schedulePagination, true);
    document.fonts.addEventListener("loadingdone", schedulePagination);
    document.fonts.addEventListener("loadingerror", schedulePagination);

    return () => {
      observer.disconnect();
      container.removeEventListener("load", schedulePagination, true);
      container.removeEventListener("error", schedulePagination, true);
      document.fonts.removeEventListener("loadingdone", schedulePagination);
      document.fonts.removeEventListener("loadingerror", schedulePagination);
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [html, paginate, fontSize, cardWidth, cardHeight, textAlign, footerEnabled, disablePagination, cardClassName]);

  useEffect(() => {
    if (editableRef.current && contentRef) {
      (contentRef as React.MutableRefObject<HTMLDivElement | null>).current = editableRef.current;
    }
  });

  useEffect(() => {
    if (editableRef.current && !isEditingRef.current) {
      editableRef.current.innerHTML = html;
    }
  }, [html]);

  const handleInput = useCallback(() => {
    isEditingRef.current = true;
    onContentChange();
    requestAnimationFrame(() => {
      isEditingRef.current = false;
    });
  }, [onContentChange]);

  const handleFocus = useCallback(() => {
    isEditingRef.current = true;
  }, []);

  const handleBlur = useCallback(() => {
    isEditingRef.current = false;
  }, []);

  void directHtml;
  void markdown;

  return (
    <>
      {/* Measurement container: mirrors display card hierarchy for accurate line measurement */}
      <div
        className={cardClassName}
        style={{
          position: "absolute",
          top: 0,
          left: -99999,
          visibility: "hidden",
          width: cardWidth,
          padding: cardPadding,
          boxSizing: "border-box",
          fontFamily: '"Noto Sans SC", system-ui, -apple-system, sans-serif',
          fontSize: `${fontSize}px`,
          lineHeight: lineHeightRatio,
          textAlign: textAlign as React.CSSProperties["textAlign"],
          pointerEvents: "none",
          background: templateBackground,
        }}
      >
        <div
          ref={measureRef}
          className="markdown-body"
          style={{
            ...contentTextStyle,
          }}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      </div>

      <div className="flex flex-col items-center gap-6">
        {pagination.offsets.map((pageOffset, idx) => {
          const pageHeight = pagination.heights[idx] ?? contentAreaHeight;
          const totalPages = pagination.offsets.length;
          // Use the exact slice height for this page to prevent overlap/duplication
          const nextOffset = idx < totalPages - 1 ? pagination.offsets[idx + 1] : pageOffset + pageHeight;
          const sliceHeight = Math.min(contentAreaHeight, nextOffset - pageOffset);
          const renderedContentHeight = disablePagination ? pageHeight : Math.max(lineHeight, sliceHeight);
          const renderedCardHeight = disablePagination
            ? pageHeight + verticalPadding + footerHeight + footerGap
            : cardHeight;

          return (
            <div key={idx} className="flex flex-col items-center gap-1">
              {totalPages > 1 && (
                <p className="text-[10px] text-muted-foreground">
                  {idx + 1} / {totalPages}
                </p>
              )}
              <div
                ref={(el) => {
                  cardRefs.current[idx] = el;
                }}
                className={`${cardClassName} shadow-2xl relative`}
                data-page-index={idx}
                style={{
                  width: cardWidth,
                  height: renderedCardHeight,
                  fontFamily: '"Noto Sans SC", system-ui, -apple-system, sans-serif',
                  fontSize: `${fontSize}px`,
                  lineHeight: lineHeightRatio,
                  padding: cardPadding,
                  borderRadius: 0,
                  boxSizing: "border-box",
                  textAlign: textAlign as React.CSSProperties["textAlign"],
                  overflow: "hidden",
                  display: "flex",
                  flexDirection: "column",
                  background: templateBackground,
                  wordBreak: "break-word",
                  overflowWrap: "break-word",
                }}
              >
                <div
                  style={{
                    height: renderedContentHeight,
                    position: "relative",
                    flexShrink: 0,
                  }}
                >
                  <div
                    style={{
                      height: renderedContentHeight,
                      overflow: "hidden",
                      position: "relative",
                      isolation: "isolate",
                    }}
                  >
                      {idx === 0 ? (
                        <div
                          ref={editableRef}
                          className="markdown-body"
                          contentEditable
                          suppressContentEditableWarning
                          onInput={handleInput}
                          onFocus={handleFocus}
                          onBlur={handleBlur}
                          onWheel={(e) => e.stopPropagation()}
                          style={{
                            position: "absolute",
                            top: 0,
                            left: 0,
                            transform: `translateY(-${pageOffset}px)`,
                            transformOrigin: "top left",
                            outline: "none",
                            cursor: "text",
                            ...contentTextStyle,
                          }}
                        />
                      ) : (
                        <div
                          className="markdown-body"
                          dangerouslySetInnerHTML={{ __html: html }}
                          onWheel={(e) => e.stopPropagation()}
                          style={{
                            position: "absolute",
                            top: 0,
                            left: 0,
                            transform: `translateY(-${pageOffset}px)`,
                            transformOrigin: "top left",
                            pointerEvents: "none",
                            ...contentTextStyle,
                          }}
                        />
                      )}
                  </div>
                </div>
                {footerEnabled && (
                  <div
                    style={{
                      position: "absolute",
                      bottom: padding.bottom,
                      left: padding.x,
                      right: padding.x,
                      height: footerHeight,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      fontSize: "10px",
                      color: footerColor,
                      letterSpacing: "0.02em",
                    }}
                  >
                    <span style={{ opacity: 0.85 }}>{footerText}</span>
                    {totalPages > 1 && (
                      <span style={{ opacity: 0.7 }}>
                        {idx + 1}/{totalPages}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
};

export default PaginatedPreview;
