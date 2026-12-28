import { MaterialIcons } from "@expo/vector-icons";
import { useMemo, useRef, useState, type ComponentRef } from "react";
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type LayoutChangeEvent,
} from "react-native";
import Svg, {
  Circle,
  Defs,
  G,
  Image as SvgImage,
  Line,
  Path,
  Pattern,
  Polygon,
  Rect,
  Text as SvgText,
} from "react-native-svg";

import { resolveAttachmentHref } from "@/lib/uploads";
import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  computeWhiteboardElements,
  pointsToSvgPath,
  QUICK_MATH_EQUATIONS,
  WHITEBOARD_COLORS,
  WHITEBOARD_STROKE_WIDTHS,
  type BoardBackgroundType,
  type BoardPoint,
  type RenderedBoardElement,
  type WhiteboardOpPayload,
  type WhiteboardOpRecord,
  type WhiteboardOpType,
  type WhiteboardTool,
} from "@/shared/live-classroom";

const navy = "#102A5C";
const sky = "#102A5C";
const gold = "#C69214";
const ink = "#121C2D";
const muted = "#4A586E";
const danger = "#B42318";

function genOpId(): string {
  return `op_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function hitTestElement(el: RenderedBoardElement, x: number, y: number): boolean {
  const pad = Math.max(18, el.strokeWidth + 12);
  if (el.points.length > 0) {
    for (const [px, py] of el.points) {
      if (Math.hypot(px - x, py - y) <= pad) return true;
    }
    return false;
  }
  const minX = Math.min(el.x1, el.x2 || el.x1) - pad;
  const maxX = Math.max(el.x1, el.x2 || el.x1 + 120) + pad;
  const minY = Math.min(el.y1, el.y2 || el.y1) - pad;
  const maxY = Math.max(el.y1, el.y2 || el.y1 + 36) + pad;
  return x >= minX && x <= maxX && y >= minY && y <= maxY;
}

export type SmartWhiteboardCanvasProps = {
  canDraw: boolean;
  isHost: boolean;
  activePageIndex: number;
  pageCount: number;
  backgroundType: BoardBackgroundType;
  backgroundUrl: string | null;
  pdfPageNumber?: number;
  sessionTitle?: string;
  remotePointer?: { x: number; y: number; active: boolean; senderName?: string } | null;
  ops: WhiteboardOpRecord[];
  onEmitOp: (opId: string, opType: WhiteboardOpType, payload: WhiteboardOpPayload) => void;
  onEmitPointer?: (x: number, y: number, active: boolean) => void;
  onSwitchPage: (pageIndex: number) => void;
  onAddPage: (bgType: BoardBackgroundType) => void;
  compact?: boolean;
};

const TOOL_BUTTONS: { id: WhiteboardTool; icon: keyof typeof MaterialIcons.glyphMap; label: string }[] = [
  { id: "pen", icon: "edit", label: "قلم" },
  { id: "highlighter", icon: "border-color", label: "تحديد" },
  { id: "pointer", icon: "my-location", label: "مؤشر المعلم" },
  { id: "eraser", icon: "auto-fix-normal", label: "ممحاة" },
  { id: "select", icon: "open-with", label: "تحريك عنصر" },
  { id: "line", icon: "show-chart", label: "خط" },
  { id: "rect", icon: "crop-square", label: "مستطيل" },
  { id: "circle", icon: "radio-button-unchecked", label: "دائرة" },
  { id: "triangle", icon: "change-history", label: "مثلث" },
  { id: "arrow", icon: "trending-flat", label: "سهم" },
  { id: "text", icon: "text-fields", label: "نص" },
  { id: "equation", icon: "functions", label: "معادلة" },
  { id: "image", icon: "add-photo-alternate", label: "صورة" },
  { id: "pan", icon: "pan-tool", label: "سحب اللوحة" },
];

export function SmartWhiteboardCanvas({
  canDraw,
  isHost,
  activePageIndex,
  pageCount,
  backgroundType,
  backgroundUrl,
  pdfPageNumber = 1,
  sessionTitle = "السبورة الذكية",
  remotePointer = null,
  ops,
  onEmitOp,
  onEmitPointer,
  onSwitchPage,
  onAddPage,
  compact = false,
}: SmartWhiteboardCanvasProps) {
  const [tool, setTool] = useState<WhiteboardTool>("pen");
  const [color, setColor] = useState<string>(WHITEBOARD_COLORS[0]);
  const [strokeWidth, setStrokeWidth] = useState<number>(4);
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number }>({ w: 800, h: 480 });

  // معاينة الرسم الحي وبث الضربات المتدرج أثناء السحب (كل 120ms)
  const [draftPoints, setDraftPoints] = useState<BoardPoint[]>([]);
  const [activeDraftOpId, setActiveDraftOpId] = useState<string | null>(null);
  const [draftShape, setDraftShape] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const [selectedElId, setSelectedElId] = useState<string | null>(null);
  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const activeStrokeOpIdRef = useRef<string | null>(null);
  const lastStreamEmitRef = useRef<number>(0);
  const lastPointerEmitRef = useRef<number>(0);
  const boardContainerRef = useRef<ComponentRef<typeof View> | null>(null);

  // تصدير السبورة الحالية كصورة PNG أو ملف PDF جاهز للطباعة
  const exportBoard = (format: "png" | "pdf") => {
    if (Platform.OS !== "web" || typeof document === "undefined") return;
    const hostNode = boardContainerRef.current as unknown as HTMLElement | null;
    const svgEl = hostNode?.querySelector?.("svg") ?? document.querySelector("svg[viewBox='0 0 1000 600']");
    if (!svgEl) return;
    const serializer = new XMLSerializer();
    const svgString = serializer.serializeToString(svgEl);
    if (format === "pdf") {
      const escapeHtml = (raw: string) =>
        raw
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;")
          .replace(/'/g, "&#39;");
      const safeTitle = escapeHtml(sessionTitle);
      const w = window.open("", "_blank", "width=1100,height=780");
      if (!w) return;
      try {
        w.opener = null;
      } catch {
        // ignore
      }
      w.document.write(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"/><title>${safeTitle} - صفحة ${activePageIndex + 1}</title><style>body{font-family:Cairo,Tahoma,sans-serif;margin:20px;background:#fff;color:#102A5C}header{display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #C69214;padding-bottom:10px;margin-bottom:14px}svg{width:100%;height:auto;border:1px solid #D5DFEC;border-radius:12px}</style></head><body><header><div><strong>مدارس شام اليمن الحديثة — مساري التعليمي</strong><div>${safeTitle} · الصفحة ${activePageIndex + 1}</div></div><div>${new Date().toLocaleDateString("ar-SA")}</div></header>${svgString}</body></html>`);
      w.document.close();
      setTimeout(() => w.print(), 300);
      return;
    }
    const svgBlob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(svgBlob);
    const img = new window.Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = BOARD_WIDTH * 2;
      canvas.height = BOARD_HEIGHT * 2;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const link = document.createElement("a");
        link.download = `whiteboard-page-${activePageIndex + 1}.png`;
        link.href = canvas.toDataURL("image/png");
        link.click();
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  // نوافذ إدراج النص / المعادلة / الصورة
  const [modalMode, setModalMode] = useState<"text" | "equation" | "image" | null>(null);
  const [modalPos, setModalPos] = useState<{ x: number; y: number }>({ x: 500, y: 260 });
  const [modalInput, setModalInput] = useState("");
  const [newPageBg, setNewPageBg] = useState<BoardBackgroundType>("blank");

  const elements = useMemo(
    () => computeWhiteboardElements(ops, activePageIndex),
    [ops, activePageIndex],
  );

  const toBoardCoords = (localX: number, localY: number): BoardPoint => {
    const scaleX = BOARD_WIDTH / Math.max(canvasSize.w, 1);
    const scaleY = BOARD_HEIGHT / Math.max(canvasSize.h, 1);
    const bx = (localX * scaleX - pan.x) / zoom;
    const by = (localY * scaleY - pan.y) / zoom;
    return [
      Math.max(0, Math.min(BOARD_WIDTH, Math.round(bx * 10) / 10)),
      Math.max(0, Math.min(BOARD_HEIGHT, Math.round(by * 10) / 10)),
    ];
  };

  const handleBoardLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width > 10 && height > 10) {
      setCanvasSize({ w: width, h: height });
    }
  };

  const handlePointerStart = (localX: number, localY: number) => {
    const [bx, by] = toBoardCoords(localX, localY);

    if (!canDraw || tool === "pan") {
      dragStartRef.current = { x: localX, y: localY, panX: pan.x, panY: pan.y };
      return;
    }

    if (tool === "pointer" && isHost) {
      onEmitPointer?.(bx, by, true);
      return;
    }

    if (tool === "text" || tool === "equation" || tool === "image") {
      setModalPos({ x: bx, y: by });
      setModalInput("");
      setModalMode(tool);
      return;
    }

    if (tool === "eraser") {
      for (let i = elements.length - 1; i >= 0; i--) {
        if (hitTestElement(elements[i], bx, by)) {
          onEmitOp(genOpId(), "erase_partial", { targetOpId: elements[i].opId });
          break;
        }
      }
      return;
    }

    if (tool === "select") {
      let found: string | null = null;
      for (let i = elements.length - 1; i >= 0; i--) {
        if (hitTestElement(elements[i], bx, by)) {
          found = elements[i].opId;
          break;
        }
      }
      setSelectedElId(found);
      dragStartRef.current = { x: bx, y: by, panX: pan.x, panY: pan.y };
      return;
    }

    if (tool === "pen" || tool === "highlighter") {
      const strokeId = genOpId();
      activeStrokeOpIdRef.current = strokeId;
      setActiveDraftOpId(strokeId);
      lastStreamEmitRef.current = Date.now();
      setDraftPoints([[bx, by]]);
      return;
    }

    if (tool === "line" || tool === "rect" || tool === "circle" || tool === "triangle" || tool === "arrow") {
      setDraftShape({ x1: bx, y1: by, x2: bx, y2: by });
    }
  };

  const handlePointerMove = (localX: number, localY: number) => {
    if (!canDraw || tool === "pan") {
      if (!dragStartRef.current) return;
      const scaleX = BOARD_WIDTH / Math.max(canvasSize.w, 1);
      const scaleY = BOARD_HEIGHT / Math.max(canvasSize.h, 1);
      setPan({
        x: dragStartRef.current.panX + (localX - dragStartRef.current.x) * scaleX,
        y: dragStartRef.current.panY + (localY - dragStartRef.current.y) * scaleY,
      });
      return;
    }

    const [bx, by] = toBoardCoords(localX, localY);

    if (tool === "pointer" && isHost) {
      const now = Date.now();
      if (now - lastPointerEmitRef.current >= 45) {
        lastPointerEmitRef.current = now;
        onEmitPointer?.(bx, by, true);
      }
      return;
    }

    if (tool === "pen" || tool === "highlighter") {
      setDraftPoints((prev) => {
        if (!prev.length) return [[bx, by]];
        const last = prev[prev.length - 1];
        if (Math.hypot(bx - last[0], by - last[1]) < 2.2) return prev;
        const nextPoints: BoardPoint[] = [...prev, [bx, by]];
        const now = Date.now();
        if (activeStrokeOpIdRef.current && now - lastStreamEmitRef.current >= 120) {
          lastStreamEmitRef.current = now;
          onEmitOp(activeStrokeOpIdRef.current, tool === "highlighter" ? "highlighter" : "stroke", {
            points: nextPoints,
            color,
            strokeWidth: tool === "highlighter" ? Math.max(14, strokeWidth * 2.5) : strokeWidth,
            opacity: tool === "highlighter" ? 0.35 : 1,
          });
        }
        return nextPoints;
      });
      return;
    }

    if (draftShape) {
      setDraftShape((prev) => (prev ? { ...prev, x2: bx, y2: by } : null));
    }
  };

  const handlePointerEnd = (localX: number, localY: number) => {
    if (!canDraw || tool === "pan") {
      dragStartRef.current = null;
      return;
    }

    const [bx, by] = toBoardCoords(localX, localY);

    if (tool === "pointer" && isHost) {
      onEmitPointer?.(bx, by, false);
      return;
    }

    if (tool === "select" && selectedElId && dragStartRef.current) {
      const dx = Math.round((bx - dragStartRef.current.x) * 10) / 10;
      const dy = Math.round((by - dragStartRef.current.y) * 10) / 10;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
        onEmitOp(genOpId(), "move_element", { targetOpId: selectedElId, dx, dy });
      }
      dragStartRef.current = null;
      return;
    }

    if ((tool === "pen" || tool === "highlighter") && draftPoints.length > 0) {
      const finalOpId = activeStrokeOpIdRef.current ?? genOpId();
      activeStrokeOpIdRef.current = null;
      setActiveDraftOpId(null);
      onEmitOp(finalOpId, tool === "highlighter" ? "highlighter" : "stroke", {
        points: draftPoints,
        color,
        strokeWidth: tool === "highlighter" ? Math.max(14, strokeWidth * 2.5) : strokeWidth,
        opacity: tool === "highlighter" ? 0.35 : 1,
      });
      setDraftPoints([]);
      return;
    }

    if (
      draftShape &&
      (tool === "line" || tool === "rect" || tool === "circle" || tool === "triangle" || tool === "arrow")
    ) {
      onEmitOp(genOpId(), tool, {
        x1: draftShape.x1,
        y1: draftShape.y1,
        x2: draftShape.x2,
        y2: draftShape.y2,
        color,
        strokeWidth,
      });
      setDraftShape(null);
    }
  };

  // تُربط أحداث اللمس/الفأرة/القلم الرقمي مباشرة عبر Responder Props على سطح السبورة لتوافق كامل مع React Compiler

  const confirmModalInsert = () => {
    const val = modalInput.trim();
    if (!val) {
      setModalMode(null);
      return;
    }
    if (modalMode === "text") {
      onEmitOp(genOpId(), "text", {
        x1: modalPos.x,
        y1: modalPos.y,
        text: val,
        color,
        fontSize: Math.max(20, strokeWidth * 4),
      });
    } else if (modalMode === "equation") {
      onEmitOp(genOpId(), "equation", {
        x1: modalPos.x,
        y1: modalPos.y,
        text: val,
        color: navy,
        fontSize: 26,
      });
    } else if (modalMode === "image") {
      onEmitOp(genOpId(), "image", {
        x1: Math.max(40, modalPos.x - 160),
        y1: Math.max(40, modalPos.y - 110),
        x2: Math.min(BOARD_WIDTH - 40, modalPos.x + 160),
        y2: Math.min(BOARD_HEIGHT - 40, modalPos.y + 110),
        imageUrl: val,
      });
    }
    setModalMode(null);
    setModalInput("");
  };

  const renderArrowHead = (x1: number, y1: number, x2: number, y2: number, fill: string) => {
    const angle = Math.atan2(y2 - y1, x2 - x1);
    const size = 14;
    const p1x = x2 - size * Math.cos(angle - Math.PI / 6);
    const p1y = y2 - size * Math.sin(angle - Math.PI / 6);
    const p2x = x2 - size * Math.cos(angle + Math.PI / 6);
    const p2y = y2 - size * Math.sin(angle + Math.PI / 6);
    return <Polygon points={`${x2},${y2} ${p1x},${p1y} ${p2x},${p2y}`} fill={fill} />;
  };

  const renderElement = (el: RenderedBoardElement) => {
    const isSel = selectedElId === el.opId;
    switch (el.opType) {
      case "stroke":
      case "highlighter":
        return (
          <Path
            key={el.opId}
            d={pointsToSvgPath(el.points)}
            stroke={el.color}
            strokeWidth={el.strokeWidth}
            strokeOpacity={el.opacity}
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
        );
      case "line":
        return (
          <Line
            key={el.opId}
            x1={el.x1}
            y1={el.y1}
            x2={el.x2}
            y2={el.y2}
            stroke={el.color}
            strokeWidth={el.strokeWidth}
            strokeLinecap="round"
          />
        );
      case "arrow":
        return (
          <G key={el.opId}>
            <Line
              x1={el.x1}
              y1={el.y1}
              x2={el.x2}
              y2={el.y2}
              stroke={el.color}
              strokeWidth={el.strokeWidth}
              strokeLinecap="round"
            />
            {renderArrowHead(el.x1, el.y1, el.x2, el.y2, el.color)}
          </G>
        );
      case "rect": {
        const rx = Math.min(el.x1, el.x2);
        const ry = Math.min(el.y1, el.y2);
        const rw = Math.abs(el.x2 - el.x1);
        const rh = Math.abs(el.y2 - el.y1);
        return (
          <Rect
            key={el.opId}
            x={rx}
            y={ry}
            width={rw}
            height={rh}
            stroke={isSel ? gold : el.color}
            strokeWidth={el.strokeWidth}
            fill="none"
            rx={4}
          />
        );
      }
      case "circle": {
        const cx = (el.x1 + el.x2) / 2;
        const cy = (el.y1 + el.y2) / 2;
        const r = Math.hypot(el.x2 - el.x1, el.y2 - el.y1) / 2;
        return (
          <Circle
            key={el.opId}
            cx={cx}
            cy={cy}
            r={Math.max(2, r)}
            stroke={isSel ? gold : el.color}
            strokeWidth={el.strokeWidth}
            fill="none"
          />
        );
      }
      case "triangle": {
        const topX = (el.x1 + el.x2) / 2;
        const topY = Math.min(el.y1, el.y2);
        const botY = Math.max(el.y1, el.y2);
        return (
          <Polygon
            key={el.opId}
            points={`${topX},${topY} ${el.x1},${botY} ${el.x2},${botY}`}
            stroke={isSel ? gold : el.color}
            strokeWidth={el.strokeWidth}
            fill="none"
          />
        );
      }
      case "text":
      case "equation":
        return (
          <G key={el.opId}>
            {el.opType === "equation" ? (
              <Rect
                x={Math.max(10, el.x1 - 12)}
                y={Math.max(10, el.y1 - el.fontSize - 4)}
                width={Math.max(120, el.text.length * 14 + 28)}
                height={el.fontSize + 18}
                rx={10}
                fill="#FEF9E7"
                stroke="#F5C451"
                strokeWidth={2}
              />
            ) : null}
            <SvgText
              x={el.x1}
              y={el.y1}
              fill={el.color}
              fontSize={el.fontSize}
              fontWeight="bold"
            >
              {el.text}
            </SvgText>
          </G>
        );
      case "image": {
        const ix = Math.min(el.x1, el.x2);
        const iy = Math.min(el.y1, el.y2);
        const iw = Math.max(60, Math.abs(el.x2 - el.x1));
        const ih = Math.max(60, Math.abs(el.y2 - el.y1));
        return (
          <SvgImage
            key={el.opId}
            x={ix}
            y={iy}
            width={iw}
            height={ih}
            href={{ uri: el.imageUrl }}
            preserveAspectRatio="xMidYMid meet"
          />
        );
      }
      default:
        return null;
    }
  };

  const safeBackgroundUrl = useMemo(() => resolveAttachmentHref(backgroundUrl), [backgroundUrl]);

  const committedElementNodes = useMemo(
    () =>
      elements
        .filter((el) => !activeDraftOpId || el.opId !== activeDraftOpId)
        .map(renderElement),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [elements, selectedElId, activeDraftOpId],
  );

  return (
    <View style={styles.wrap}>
      {/* شريط الأدوات العلوي (يظهر بكامل أدواته للمعلم أو الطالب المأذون له) */}
      <View style={styles.toolbar}>
        {canDraw ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.toolRow}>
            {TOOL_BUTTONS.map((btn) => {
              const active = tool === btn.id;
              return (
                <Pressable
                  key={btn.id}
                  onPress={() => setTool(btn.id)}
                  style={[styles.toolBtn, active && styles.toolBtnActive]}
                  accessibilityRole="button"
                  accessibilityLabel={btn.label}
                  accessibilityState={{ selected: active }}
                >
                  <MaterialIcons name={btn.icon} size={17} color={active ? navy : "#fff"} />
                  {!compact ? (
                    <Text style={[styles.toolLabel, active && { color: navy }]}>{btn.label}</Text>
                  ) : null}
                </Pressable>
              );
            })}
            <Pressable
              onPress={() => onEmitOp(genOpId(), "undo", {})}
              style={styles.toolBtn}
              accessibilityRole="button"
              accessibilityLabel="تراجع عن آخر خطوة"
            >
              <MaterialIcons name="undo" size={17} color="#fff" />
            </Pressable>
            <Pressable
              onPress={() => onEmitOp(genOpId(), "redo", {})}
              style={styles.toolBtn}
              accessibilityRole="button"
              accessibilityLabel="إعادة الخطوة المتراجع عنها"
            >
              <MaterialIcons name="redo" size={17} color="#fff" />
            </Pressable>
            {isHost ? (
              <Pressable
                onPress={() => onEmitOp(genOpId(), "clear_page", {})}
                style={[styles.toolBtn, { backgroundColor: danger }]}
                accessibilityRole="button"
                accessibilityLabel="مسح الصفحة بالكامل"
              >
                <MaterialIcons name="delete-sweep" size={17} color="#fff" />
                {!compact ? <Text style={styles.toolLabel}>مسح الكل</Text> : null}
              </Pressable>
            ) : null}
          </ScrollView>
        ) : (
          <View style={styles.readOnlyBar}>
            <MaterialIcons name="visibility" size={15} color={gold} />
            <Text style={styles.readOnlyText}>
              وضع المشاهدة المباشرة المتزامنة — يمكنك التكبير والتحريك محلياً، والكتابة متاحة بإذن المعلم
            </Text>
          </View>
        )}

        {/* شريط الألوان والسمك والتكبير والصفحات */}
        <View style={styles.subBar}>
          <View style={styles.pageControls}>
            <Pressable
              onPress={() => setZoom((z) => Math.max(0.6, Math.round((z - 0.2) * 10) / 10))}
              style={styles.miniBtn}
            >
              <MaterialIcons name="zoom-out" size={16} color={navy} />
            </Pressable>
            <Text style={styles.zoomText}>{Math.round(zoom * 100)}%</Text>
            <Pressable
              onPress={() => setZoom((z) => Math.min(2.5, Math.round((z + 0.2) * 10) / 10))}
              style={styles.miniBtn}
            >
              <MaterialIcons name="zoom-in" size={16} color={navy} />
            </Pressable>
            <Pressable
              onPress={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
              style={styles.miniBtn}
            >
              <MaterialIcons name="center-focus-strong" size={16} color={navy} />
            </Pressable>
            {Platform.OS === "web" ? (
              <>
                <Pressable onPress={() => exportBoard("png")} style={styles.miniBtn} accessibilityLabel="تصدير PNG">
                  <MaterialIcons name="image" size={15} color={navy} />
                </Pressable>
                <Pressable onPress={() => exportBoard("pdf")} style={styles.miniBtn} accessibilityLabel="تصدير PDF">
                  <MaterialIcons name="picture-as-pdf" size={15} color={danger} />
                </Pressable>
              </>
            ) : null}

            <View style={styles.divider} />

            {isHost ? (
              <>
                <Pressable
                  onPress={() => onSwitchPage(Math.max(0, activePageIndex - 1))}
                  disabled={activePageIndex <= 0}
                  style={[styles.miniBtn, activePageIndex <= 0 && { opacity: 0.4 }]}
                >
                  <MaterialIcons name="chevron-right" size={18} color={navy} />
                </Pressable>
                <Text style={styles.pageBadge}>
                  صفحة {activePageIndex + 1} / {pageCount}
                </Text>
                <Pressable
                  onPress={() => onSwitchPage(Math.min(pageCount - 1, activePageIndex + 1))}
                  disabled={activePageIndex >= pageCount - 1}
                  style={[styles.miniBtn, activePageIndex >= pageCount - 1 && { opacity: 0.4 }]}
                >
                  <MaterialIcons name="chevron-left" size={18} color={navy} />
                </Pressable>
                <Pressable
                  onPress={() => {
                    const nextBg: BoardBackgroundType =
                      newPageBg === "blank" ? "grid" : newPageBg === "grid" ? "lined" : "blank";
                    setNewPageBg(nextBg);
                    onAddPage(newPageBg);
                  }}
                  style={styles.addPageBtn}
                >
                  <MaterialIcons name="note-add" size={15} color={navy} />
                  <Text style={styles.addPageText}>+ صفحة</Text>
                </Pressable>
              </>
            ) : (
              <Text style={styles.pageBadge}>
                صفحة {activePageIndex + 1} / {pageCount}
              </Text>
            )}
          </View>

          {canDraw ? (
            <View style={styles.colorWidthRow}>
              <View style={styles.colorsRow}>
                {WHITEBOARD_COLORS.map((c) => (
                  <Pressable
                    key={c}
                    onPress={() => setColor(c)}
                    style={[
                      styles.colorDot,
                      { backgroundColor: c },
                      color === c && styles.colorDotActive,
                    ]}
                  />
                ))}
              </View>
              <View style={styles.widthsRow}>
                {WHITEBOARD_STROKE_WIDTHS.map((w) => (
                  <Pressable
                    key={w}
                    onPress={() => setStrokeWidth(w)}
                    style={[styles.widthBtn, strokeWidth === w && styles.widthBtnActive]}
                  >
                    <View
                      style={{
                        width: Math.min(14, w + 2),
                        height: Math.min(14, w + 2),
                        borderRadius: 99,
                        backgroundColor: strokeWidth === w ? "#fff" : navy,
                      }}
                    />
                  </Pressable>
                ))}
              </View>
            </View>
          ) : null}
        </View>
      </View>

      {/* سطح السبورة المتجه SVG (سلس مع الفأرة واللمس والأقلام الرقمية) */}
      <View
        ref={boardContainerRef}
        style={[
          styles.boardFrame,
          Platform.OS === "web" ? ({ touchAction: "none", userSelect: "none" } as never) : null,
        ]}
        onLayout={handleBoardLayout}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderGrant={(evt) => handlePointerStart(evt.nativeEvent.locationX, evt.nativeEvent.locationY)}
        onResponderMove={(evt) => handlePointerMove(evt.nativeEvent.locationX, evt.nativeEvent.locationY)}
        onResponderRelease={(evt) => handlePointerEnd(evt.nativeEvent.locationX, evt.nativeEvent.locationY)}
      >
        {!isHost && canDraw ? (
          <View style={styles.studentDrawBanner}>
            <MaterialIcons name="edit" size={14} color={navy} />
            <Text style={styles.studentDrawBannerText}>سمح لك المعلم بالمشاركة والكتابة على السبورة الآن</Text>
          </View>
        ) : null}

        {/* طبقة عرض ملف PDF البصري أسفل السبورة المتجهة (AUD-02) متزامنة مع رقم الصفحة */}
        {backgroundType === "pdf_page" && safeBackgroundUrl && Platform.OS === "web" ? (
          <iframe
            key={`${safeBackgroundUrl}#page=${pdfPageNumber}`}
            src={`${safeBackgroundUrl}#page=${pdfPageNumber}&toolbar=0&navpanes=0`}
            title="عرض ملف PDF على السبورة"
            sandbox="allow-scripts allow-same-origin"
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              border: "none",
              pointerEvents: "none",
              backgroundColor: "#FFFFFF",
            }}
          />
        ) : null}

        <Svg width="100%" height="100%" viewBox={`0 0 ${BOARD_WIDTH} ${BOARD_HEIGHT}`}>
          <Defs>
            <Pattern id="gridPattern" width="32" height="32" patternUnits="userSpaceOnUse">
              <Path d="M 32 0 L 0 0 0 32" fill="none" stroke="#E2ECF7" strokeWidth="1" />
            </Pattern>
            <Pattern id="linedPattern" width="1000" height="36" patternUnits="userSpaceOnUse">
              <Line x1="0" y1="35" x2="1000" y2="35" stroke="#D5DFEC" strokeWidth="1.2" />
            </Pattern>
          </Defs>

          <G transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
            <Rect
              x="0"
              y="0"
              width={BOARD_WIDTH}
              height={BOARD_HEIGHT}
              fill={
                backgroundType === "pdf_page" && backgroundUrl && Platform.OS === "web"
                  ? "transparent"
                  : backgroundType === "grid"
                    ? "url(#gridPattern)"
                    : backgroundType === "lined"
                      ? "url(#linedPattern)"
                      : "#FFFFFF"
              }
            />

            {safeBackgroundUrl && backgroundType === "image" ? (
              <SvgImage
                x="20"
                y="20"
                width={BOARD_WIDTH - 40}
                height={BOARD_HEIGHT - 40}
                href={{ uri: safeBackgroundUrl }}
                preserveAspectRatio="xMidYMid meet"
              />
            ) : null}

            {committedElementNodes}

            {/* مؤشر المعلم الليزري اللحظي */}
            {remotePointer?.active ? (
              <G>
                <Circle cx={remotePointer.x} cy={remotePointer.y} r={14} fill="rgba(234, 179, 8, 0.28)" />
                <Circle cx={remotePointer.x} cy={remotePointer.y} r={6} fill="#DC2626" stroke="#FFFFFF" strokeWidth={2} />
              </G>
            ) : null}

            {/* معاينة الرسم الحي */}
            {draftPoints.length > 0 ? (
              <Path
                d={pointsToSvgPath(draftPoints)}
                stroke={color}
                strokeWidth={tool === "highlighter" ? Math.max(14, strokeWidth * 2.5) : strokeWidth}
                strokeOpacity={tool === "highlighter" ? 0.35 : 1}
                strokeLinecap="round"
                strokeLinejoin="round"
                fill="none"
              />
            ) : null}

            {draftShape && tool === "line" ? (
              <Line
                x1={draftShape.x1}
                y1={draftShape.y1}
                x2={draftShape.x2}
                y2={draftShape.y2}
                stroke={color}
                strokeWidth={strokeWidth}
                strokeDasharray="6 4"
              />
            ) : null}
            {draftShape && tool === "arrow" ? (
              <G>
                <Line
                  x1={draftShape.x1}
                  y1={draftShape.y1}
                  x2={draftShape.x2}
                  y2={draftShape.y2}
                  stroke={color}
                  strokeWidth={strokeWidth}
                />
                {renderArrowHead(draftShape.x1, draftShape.y1, draftShape.x2, draftShape.y2, color)}
              </G>
            ) : null}
            {draftShape && tool === "rect" ? (
              <Rect
                x={Math.min(draftShape.x1, draftShape.x2)}
                y={Math.min(draftShape.y1, draftShape.y2)}
                width={Math.abs(draftShape.x2 - draftShape.x1)}
                height={Math.abs(draftShape.y2 - draftShape.y1)}
                stroke={color}
                strokeWidth={strokeWidth}
                fill="none"
              />
            ) : null}
            {draftShape && tool === "circle" ? (
              <Circle
                cx={(draftShape.x1 + draftShape.x2) / 2}
                cy={(draftShape.y1 + draftShape.y2) / 2}
                r={Math.max(2, Math.hypot(draftShape.x2 - draftShape.x1, draftShape.y2 - draftShape.y1) / 2)}
                stroke={color}
                strokeWidth={strokeWidth}
                fill="none"
              />
            ) : null}
            {draftShape && tool === "triangle" ? (
              <Polygon
                points={`${(draftShape.x1 + draftShape.x2) / 2},${Math.min(draftShape.y1, draftShape.y2)} ${draftShape.x1},${Math.max(draftShape.y1, draftShape.y2)} ${draftShape.x2},${Math.max(draftShape.y1, draftShape.y2)}`}
                stroke={color}
                strokeWidth={strokeWidth}
                fill="none"
              />
            ) : null}
          </G>
        </Svg>
      </View>

      {/* نافذة إدراج نص أو معادلة رياضية أو رابط صورة */}
      <Modal visible={Boolean(modalMode)} transparent animationType="fade" onRequestClose={() => setModalMode(null)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>
              {modalMode === "equation"
                ? "إدراج معادلة رياضية أو علمية"
                : modalMode === "image"
                  ? "إدراج صورة تعليمية على السبورة"
                  : "كتابة نص على السبورة"}
            </Text>

            {modalMode === "equation" ? (
              <View style={styles.eqGrid}>
                {QUICK_MATH_EQUATIONS.map((eq) => (
                  <Pressable
                    key={eq}
                    onPress={() => setModalInput((cur) => (cur ? `${cur} ${eq}` : eq))}
                    style={styles.eqChip}
                  >
                    <Text style={styles.eqChipText}>{eq}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}

            <TextInput
              value={modalInput}
              onChangeText={setModalInput}
              placeholder={
                modalMode === "image"
                  ? "رابط الصورة (https://... أو /uploads/...)"
                  : modalMode === "equation"
                    ? "اكتب المعادلة أو اختر من القوالب أعلاه"
                    : "اكتب النص المطلوب عرضه على السبورة..."
              }
              placeholderTextColor="#738299"
              style={styles.modalInput}
              textAlign="right"
              autoFocus
            />

            <View style={styles.modalBtns}>
              <Pressable onPress={() => setModalMode(null)} style={styles.cancelBtn}>
                <Text style={styles.cancelBtnText}>إلغاء</Text>
              </Pressable>
              <Pressable onPress={confirmModalInsert} style={styles.confirmBtn}>
                <Text style={styles.confirmBtnText}>إدراج على السبورة</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: "#FFFFFF", borderRadius: 16, overflow: "hidden", borderWidth: 1, borderColor: "#D5DFEC" },
  toolbar: { backgroundColor: navy, paddingHorizontal: 10, paddingTop: 8, paddingBottom: 8, gap: 6 },
  toolRow: { flexDirection: "row", gap: 6, alignItems: "center" },
  toolBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    minWidth: 44,
    minHeight: 44,
    gap: 4,
    backgroundColor: "rgba(255,255,255,0.12)",
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  toolBtnActive: { backgroundColor: gold },
  toolLabel: { color: "#fff", fontSize: 11, fontWeight: "800" },
  readOnlyBar: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 6, paddingVertical: 4 },
  readOnlyText: { color: "#DCEBFF", fontSize: 11, fontWeight: "700", textAlign: "right" },
  subBar: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    backgroundColor: "#EFF4FA",
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  colorWidthRow: { flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" },
  colorsRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  colorDot: { width: 20, height: 20, borderRadius: 99, borderWidth: 2, borderColor: "#fff" },
  colorDotActive: { borderColor: gold, transform: [{ scale: 1.2 }] },
  widthsRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  widthBtn: {
    width: 24,
    height: 24,
    borderRadius: 7,
    backgroundColor: "#EFF4FA",
    alignItems: "center",
    justifyContent: "center",
  },
  widthBtnActive: { backgroundColor: sky },
  pageControls: { flexDirection: "row", alignItems: "center", gap: 5, flexWrap: "wrap" },
  miniBtn: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: "#EFF4FA",
    alignItems: "center",
    justifyContent: "center",
  },
  zoomText: { color: ink, fontSize: 11, fontWeight: "900", minWidth: 38, textAlign: "center" },
  divider: { width: 1, height: 18, backgroundColor: "#D5DFEC", marginHorizontal: 2 },
  pageBadge: { color: navy, fontSize: 11, fontWeight: "900", paddingHorizontal: 4 },
  addPageBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    backgroundColor: gold,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  addPageText: { color: navy, fontSize: 11, fontWeight: "900" },
  boardFrame: {
    flex: 1,
    minHeight: 340,
    backgroundColor: "#FFFFFF",
    position: "relative",
  },
  studentDrawBanner: {
    position: "absolute",
    top: 8,
    right: 8,
    zIndex: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: gold,
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  studentDrawBannerText: { color: navy, fontSize: 11, fontWeight: "900" },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(13,39,71,0.55)",
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  modalCard: {
    width: "100%",
    maxWidth: 440,
    backgroundColor: "#fff",
    borderRadius: 16,
    padding: 16,
    gap: 10,
  },
  modalTitle: { color: navy, fontSize: 15, fontWeight: "900", textAlign: "right" },
  eqGrid: { flexDirection: "row", flexWrap: "wrap", gap: 6, justifyContent: "flex-end" },
  eqChip: {
    backgroundColor: "#EFF4FA",
    borderWidth: 1,
    borderColor: "#D5DFEC",
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  eqChipText: { color: navy, fontSize: 12, fontWeight: "800" },
  modalInput: {
    backgroundColor: "#F6F9FD",
    borderWidth: 1,
    borderColor: "#D5DFEC",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: ink,
    fontSize: 14,
  },
  modalBtns: { flexDirection: "row", gap: 8, justifyContent: "flex-start" },
  cancelBtn: { backgroundColor: "#E8EFF7", borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10 },
  cancelBtnText: { color: muted, fontSize: 12, fontWeight: "800" },
  confirmBtn: { flex: 1, backgroundColor: navy, borderRadius: 10, paddingVertical: 10, alignItems: "center" },
  confirmBtnText: { color: "#fff", fontSize: 12, fontWeight: "900" },
});
