import { z } from "zod";
import type { LiveWsClientMessage } from "../shared/live-classroom";

const uuid = z.string().uuid();
const pageIndex = z.number().int().min(0).max(500);

/** مخطط تحقق صارم لرسائل WebSocket الواردة من العميل قبل أي معالجة أو بث. */
const clientMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("wb.op"),
    pageIndex,
    opId: z.string().min(1).max(64),
    opType: z.string().min(1).max(24),
    payload: z.record(z.string(), z.unknown()).optional(),
  }),
  z.object({
    type: z.literal("wb.pointer"),
    x: z.number().finite(),
    y: z.number().finite(),
    active: z.boolean(),
  }),
  z.object({ type: z.literal("wb.page_change"), pageIndex }),
  z.object({
    type: z.literal("wb.add_page"),
    title: z.string().max(120).optional(),
    backgroundType: z.enum(["blank", "grid", "lined", "image", "pdf_page"]).optional(),
    backgroundUrl: z.string().max(1000).optional(),
  }),
  z.object({
    type: z.literal("wb.grant_draw"),
    studentUserId: uuid.nullable(),
    durationMinutes: z.number().int().min(1).max(120).optional(),
  }),
  z.object({ type: z.literal("presence.heartbeat"), engaged: z.boolean() }),
  z.object({ type: z.literal("presence.hand_raise"), raised: z.boolean() }),
  z.object({
    type: z.literal("chat.send"),
    kind: z.enum(["chat", "question"]),
    body: z.string().min(1).max(2000),
  }),
  z.object({ type: z.literal("chat.toggle"), enabled: z.boolean() }),
  z.object({ type: z.literal("rtc.offer"), targetUserId: uuid, sdp: z.unknown() }),
  z.object({ type: z.literal("rtc.answer"), targetUserId: uuid, sdp: z.unknown() }),
  z.object({ type: z.literal("rtc.ice"), targetUserId: uuid, candidate: z.unknown() }),
  z.object({ type: z.literal("rtc.request_stream") }),
  z.object({
    type: z.literal("rtc.media_state"),
    cameraOn: z.boolean(),
    micOn: z.boolean(),
    screenSharing: z.boolean(),
    audioOnly: z.boolean(),
  }),
  z.object({ type: z.literal("rtc.grant_mic"), studentUserId: uuid.nullable() }),
  z.object({
    type: z.literal("file.page_sync"),
    fileId: uuid,
    currentPage: z.number().int().min(1).max(5000),
  }),
  z.object({
    type: z.literal("recording.state"),
    status: z.enum(["none", "recording", "available"]),
    consent: z.boolean(),
  }),
]);

export function parseLiveWsClientMessage(raw: unknown): LiveWsClientMessage | null {
  const parsed = clientMessageSchema.safeParse(raw);
  return parsed.success ? (parsed.data as unknown as LiveWsClientMessage) : null;
}
