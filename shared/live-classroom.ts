/* ============================================================================
 * بروتوكول السبورة الذكية والفصل الافتراضي المباشر (مشترك بين الخادم والويب والهاتف)
 * إحداثيات معيارية (1000 × 600) لضمان مطابقة 100% بين شاشة المعلم وهواتف الطلاب.
 * ========================================================================== */

export const BOARD_WIDTH = 1000;
export const BOARD_HEIGHT = 600;

export type LiveSessionStatus = "scheduled" | "starting_soon" | "live" | "ended" | "cancelled";

export const LIVE_STATUS_META: Record<
  LiveSessionStatus,
  { label: string; color: string; bg: string }
> = {
  live: { label: "مباشرة الآن", color: "#B42318", bg: "#FEE4E2" },
  starting_soon: { label: "تبدأ قريباً", color: "#B54708", bg: "#FEF0C7" },
  scheduled: { label: "مجدولة", color: "#1D5FAF", bg: "#EAF3FF" },
  ended: { label: "انتهت", color: "#4F6075", bg: "#EEF2F6" },
  cancelled: { label: "تم إلغاؤها", color: "#7A271A", bg: "#FDECEC" },
};

export function computeEffectiveSessionStatus(
  status: string,
  scheduledStartIso: string,
  nowMs = Date.now(),
): LiveSessionStatus {
  if (status === "live" || status === "ended" || status === "cancelled") {
    return status;
  }
  const startMs = Date.parse(scheduledStartIso);
  if (Number.isFinite(startMs)) {
    const diffMin = (startMs - nowMs) / 60_000;
    if (diffMin <= 15 && diffMin >= -60) {
      return "starting_soon";
    }
  }
  return "scheduled";
}

export function formatCountdownToStart(scheduledStartIso: string, nowMs = Date.now()): string | null {
  const targetMs = Date.parse(scheduledStartIso);
  if (!Number.isFinite(targetMs)) return null;
  const diffSec = Math.floor((targetMs - nowMs) / 1000);
  if (diffSec <= 0) return "حان موعد البداية";
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  if (days > 0) return `تبدأ بعد ${days} يوم و${hours} ساعة`;
  const hh = String(hours).padStart(2, "0");
  const mm = String(mins).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  return `تبدأ بعد ${hh}:${mm}:${ss}`;
}

export type WhiteboardTool =
  | "pen"
  | "highlighter"
  | "eraser"
  | "select"
  | "line"
  | "rect"
  | "circle"
  | "triangle"
  | "arrow"
  | "text"
  | "equation"
  | "image"
  | "pointer"
  | "pan";

export type BoardBackgroundType = "blank" | "grid" | "lined" | "image" | "pdf_page";

export const WHITEBOARD_COLORS = [
  "#0D2747", // كحلي مساري
  "#1D5FAF", // أزرق
  "#B42318", // أحمر
  "#16865A", // أخضر
  "#D97706", // ذهبي/برتقالي
  "#7C3AED", // بنفسجي
  "#111827", // أسود
  "#F5C451", // أصفر تحديد
] as const;

export const WHITEBOARD_STROKE_WIDTHS = [2, 4, 7, 12, 20] as const;

export const QUICK_MATH_EQUATIONS = [
  "F = m · a",
  "E = mc²",
  "a² + b² = c²",
  "x = (-b ± √(b² - 4ac)) / 2a",
  "v = v₀ + a·t",
  "∑ f(x) Δx",
  "∫ f(x) dx",
  "sin²θ + cos²θ = 1",
  "π ≈ 3.14159",
  "Δx = x₂ - x₁",
  "H₂O + CO₂ → H₂CO₃",
  "lim (x→∞)",
] as const;

export type BoardPoint = [number, number]; // [x, y] في نطاق 0..1000 × 0..600

export type WhiteboardOpType =
  | "stroke"
  | "highlighter"
  | "line"
  | "rect"
  | "circle"
  | "triangle"
  | "arrow"
  | "text"
  | "equation"
  | "image"
  | "move_element"
  | "erase_partial"
  | "clear_page"
  | "undo"
  | "redo";

export type WhiteboardOpPayload = {
  points?: BoardPoint[];
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  color?: string;
  strokeWidth?: number;
  opacity?: number;
  text?: string;
  fontSize?: number;
  imageUrl?: string;
  targetOpId?: string;
  dx?: number;
  dy?: number;
};

export type WhiteboardOpRecord = {
  seq: number;
  opId: string;
  pageIndex: number;
  actorUserId: string;
  opType: WhiteboardOpType;
  payload: WhiteboardOpPayload;
  createdAt: string;
};

export type RenderedBoardElement = {
  opId: string;
  opType: "stroke" | "highlighter" | "line" | "rect" | "circle" | "triangle" | "arrow" | "text" | "equation" | "image";
  actorUserId: string;
  points: BoardPoint[];
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  strokeWidth: number;
  opacity: number;
  text: string;
  fontSize: number;
  imageUrl: string;
};

const DRAWABLE_TYPES = new Set<WhiteboardOpType>([
  "stroke",
  "highlighter",
  "line",
  "rect",
  "circle",
  "triangle",
  "arrow",
  "text",
  "equation",
  "image",
]);

/**
 * محرك حتمي يحسب عناصر الصفحة النهائية من تسلسل عمليات السبورة (Vector Ops).
 * يضمن تطابقاً تاماً بين المعلم وجميع الطلاب عند الانضمام المتأخر أو إعادة الاتصال،
 * مع دعم التراجع (Undo) والإعادة (Redo) والمسح الجزئي وتحريك العناصر ومسح الصفحة.
 */
export function computeWhiteboardElements(
  ops: WhiteboardOpRecord[],
  pageIndex: number,
): RenderedBoardElement[] {
  const pageOps = ops
    .filter((o) => o.pageIndex === pageIndex)
    .sort((a, b) => a.seq - b.seq);

  const elements: RenderedBoardElement[] = [];
  const hiddenIds = new Set<string>();
  const undoStacks = new Map<string, string[]>(); // actorUserId -> opIds undone

  for (const op of pageOps) {
    if (DRAWABLE_TYPES.has(op.opType)) {
      const p = op.payload ?? {};
      elements.push({
        opId: op.opId,
        opType: op.opType as RenderedBoardElement["opType"],
        actorUserId: op.actorUserId,
        points: Array.isArray(p.points) ? p.points : [],
        x1: typeof p.x1 === "number" ? p.x1 : 0,
        y1: typeof p.y1 === "number" ? p.y1 : 0,
        x2: typeof p.x2 === "number" ? p.x2 : 0,
        y2: typeof p.y2 === "number" ? p.y2 : 0,
        color: typeof p.color === "string" ? p.color : "#0D2747",
        strokeWidth: typeof p.strokeWidth === "number" ? p.strokeWidth : 4,
        opacity:
          typeof p.opacity === "number"
            ? p.opacity
            : op.opType === "highlighter"
              ? 0.35
              : 1,
        text: typeof p.text === "string" ? p.text : "",
        fontSize: typeof p.fontSize === "number" ? p.fontSize : 22,
        imageUrl: typeof p.imageUrl === "string" ? p.imageUrl : "",
      });
      undoStacks.set(op.actorUserId, []);
    } else if (op.opType === "erase_partial") {
      const tid = op.payload?.targetOpId;
      if (tid) hiddenIds.add(tid);
    } else if (op.opType === "clear_page") {
      for (const el of elements) hiddenIds.add(el.opId);
    } else if (op.opType === "move_element") {
      const tid = op.payload?.targetOpId;
      const dx = typeof op.payload?.dx === "number" ? op.payload.dx : 0;
      const dy = typeof op.payload?.dy === "number" ? op.payload.dy : 0;
      const target = elements.find((e) => e.opId === tid);
      if (target) {
        target.x1 += dx;
        target.y1 += dy;
        target.x2 += dx;
        target.y2 += dy;
        target.points = target.points.map(([px, py]) => [px + dx, py + dy]);
      }
    } else if (op.opType === "undo") {
      // التراجع عن آخر عنصر غير مخفي للمستخدم (أو آخر عنصر إذا كان targetOpId محدداً)
      const explicitId = op.payload?.targetOpId;
      let target: RenderedBoardElement | undefined;
      if (explicitId && !hiddenIds.has(explicitId)) {
        target = elements.find((e) => e.opId === explicitId);
      } else {
        for (let i = elements.length - 1; i >= 0; i--) {
          if (!hiddenIds.has(elements[i].opId)) {
            target = elements[i];
            break;
          }
        }
      }
      if (target) {
        hiddenIds.add(target.opId);
        const stack = undoStacks.get(op.actorUserId) ?? [];
        stack.push(target.opId);
        undoStacks.set(op.actorUserId, stack);
      }
    } else if (op.opType === "redo") {
      const explicitId = op.payload?.targetOpId;
      if (explicitId && hiddenIds.has(explicitId)) {
        hiddenIds.delete(explicitId);
      } else {
        const stack = undoStacks.get(op.actorUserId) ?? [];
        const restored = stack.pop();
        if (restored) hiddenIds.delete(restored);
      }
    }
  }

  return elements.filter((el) => !hiddenIds.has(el.opId));
}

export function pointsToSvgPath(points: BoardPoint[]): string {
  if (!points.length) return "";
  if (points.length === 1) {
    const [x, y] = points[0];
    return `M ${x.toFixed(1)} ${y.toFixed(1)} L ${(x + 0.5).toFixed(1)} ${(y + 0.5).toFixed(1)}`;
  }
  let d = `M ${points[0][0].toFixed(1)} ${points[0][1].toFixed(1)}`;
  for (let i = 1; i < points.length; i++) {
    d += ` L ${points[i][0].toFixed(1)} ${points[i][1].toFixed(1)}`;
  }
  return d;
}

/* ============================================================================
 * رسائل WebSocket الفورية بين العميل والخادم (مزامنة السبورة + WebRTC + الحضور)
 * ========================================================================== */

export type LiveParticipantSummary = {
  userId: string;
  name: string;
  role: "teacher" | "student" | "admin";
  connected: boolean;
  handRaised: boolean;
  canDraw: boolean;
  canSpeak: boolean;
  connectedSeconds: number;
  engagedSeconds: number;
  interactionCount: number;
  reconnectCount?: number;
};

export type LiveWsClientMessage =
  | { type: "wb.op"; pageIndex: number; opId: string; opType: WhiteboardOpType; payload: WhiteboardOpPayload }
  | { type: "wb.pointer"; x: number; y: number; active: boolean }
  | { type: "wb.page_change"; pageIndex: number }
  | { type: "wb.add_page"; title?: string; backgroundType?: BoardBackgroundType; backgroundUrl?: string }
  | { type: "wb.grant_draw"; studentUserId: string | null; durationMinutes?: number }
  | { type: "presence.heartbeat"; engaged: boolean }
  | { type: "presence.hand_raise"; raised: boolean }
  | { type: "chat.send"; kind: "chat" | "question"; body: string }
  | { type: "chat.toggle"; enabled: boolean }
  | { type: "rtc.offer"; targetUserId: string; sdp: unknown }
  | { type: "rtc.answer"; targetUserId: string; sdp: unknown }
  | { type: "rtc.ice"; targetUserId: string; candidate: unknown }
  | { type: "rtc.request_stream" }
  | {
      type: "rtc.media_state";
      cameraOn: boolean;
      micOn: boolean;
      screenSharing: boolean;
      audioOnly: boolean;
    }
  | { type: "rtc.grant_mic"; studentUserId: string | null }
  | { type: "file.page_sync"; fileId: string; currentPage: number }
  | { type: "recording.state"; status: "none" | "recording" | "available"; consent: boolean };

export type LiveWsServerMessage =
  | {
      type: "room.welcome";
      sessionId: string;
      selfUserId: string;
      selfRole: "teacher" | "student" | "admin";
      activePageIndex: number;
      pageCount: number;
      chatEnabled: boolean;
      studentDrawUserId: string | null;
      studentMicUserId: string | null;
      recordingStatus: "none" | "recording" | "available";
      participants: LiveParticipantSummary[];
      mediaState: {
        cameraOn: boolean;
        micOn: boolean;
        screenSharing: boolean;
        audioOnly: boolean;
      };
    }
  | { type: "wb.op"; op: WhiteboardOpRecord }
  | { type: "wb.pointer"; x: number; y: number; active: boolean; senderName: string }
  | { type: "wb.page_change"; activePageIndex: number; pageCount: number }
  | { type: "wb.permissions"; studentDrawUserId: string | null; studentDrawExpiresAt: string | null }
  | { type: "presence.update"; participants: LiveParticipantSummary[] }
  | {
      type: "chat.message";
      message: {
        id: string;
        senderUserId: string;
        senderName: string;
        senderRole: string;
        kind: "chat" | "question" | "system";
        body: string;
        createdAt: string;
      };
    }
  | { type: "chat.toggle"; enabled: boolean }
  | { type: "poll.updated"; sessionId: string }
  | { type: "file.updated"; sessionId: string; fileId?: string; currentPage?: number }
  | { type: "rtc.offer"; fromUserId: string; fromRole: string; sdp: unknown }
  | { type: "rtc.answer"; fromUserId: string; sdp: unknown }
  | { type: "rtc.ice"; fromUserId: string; candidate: unknown }
  | { type: "rtc.request_stream"; fromUserId: string }
  | {
      type: "rtc.media_state";
      cameraOn: boolean;
      micOn: boolean;
      screenSharing: boolean;
      audioOnly: boolean;
    }
  | { type: "rtc.mic_permission"; studentMicUserId: string | null }
  | { type: "recording.state"; status: "none" | "recording" | "available"; consent: boolean }
  | { type: "session.status"; status: LiveSessionStatus }
  | { type: "error"; code: string; message: string };
