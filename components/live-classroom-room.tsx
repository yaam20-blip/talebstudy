import { MaterialIcons } from "@expo/vector-icons";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";

import { LiveSessionReportAndAiModal } from "@/components/live-classroom-enterprise-panels";
import { LiveWebRtcMediaPanel, type QueuedRtcSignal } from "@/components/live-webrtc-media";
import { SmartWhiteboardCanvas } from "@/components/smart-whiteboard-canvas";
import { getApiBaseUrl } from "@/constants/oauth";
import { trpc } from "@/lib/trpc";
import { resolveAttachmentHref } from "@/lib/uploads";
import {
  LIVE_STATUS_META,
  type BoardBackgroundType,
  type LiveParticipantSummary,
  type LiveWsClientMessage,
  type LiveWsServerMessage,
  type WhiteboardOpPayload,
  type WhiteboardOpRecord,
  type WhiteboardOpType,
} from "@/shared/live-classroom";

const navy = "#102A5C";
const sky = "#102A5C";
const gold = "#C69214";
const ink = "#121C2D";
const muted = "#4A586E";
const okGreen = "#15803D";
const danger = "#B42318";

type SideTab = "chat" | "participants" | "polls" | "files" | "notes";

function buildWebSocketUrl(sessionId: string, ticket?: string | null): string {
  const apiBase = getApiBaseUrl();
  let wsBase: string;
  if (apiBase) {
    wsBase = apiBase.replace(/^http/i, "ws").replace(/\/$/, "");
  } else if (Platform.OS === "web" && typeof window !== "undefined") {
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    wsBase = `${proto}//${window.location.host}`;
  } else {
    wsBase = "ws://localhost:3000";
  }
  const q = new URLSearchParams({ sessionId });
  if (ticket) q.set("ticket", ticket);
  return `${wsBase}/ws/live-classroom?${q.toString()}`;
}

function computeElapsedSec(startedAt?: string | null): number {
  if (!startedAt) return 0;
  const baseMs = Date.parse(startedAt);
  if (!Number.isFinite(baseMs)) return 0;
  return Math.max(0, Math.floor((Date.now() - baseMs) / 1000));
}

function formatElapsedClock(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/**
 * مؤقت معزول يحدّث مدة الحصة كل ثانية دون إعادة تصيير شجرة الفصل والسبورة بالكامل.
 */
const LiveElapsedTimerText = memo(function LiveElapsedTimerText({
  startedAt,
  wsState,
}: {
  startedAt?: string | null;
  wsState: "connecting" | "connected" | "reconnecting";
}) {
  const [elapsedSec, setElapsedSec] = useState(() => computeElapsedSec(startedAt));

  useEffect(() => {
    if (!startedAt) {
      setElapsedSec(0);
      return;
    }
    const tick = () => setElapsedSec(computeElapsedSec(startedAt));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [startedAt]);

  return (
    <Text style={styles.timerText}>
      {wsState === "connected" ? "متزامن مباشر" : "إعادة اتصال..."} • ⏱ {formatElapsedClock(elapsedSec)}
    </Text>
  );
});

export function LiveClassroomRoom({
  sessionId,
  onLeave,
}: {
  sessionId: string;
  onLeave: () => void;
}) {
  const { width, height } = useWindowDimensions();
  const isWide = width >= 940;
  const isLandscapePhone = !isWide && width > height;

  const roomQuery = trpc.liveClassroom.roomState.useQuery(
    { sessionId },
    { retry: false, refetchOnWindowFocus: false },
  );
  const startMut = trpc.liveClassroom.startSession.useMutation();
  const endMut = trpc.liveClassroom.endSession.useMutation();
  const appendOpMut = trpc.liveClassroom.appendWhiteboardOp.useMutation();
  const changePageMut = trpc.liveClassroom.changePage.useMutation();
  const setDrawMut = trpc.liveClassroom.setStudentDraw.useMutation();
  const grantMicMut = trpc.liveClassroom.grantStudentMic.useMutation();
  const sendMsgMut = trpc.liveClassroom.sendMessage.useMutation();
  const toggleChatMut = trpc.liveClassroom.toggleChat.useMutation();
  const raiseHandMut = trpc.liveClassroom.raiseHand.useMutation();
  const createPollMut = trpc.liveClassroom.createPoll.useMutation();
  const votePollMut = trpc.liveClassroom.votePoll.useMutation();
  const closePollMut = trpc.liveClassroom.closePoll.useMutation();
  const shareFileMut = trpc.liveClassroom.shareFile.useMutation();
  const syncFileMut = trpc.liveClassroom.syncFilePage.useMutation();
  const updateRecMut = trpc.liveClassroom.updateRecording.useMutation();
  const issueTicketMut = trpc.liveClassroom.issueWsTicket.useMutation();
  const issueLiveKitMut = trpc.liveClassroom.issueLiveKitToken.useMutation();

  const [wsState, setWsState] = useState<"connecting" | "connected" | "reconnecting">("connecting");
  const [liveOps, setLiveOps] = useState<WhiteboardOpRecord[]>([]);
  const [livePageIndex, setLivePageIndex] = useState<number | null>(null);
  const [livePageCount, setLivePageCount] = useState<number | null>(null);
  const [liveParticipants, setLiveParticipants] = useState<LiveParticipantSummary[] | null>(null);
  const [liveMessages, setLiveMessages] = useState<
    { id: string; senderUserId: string; senderName: string; senderRole: string; kind: string; body: string; createdAt: string }[]
  >([]);
  const [liveChatEnabled, setLiveChatEnabled] = useState<boolean | null>(null);
  const [liveStudentDrawUserId, setLiveStudentDrawUserId] = useState<string | null | undefined>(undefined);
  const [liveStudentMicUserId, setLiveStudentMicUserId] = useState<string | null | undefined>(undefined);
  const [liveRecordingStatus, setLiveRecordingStatus] = useState<"none" | "recording" | "available" | null>(null);
  const [liveMediaState, setLiveMediaState] = useState<{
    cameraOn: boolean;
    micOn: boolean;
    screenSharing: boolean;
    audioOnly: boolean;
  } | null>(null);
  const [incomingSignals, setIncomingSignals] = useState<QueuedRtcSignal[]>([]);
  const signalSeqRef = useRef(0);
  const [remotePointer, setRemotePointer] = useState<{ x: number; y: number; active: boolean; senderName?: string } | null>(null);
  const [showReportModal, setShowReportModal] = useState(false);
  const [handRaised, setHandRaised] = useState(false);

  const [sideTab, setSideTab] = useState<SideTab>("chat");
  const subjectLibraryQuery = trpc.library.list.useQuery(
    roomQuery.data?.session.subjectId ? { subjectId: roomQuery.data.session.subjectId } : undefined,
    { enabled: Boolean(roomQuery.data?.session.subjectId) && sideTab === "files", retry: false },
  );

  const [boardFocusMode, setBoardFocusMode] = useState(false);
  const [chatInput, setChatInput] = useState("");
  const [chatKind, setChatKind] = useState<"chat" | "question">("chat");
  const [personalNotes, setPersonalNotes] = useState("");

  // نماذج المعلم: استطلاع سريع + مشاركة ملف PDF/صورة
  const [pollQuestion, setPollQuestion] = useState("");
  const [pollOpt1, setPollOpt1] = useState("");
  const [pollOpt2, setPollOpt2] = useState("");
  const [pollOpt3, setPollOpt3] = useState("");
  const [fileTitle, setFileTitle] = useState("");
  const [fileUrl, setFileUrl] = useState("");
  const [fileType, setFileType] = useState<"pdf" | "image" | "presentation">("pdf");
  const [uploadingFile, setUploadingFile] = useState(false);
  const [roomBanner, setRoomBanner] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // دمج الحالة الأولية من PostgreSQL مع التحديثات الحية من WebSocket دون أي setState داخل useEffect
  const ops = useMemo(() => {
    const map = new Map<string, WhiteboardOpRecord>();
    for (const o of roomQuery.data?.ops ?? []) map.set(o.opId, o);
    for (const o of liveOps) map.set(o.opId, o);
    return Array.from(map.values()).sort((a, b) => a.seq - b.seq);
  }, [roomQuery.data?.ops, liveOps]);

  const activePageIndex = livePageIndex ?? roomQuery.data?.session.activePageIndex ?? 0;
  const pageCount = Math.max(livePageCount ?? 1, roomQuery.data?.session.pageCount ?? 1);
  const participants = useMemo(
    () => liveParticipants ?? roomQuery.data?.participants ?? [],
    [liveParticipants, roomQuery.data?.participants],
  );
  const messages = useMemo(() => {
    const map = new Map<string, { id: string; senderUserId: string; senderName: string; senderRole: string; kind: string; body: string; createdAt: string }>();
    for (const m of roomQuery.data?.messages ?? []) map.set(m.id, m);
    for (const m of liveMessages) map.set(m.id, m);
    return Array.from(map.values()).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }, [roomQuery.data?.messages, liveMessages]);
  const chatEnabled = liveChatEnabled ?? roomQuery.data?.session.chatEnabled ?? true;
  const studentDrawUserId =
    liveStudentDrawUserId !== undefined
      ? liveStudentDrawUserId
      : roomQuery.data?.session.studentDrawUserId ?? null;
  const studentMicUserId =
    liveStudentMicUserId !== undefined
      ? liveStudentMicUserId
      : roomQuery.data?.session.studentMicUserId ?? null;
  const recordingStatus = liveRecordingStatus ?? roomQuery.data?.session.recordingStatus ?? "none";
  const mediaState = liveMediaState ??
    roomQuery.data?.mediaState ?? {
      cameraOn: false,
      micOn: false,
      screenSharing: false,
      audioOnly: false,
    };

  const sendWs = useCallback((msg: LiveWsClientMessage) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(msg));
      return true;
    }
    return false;
  }, []);

  // اتصال WebSocket فوري مع إعادة اتصال تلقائي وإعادة مزامنة كاملة عند العودة
  useEffect(() => {
    let closedByUser = false;
    let attempt = 0;

    const connect = async () => {
      if (closedByUser) return;
      setWsState(attempt === 0 ? "connecting" : "reconnecting");
      // استخدام تذكرة لمرة واحدة صالحة 30 ثانية (AUD-07) بدلاً من تمرير JWT في الرابط
      let ticket: string | null = null;
      if (Platform.OS !== "web") {
        const issued = await issueTicketMut.mutateAsync({ sessionId }).catch(() => null);
        ticket = issued?.ticket ?? null;
      }
      const wsUrl = buildWebSocketUrl(sessionId, ticket);

      try {
        const ws = new WebSocket(wsUrl);
        wsRef.current = ws;

        ws.onopen = () => {
          attempt = 0;
          setWsState("connected");
          void roomQuery.refetch();
        };

        ws.onmessage = (ev) => {
          let msg: LiveWsServerMessage;
          try {
            msg = JSON.parse(String(ev.data)) as LiveWsServerMessage;
          } catch {
            return;
          }
          switch (msg.type) {
            case "room.welcome":
              setLivePageIndex(msg.activePageIndex);
              setLivePageCount(msg.pageCount);
              setLiveChatEnabled(msg.chatEnabled);
              setLiveStudentDrawUserId(msg.studentDrawUserId);
              setLiveStudentMicUserId(msg.studentMicUserId);
              setLiveRecordingStatus(msg.recordingStatus);
              setLiveMediaState(msg.mediaState);
              break;
            case "wb.op":
              setLiveOps((prev) => {
                const idx = prev.findIndex((o) => o.opId === msg.op.opId);
                if (idx >= 0) {
                  const next = [...prev];
                  next[idx] = msg.op;
                  return next;
                }
                return [...prev, msg.op];
              });
              break;
            case "wb.pointer":
              setRemotePointer({ x: msg.x, y: msg.y, active: msg.active, senderName: msg.senderName });
              break;
            case "wb.page_change":
              setLivePageIndex(msg.activePageIndex);
              setLivePageCount(msg.pageCount);
              void roomQuery.refetch();
              break;
            case "wb.permissions":
              setLiveStudentDrawUserId(msg.studentDrawUserId);
              break;
            case "presence.update":
              setLiveParticipants(msg.participants);
              break;
            case "chat.message":
              setLiveMessages((prev) => {
                if (prev.some((m) => m.id === msg.message.id)) return prev;
                return [...prev, msg.message];
              });
              break;
            case "chat.toggle":
              setLiveChatEnabled(msg.enabled);
              break;
            case "poll.updated":
            case "file.updated":
            case "session.status":
              void roomQuery.refetch();
              break;
            case "rtc.media_state":
              setLiveMediaState({
                cameraOn: msg.cameraOn,
                micOn: msg.micOn,
                screenSharing: msg.screenSharing,
                audioOnly: msg.audioOnly,
              });
              break;
            case "rtc.mic_permission":
              setLiveStudentMicUserId(msg.studentMicUserId);
              break;
            case "recording.state":
              setLiveRecordingStatus(msg.status);
              break;
            case "rtc.offer":
            case "rtc.answer":
            case "rtc.ice":
            case "rtc.request_stream":
              signalSeqRef.current += 1;
              {
                const sid = signalSeqRef.current;
                setIncomingSignals((queue) => [...queue, { sid, signal: msg }].slice(-200));
              }
              break;
            case "error":
              setRoomBanner(msg.message);
              break;
          }
        };

        ws.onclose = () => {
          if (closedByUser) return;
          setWsState("reconnecting");
          attempt += 1;
          const delay = Math.min(10_000, 1500 * attempt);
          reconnectTimerRef.current = setTimeout(() => {
            void connect();
          }, delay);
        };
      } catch {
        setWsState("reconnecting");
      }
    };

    void connect();

    // نبضة الحضور الفعلي كل 15 ثانية (تمييز بين التفاعل الفعلي وفتح الصفحة في الخلفية)
    const hb = setInterval(() => {
      const visible =
        Platform.OS !== "web" ||
        typeof document === "undefined" ||
        document.visibilityState === "visible";
      sendWs({ type: "presence.heartbeat", engaged: visible });
    }, 15_000);

    return () => {
      closedByUser = true;
      clearInterval(hb);
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  const data = roomQuery.data;
  const isHost = data ? data.selfRole === "teacher" || data.selfRole === "admin" : false;
  const canDraw = Boolean(
    isHost || (data && studentDrawUserId && studentDrawUserId === data.selfUserId),
  );
  const canSpeak = Boolean(
    isHost || (data && studentMicUserId && studentMicUserId === data.selfUserId),
  );

  const currentPageMeta = useMemo(
    () => data?.pages.find((p) => p.pageIndex === activePageIndex),
    [data?.pages, activePageIndex],
  );

  const activePdfPageNumber = (() => {
    if (!currentPageMeta?.backgroundUrl || !data?.files.length) return 1;
    const match = data.files.find((f) => f.fileUrl === currentPageMeta.backgroundUrl);
    return match?.currentPage ?? 1;
  })();

  const connectedStudentIds = useMemo(
    () => participants.filter((p) => p.role === "student" && p.connected).map((p) => p.userId),
    [participants],
  );

  const handleEmitOp = (opId: string, opType: WhiteboardOpType, payload: WhiteboardOpPayload) => {
    if (!data) return;
    // تحديث متفائل فوري لسلاسة الرسم بدون أي تجمّد
    const optimistic: WhiteboardOpRecord = {
      seq: Date.now(),
      opId,
      pageIndex: activePageIndex,
      actorUserId: data.selfUserId,
      opType,
      payload,
      createdAt: new Date().toISOString(),
    };
    setLiveOps((prev) => {
      const idx = prev.findIndex((o) => o.opId === opId);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = optimistic;
        return next;
      }
      return [...prev, optimistic];
    });
    const sent = sendWs({ type: "wb.op", pageIndex: activePageIndex, opId, opType, payload });
    if (!sent) {
      void appendOpMut.mutateAsync({ sessionId, pageIndex: activePageIndex, opId, opType, payload }).catch(() => undefined);
    }
  };

  const handleSwitchPage = (idx: number) => {
    setLivePageIndex(idx);
    if (!sendWs({ type: "wb.page_change", pageIndex: idx })) {
      void changePageMut.mutateAsync({ sessionId, action: "switch", pageIndex: idx }).catch(() => undefined);
    }
  };

  const handleAddPage = (bgType: BoardBackgroundType) => {
    if (!sendWs({ type: "wb.add_page", backgroundType: bgType })) {
      void changePageMut.mutateAsync({ sessionId, action: "add", backgroundType: bgType }).then(() => roomQuery.refetch());
    }
  };

  const handleSendChat = async () => {
    const body = chatInput.trim();
    if (!body) return;
    setChatInput("");
    if (!sendWs({ type: "chat.send", kind: chatKind, body })) {
      await sendMsgMut.mutateAsync({ sessionId, kind: chatKind, body }).catch(() => undefined);
    }
  };

  const handleToggleHand = async () => {
    const next = !handRaised;
    setHandRaised(next);
    if (!sendWs({ type: "presence.hand_raise", raised: next })) {
      await raiseHandMut.mutateAsync({ sessionId, raised: next }).catch(() => undefined);
    }
  };

  const handleCreatePoll = async () => {
    const opts = [pollOpt1, pollOpt2, pollOpt3].map((s) => s.trim()).filter(Boolean);
    if (pollQuestion.trim().length < 2 || opts.length < 2) {
      setRoomBanner("أدخل سؤال الاستطلاع وخيارين على الأقل.");
      return;
    }
    await createPollMut.mutateAsync({ sessionId, question: pollQuestion.trim(), options: opts });
    setPollQuestion("");
    setPollOpt1("");
    setPollOpt2("");
    setPollOpt3("");
    await roomQuery.refetch();
  };

  const handlePickAndUploadFile = () => {
    if (Platform.OS !== "web" || typeof document === "undefined" || !data) {
      setRoomBanner("الرفع المباشر من الجهاز متاح على المتصفح؛ يمكنك إدخال رابط ملف مرفوع مسبقاً.");
      return;
    }
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "application/pdf,image/png,image/jpeg,image/webp";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      if (file.size > 5 * 1024 * 1024) {
        setRoomBanner("الحد الأقصى لحجم الملف هو 5 ميجابايت.");
        return;
      }
      setUploadingFile(true);
      setRoomBanner("جارٍ رفع الملف بأمان إلى خادم المدرسة...");
      const reader = new FileReader();
      reader.onload = () => {
        const base64 = typeof reader.result === "string" ? reader.result : "";
        void fetch("/api/uploads", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fileName: file.name,
            mimeType: file.type || "application/pdf",
            dataBase64: base64,
            scope: "library",
            schoolId: data.session.schoolId,
          }),
        })
          .then(async (res) => {
            const j = (await res.json().catch(() => ({}))) as { url?: string; message?: string };
            if (!res.ok || !j.url) throw new Error(j.message || "تعذر رفع الملف.");
            const detectedType: "pdf" | "image" = file.type === "application/pdf" ? "pdf" : "image";
            await shareFileMut.mutateAsync({
              sessionId,
              title: fileTitle.trim() || file.name.replace(/\.[^.]+$/, ""),
              fileType: detectedType,
              fileUrl: j.url,
              pageCount: detectedType === "pdf" ? 20 : 1,
              setAsBoardPage: true,
            });
            setFileTitle("");
            setFileUrl("");
            setRoomBanner(`تم رفع «${file.name}» وعرضه مباشرة على السبورة لجميع الطلاب.`);
            await roomQuery.refetch();
          })
          .catch((err) => {
            setRoomBanner(err instanceof Error ? err.message : "تعذر رفع الملف حالياً.");
          })
          .finally(() => {
            setUploadingFile(false);
          });
      };
      reader.readAsDataURL(file);
    };
    input.click();
  };

  const handleShareFile = async () => {
    if (!fileTitle.trim() || !fileUrl.trim()) {
      setRoomBanner("أدخل عنوان الملف ورابطه (PDF أو صورة أو عرض).");
      return;
    }
    await shareFileMut.mutateAsync({
      sessionId,
      title: fileTitle.trim(),
      fileType,
      fileUrl: fileUrl.trim(),
      setAsBoardPage: true,
    });
    setFileTitle("");
    setFileUrl("");
    setRoomBanner("تمت مشاركة الملف ومزامنته مع جميع الطلاب على السبورة.");
    await roomQuery.refetch();
  };

  const formatDuration = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  };

  if (roomQuery.isLoading) {
    return (
      <View style={styles.centerBox}>
        <Text style={styles.centerTitle}>جارٍ الاتصال بغرفة الفصل المباشر والسبورة الذكية...</Text>
      </View>
    );
  }

  if (roomQuery.error || !data) {
    return (
      <View style={styles.centerBox}>
        <MaterialIcons name="lock" size={32} color={danger} />
        <Text style={styles.centerTitle}>تعذر الدخول إلى الحصة المباشرة</Text>
        <Text style={styles.centerSub}>
          {roomQuery.error?.message || "تأكد من أنك مسجّل في الصف والشعبة المصرح لهما بهذه الحصة."}
        </Text>
        <Pressable onPress={onLeave} style={styles.leaveBtn}>
          <Text style={styles.leaveBtnText}>العودة لقائمة الفصول</Text>
        </Pressable>
      </View>
    );
  }

  const stMeta = LIVE_STATUS_META[data.session.status] ?? LIVE_STATUS_META.scheduled;

  const sidePanel = (
    <View style={[styles.sidePanel, isWide ? { width: 340 } : { width: "100%" }]}>
      <LiveWebRtcMediaPanel
        sessionId={sessionId}
        isHost={isHost}
        canSpeak={canSpeak}
        mediaTransport={data.mediaTransport}
        livekitUrl={data.livekitUrl}
        iceServers={data.iceServers}
        connectedStudentIds={connectedStudentIds}
        remoteMediaState={mediaState}
        recordingStatus={recordingStatus}
        savedRecordingUrl={data.session.recordingUrl}
        incomingSignals={incomingSignals}
        hostUserId={data.session.teacherId}
        onRequestLiveKitToken={() => issueLiveKitMut.mutateAsync({ sessionId })}
        onSendWs={(m) => {
          sendWs(m);
        }}
        onRecordingStateChange={(status, consent, localUrl) => {
          setLiveRecordingStatus(status);
          void updateRecMut.mutateAsync({
            sessionId,
            status,
            consent,
            recordingUrl: localUrl ?? null,
            durationSec: computeElapsedSec(data.session.startedAt),
          });
        }}
      />

      {/* تبويبات التفاعل الجانبية */}
      <View style={styles.sideTabs}>
        {(
          [
            { id: "chat", label: "المحادثة", icon: "chat" },
            { id: "participants", label: `الحضور (${participants.length})`, icon: "groups" },
            { id: "polls", label: "استطلاع", icon: "poll" },
            { id: "files", label: "الملفات", icon: "attach-file" },
            { id: "notes", label: "ملاحظاتي", icon: "note" },
          ] as { id: SideTab; label: string; icon: keyof typeof MaterialIcons.glyphMap }[]
        ).map((t) => (
          <Pressable
            key={t.id}
            onPress={() => setSideTab(t.id)}
            style={[styles.sideTabBtn, sideTab === t.id && styles.sideTabBtnActive]}
          >
            <MaterialIcons name={t.icon} size={14} color={sideTab === t.id ? navy : muted} />
            <Text style={[styles.sideTabText, sideTab === t.id && { color: navy }]}>{t.label}</Text>
          </Pressable>
        ))}
      </View>

      <ScrollView style={styles.sideBody} contentContainerStyle={{ gap: 8, paddingBottom: 14 }}>
        {sideTab === "chat" ? (
          <>
            {isHost ? (
              <Pressable
                onPress={async () => {
                  const next = !chatEnabled;
                  setLiveChatEnabled(next);
                  if (!sendWs({ type: "chat.toggle", enabled: next })) {
                    await toggleChatMut.mutateAsync({ sessionId, enabled: next });
                  }
                }}
                style={styles.toggleRowBtn}
              >
                <Text style={styles.toggleRowText}>
                  {chatEnabled ? "إغلاق محادثة الطلاب مؤقتاً" : "فتح محادثة الطلاب"}
                </Text>
              </Pressable>
            ) : null}

            {messages.length === 0 ? (
              <Text style={styles.mutedCenter}>لا توجد رسائل أو أسئلة بعد.</Text>
            ) : (
              messages.map((m) => (
                <View key={m.id} style={[styles.msgBubble, m.kind === "question" && styles.questionBubble]}>
                  <Text style={styles.msgSender}>
                    {m.senderName} {m.kind === "question" ? "• سؤال للمعلم" : ""}
                  </Text>
                  <Text style={styles.msgBody}>{m.body}</Text>
                </View>
              ))
            )}

            {chatEnabled || isHost ? (
              <View style={styles.chatComposer}>
                <View style={styles.chatKindRow}>
                  <Pressable
                    onPress={() => setChatKind("chat")}
                    style={[styles.kindChip, chatKind === "chat" && styles.kindChipActive]}
                  >
                    <Text style={[styles.kindText, chatKind === "chat" && { color: "#fff" }]}>رسالة</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setChatKind("question")}
                    style={[styles.kindChip, chatKind === "question" && styles.kindChipActive]}
                  >
                    <Text style={[styles.kindText, chatKind === "question" && { color: "#fff" }]}>سؤال للمعلم</Text>
                  </Pressable>
                </View>
                <View style={styles.chatInputRow}>
                  <Pressable onPress={() => void handleSendChat()} style={styles.sendBtn}>
                    <MaterialIcons name="send" size={16} color="#fff" />
                  </Pressable>
                  <TextInput
                    value={chatInput}
                    onChangeText={setChatInput}
                    placeholder="اكتب رسالتك أو سؤالك هنا..."
                    placeholderTextColor="#738299"
                    style={styles.chatInput}
                    textAlign="right"
                    onSubmitEditing={() => void handleSendChat()}
                  />
                </View>
              </View>
            ) : (
              <Text style={styles.mutedCenter}>أغلق المعلم المحادثة حالياً.</Text>
            )}
          </>
        ) : null}

        {sideTab === "participants" ? (
          <>
            {participants.map((p) => (
              <View key={p.userId} style={styles.partRow}>
                {isHost && p.role === "student" ? (
                  <View style={styles.partActions}>
                    <Pressable
                      onPress={async () => {
                        const target = p.canDraw ? null : p.userId;
                        setLiveStudentDrawUserId(target);
                        if (!sendWs({ type: "wb.grant_draw", studentUserId: target, durationMinutes: 10 })) {
                          await setDrawMut.mutateAsync({ sessionId, studentUserId: target, durationMinutes: 10 });
                        }
                      }}
                      style={[styles.permBtn, p.canDraw && styles.permBtnOn]}
                    >
                      <MaterialIcons name="edit" size={14} color={p.canDraw ? navy : "#fff"} />
                    </Pressable>
                    <Pressable
                      onPress={async () => {
                        const target = p.canSpeak ? null : p.userId;
                        setLiveStudentMicUserId(target);
                        if (!sendWs({ type: "rtc.grant_mic", studentUserId: target })) {
                          await grantMicMut.mutateAsync({ sessionId, studentUserId: target });
                        }
                      }}
                      style={[styles.permBtn, p.canSpeak && styles.permBtnOn]}
                    >
                      <MaterialIcons name="mic" size={14} color={p.canSpeak ? navy : "#fff"} />
                    </Pressable>
                  </View>
                ) : null}

                <View style={{ flex: 1 }}>
                  <Text style={styles.partName}>
                    {p.handRaised ? "✋ " : ""}
                    {p.name} ({p.role === "teacher" ? "المعلم" : p.role === "admin" ? "إدارة" : "طالب"})
                  </Text>
                  <Text style={styles.partMeta}>
                    {p.connected ? "● متصل" : "○ غير متصل"} • اتصال: {Math.round(p.connectedSeconds / 60)}د • تفاعل فعلي:{" "}
                    {Math.round(p.engagedSeconds / 60)}د ({p.interactionCount} مشاركة)
                  </Text>
                </View>
              </View>
            ))}
          </>
        ) : null}

        {sideTab === "polls" ? (
          <>
            {isHost ? (
              <View style={styles.miniForm}>
                <Text style={styles.miniFormTitle}>إنشاء استطلاع / سؤال سريع</Text>
                <TextInput
                  value={pollQuestion}
                  onChangeText={setPollQuestion}
                  placeholder="نص السؤال السريع..."
                  style={styles.input}
                  textAlign="right"
                />
                <TextInput value={pollOpt1} onChangeText={setPollOpt1} placeholder="الخيار الأول" style={styles.input} textAlign="right" />
                <TextInput value={pollOpt2} onChangeText={setPollOpt2} placeholder="الخيار الثاني" style={styles.input} textAlign="right" />
                <TextInput value={pollOpt3} onChangeText={setPollOpt3} placeholder="الخيار الثالث (اختياري)" style={styles.input} textAlign="right" />
                <Pressable onPress={() => void handleCreatePoll()} style={styles.navyBtn}>
                  <Text style={styles.navyBtnText}>نشر السؤال للطلاب الآن</Text>
                </Pressable>
              </View>
            ) : null}

            {data.polls.map((poll) => (
              <View key={poll.id} style={styles.pollCard}>
                <Text style={styles.pollQ}>{poll.question}</Text>
                {poll.options.map((opt, idx) => {
                  const count = poll.counts[idx] ?? 0;
                  const pct = poll.totalVotes > 0 ? Math.round((count / poll.totalVotes) * 100) : 0;
                  const mine = poll.myVote === idx;
                  return (
                    <Pressable
                      key={`${poll.id}-${idx}`}
                      disabled={poll.status !== "open"}
                      onPress={() => void votePollMut.mutateAsync({ sessionId, pollId: poll.id, optionIndex: idx }).then(() => roomQuery.refetch())}
                      style={[styles.pollOpt, mine && styles.pollOptMine]}
                    >
                      <Text style={styles.pollPct}>{pct}% ({count})</Text>
                      <Text style={styles.pollOptText}>{opt}</Text>
                    </Pressable>
                  );
                })}
                {isHost && poll.status === "open" ? (
                  <Pressable
                    onPress={() => void closePollMut.mutateAsync({ sessionId, pollId: poll.id }).then(() => roomQuery.refetch())}
                    style={styles.toggleRowBtn}
                  >
                    <Text style={styles.toggleRowText}>إغلاق الاستطلاع وعرض النتيجة</Text>
                  </Pressable>
                ) : null}
              </View>
            ))}
          </>
        ) : null}

        {sideTab === "files" ? (
          <>
            {isHost ? (
              <View style={styles.miniForm}>
                <Text style={styles.miniFormTitle}>مشاركة ملف PDF أو صورة على السبورة</Text>
                {Platform.OS === "web" ? (
                  <Pressable
                    onPress={handlePickAndUploadFile}
                    disabled={uploadingFile}
                    style={[styles.navyBtn, { backgroundColor: sky }]}
                  >
                    <Text style={styles.navyBtnText}>
                      {uploadingFile ? "جارٍ رفع الملف..." : "رفع PDF أو صورة مباشرة من جهازك (حتى 5MB)"}
                    </Text>
                  </Pressable>
                ) : null}
                <View style={styles.chatKindRow}>
                  {(["pdf", "image", "presentation"] as const).map((ft) => (
                    <Pressable
                      key={ft}
                      onPress={() => setFileType(ft)}
                      style={[styles.kindChip, fileType === ft && styles.kindChipActive]}
                    >
                      <Text style={[styles.kindText, fileType === ft && { color: "#fff" }]}>
                        {ft === "pdf" ? "PDF" : ft === "image" ? "صورة" : "عرض"}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                <TextInput value={fileTitle} onChangeText={setFileTitle} placeholder="عنوان الملف أو صفحة الكتاب" style={styles.input} textAlign="right" />
                <TextInput value={fileUrl} onChangeText={setFileUrl} placeholder="رابط الملف (/uploads/... أو https://...)" style={styles.input} textAlign="right" />
                <Pressable onPress={() => void handleShareFile()} style={styles.navyBtn}>
                  <Text style={styles.navyBtnText}>مشاركة ومزامنة على السبورة</Text>
                </Pressable>
              </View>
            ) : null}

            {data.files.length === 0 ? (
              <Text style={styles.mutedCenter}>لم يشارك المعلم ملفات بعد في هذه الحصة.</Text>
            ) : (
              data.files.map((f) => (
                <View key={f.id} style={styles.pollCard}>
                  <Text style={styles.pollQ}>{f.title}</Text>
                  <Text style={styles.partMeta}>
                    النوع: {f.fileType.toUpperCase()} • الصفحة الحالية: {f.currentPage}/{f.pageCount}
                  </Text>
                  {isHost ? (
                    <View style={styles.chatKindRow}>
                      <Pressable
                        onPress={() => void syncFileMut.mutateAsync({ sessionId, fileId: f.id, currentPage: f.currentPage + 1 }).then(() => roomQuery.refetch())}
                        style={styles.kindChip}
                      >
                        <Text style={styles.kindText}>الصفحة التالية</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => void syncFileMut.mutateAsync({ sessionId, fileId: f.id, currentPage: Math.max(1, f.currentPage - 1) }).then(() => roomQuery.refetch())}
                        style={styles.kindChip}
                      >
                        <Text style={styles.kindText}>الصفحة السابقة</Text>
                      </Pressable>
                    </View>
                  ) : null}
                </View>
              ))
            )}

            {/* فتح ملفات ومراجع مكتبة المادة / الكتاب المدرسي مباشرة على السبورة */}
            {isHost && (subjectLibraryQuery.data?.length ?? 0) > 0 ? (
              <View style={styles.miniForm}>
                <Text style={styles.miniFormTitle}>فتح من مكتبة المادة / الكتاب المدرسي</Text>
                {(subjectLibraryQuery.data ?? []).slice(0, 6).map((res) => {
                  const href = res.externalUrl || (res.url ? resolveAttachmentHref(res.url) : null);
                  if (!href) return null;
                  const isPdf = href.toLowerCase().includes(".pdf") || res.resourceType === "reference";
                  return (
                    <View key={res.id} style={styles.pollCard}>
                      <Text style={styles.pollQ} numberOfLines={1}>{res.title}</Text>
                      <Pressable
                        onPress={() => {
                          void shareFileMut
                            .mutateAsync({
                              sessionId,
                              title: res.title,
                              fileType: isPdf ? "pdf" : "image",
                              fileUrl: href,
                              setAsBoardPage: true,
                            })
                            .then(() => {
                              setRoomBanner(`تم تحميل «${res.title}» من المكتبة مباشرة على السبورة!`);
                              void roomQuery.refetch();
                            });
                        }}
                        style={styles.kindChip}
                      >
                        <Text style={styles.kindText}>عرض على السبورة</Text>
                      </Pressable>
                    </View>
                  );
                })}
              </View>
            ) : null}
          </>
        ) : null}

        {sideTab === "notes" ? (
          <View style={styles.miniForm}>
            <Text style={styles.miniFormTitle}>ملاحظاتي الخاصة أثناء الشرح</Text>
            <TextInput
              value={personalNotes}
              onChangeText={setPersonalNotes}
              multiline
              numberOfLines={8}
              placeholder="دوّن أهم النقاط والقوانين والأسئلة هنا أثناء الحصة..."
              style={[styles.input, { minHeight: 160, textAlignVertical: "top" }]}
              textAlign="right"
            />
          </View>
        ) : null}
      </ScrollView>
    </View>
  );

  return (
    <View style={styles.root}>
      {/* الشريط العلوي لمعلومات الحصة والاتصال */}
      <View style={styles.topBar}>
        <View style={styles.topActions}>
          <Pressable onPress={onLeave} style={styles.exitBtn}>
            <MaterialIcons name="logout" size={16} color="#fff" />
            <Text style={styles.exitText}>خروج</Text>
          </Pressable>
          <Pressable
            onPress={() => setBoardFocusMode((v) => !v)}
            style={styles.iconPillBtn}
          >
            <MaterialIcons name={boardFocusMode ? "fullscreen-exit" : "fullscreen"} size={17} color={navy} />
          </Pressable>
          {isHost ? (
            <Pressable
              onPress={() => setShowReportModal(true)}
              style={[styles.handBtn, { backgroundColor: gold }]}
            >
              <MaterialIcons name="auto-awesome" size={15} color={navy} />
              <Text style={[styles.handText, { color: navy }]}>التقرير + AI + واجب</Text>
            </Pressable>
          ) : null}
          {!isHost ? (
            <Pressable
              onPress={() => void handleToggleHand()}
              style={[styles.handBtn, handRaised && styles.handBtnActive]}
            >
              <MaterialIcons name="pan-tool" size={15} color={handRaised ? navy : "#fff"} />
              <Text style={[styles.handText, handRaised && { color: navy }]}>
                {handRaised ? "تم رفع اليد" : "رفع اليد"}
              </Text>
            </Pressable>
          ) : data.session.status !== "live" ? (
            <Pressable
              onPress={() => void startMut.mutateAsync({ sessionId }).then(() => roomQuery.refetch())}
              style={[styles.handBtn, { backgroundColor: okGreen }]}
            >
              <Text style={styles.handText}>بدء البث الآن</Text>
            </Pressable>
          ) : (
            <Pressable
              onPress={() =>
                void endMut
                  .mutateAsync({ sessionId, recordingDurationSec: computeElapsedSec(data.session.startedAt) })
                  .then(() => {
                    void roomQuery.refetch();
                    onLeave();
                  })
              }
              style={[styles.handBtn, { backgroundColor: danger }]}
            >
              <Text style={styles.handText}>إنهاء الحصة وحفظ السبورة</Text>
            </Pressable>
          )}
        </View>

        <View style={styles.topInfo}>
          <View style={styles.statusRow}>
            <View style={[styles.wsDot, { backgroundColor: wsState === "connected" ? "#22C55E" : gold }]} />
            <LiveElapsedTimerText startedAt={data.session.startedAt} wsState={wsState} />
            <View style={[styles.statusBadge, { backgroundColor: stMeta.bg }]}>
              <Text style={[styles.statusText, { color: stMeta.color }]}>{stMeta.label}</Text>
            </View>
          </View>
          <Text style={styles.sessionTitle} numberOfLines={1}>
            {data.session.subjectName} — {data.session.title}
          </Text>
          <Text style={styles.sessionMeta} numberOfLines={1}>
            {data.session.className} {data.session.section ? `(${data.session.section})` : ""} • المعلم: {data.session.teacherName} • الرمز: {data.session.roomCode}
          </Text>
        </View>
      </View>

      {roomBanner ? (
        <Pressable onPress={() => setRoomBanner(null)} style={styles.banner}>
          <Text style={styles.bannerText}>{roomBanner}</Text>
        </Pressable>
      ) : null}

      {/* مساحة العمل الرئيسية (تتكيف تلقائياً للويب والهاتف والوضع الأفقي) */}
      <View style={[styles.workspace, isWide && !boardFocusMode ? styles.workspaceRow : styles.workspaceCol]}>
        <View style={styles.boardCol}>
          <SmartWhiteboardCanvas
            canDraw={canDraw}
            isHost={isHost}
            activePageIndex={activePageIndex}
            pageCount={pageCount}
            backgroundType={currentPageMeta?.backgroundType ?? "blank"}
            backgroundUrl={currentPageMeta?.backgroundUrl ?? null}
            pdfPageNumber={activePdfPageNumber}
            sessionTitle={data.session.title}
            remotePointer={remotePointer}
            ops={ops}
            onEmitOp={handleEmitOp}
            onEmitPointer={(x, y, active) => {
              sendWs({ type: "wb.pointer", x, y, active });
            }}
            onSwitchPage={handleSwitchPage}
            onAddPage={handleAddPage}
            compact={!isWide}
          />
        </View>

        {/* نُخفي اللوحة الجانبية بدل فك تركيبها حتى لا ينقطع بث WebRTC/LiveKit والتسجيل */}
        <View style={!boardFocusMode && !isLandscapePhone ? undefined : { display: "none" }}>{sidePanel}</View>
      </View>

      {isHost ? (
        <LiveSessionReportAndAiModal
          sessionId={sessionId}
          visible={showReportModal}
          onClose={() => setShowReportModal(false)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#F4F8FD", gap: 8, padding: 10 },
  topBar: {
    backgroundColor: navy,
    borderRadius: 16,
    padding: 12,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  topInfo: { flex: 1, minWidth: 220, alignItems: "flex-end" },
  statusRow: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 3 },
  wsDot: { width: 8, height: 8, borderRadius: 99 },
  timerText: { color: "#C8DAF0", fontSize: 11, fontWeight: "700" },
  statusBadge: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  statusText: { fontSize: 10, fontWeight: "900" },
  sessionTitle: { color: "#fff", fontSize: 15, fontWeight: "900", textAlign: "right" },
  sessionMeta: { color: "#B8D3F4", fontSize: 11, fontWeight: "600", textAlign: "right" },
  topActions: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
  exitBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "rgba(255,255,255,0.16)",
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  exitText: { color: "#fff", fontSize: 11, fontWeight: "800" },
  iconPillBtn: { backgroundColor: gold, borderRadius: 10, padding: 7 },
  handBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: sky,
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  handBtnActive: { backgroundColor: gold },
  handText: { color: "#fff", fontSize: 11, fontWeight: "900" },
  banner: { backgroundColor: "#FEF5DB", borderWidth: 1, borderColor: gold, borderRadius: 10, padding: 8 },
  bannerText: { color: navy, fontSize: 12, fontWeight: "800", textAlign: "right" },
  workspace: { flex: 1, gap: 10 },
  workspaceRow: { flexDirection: "row" },
  workspaceCol: { flexDirection: "column" },
  boardCol: { flex: 1, minHeight: 400 },
  sidePanel: { backgroundColor: "#fff", borderRadius: 16, borderWidth: 1, borderColor: "#D5DFEC", padding: 10, gap: 8, maxHeight: 720 },
  sideTabs: { flexDirection: "row", flexWrap: "wrap", gap: 4, justifyContent: "flex-end" },
  sideTabBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "#EFF4FA",
    borderRadius: 9,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  sideTabBtnActive: { backgroundColor: gold },
  sideTabText: { color: muted, fontSize: 10, fontWeight: "800" },
  sideBody: { flex: 1, maxHeight: 380 },
  toggleRowBtn: {
    backgroundColor: "#EFF4FA",
    borderWidth: 1,
    borderColor: "#D5DFEC",
    borderRadius: 9,
    paddingVertical: 7,
    alignItems: "center",
  },
  toggleRowText: { color: navy, fontSize: 11, fontWeight: "800" },
  mutedCenter: { color: muted, fontSize: 11, textAlign: "center", paddingVertical: 14 },
  msgBubble: { backgroundColor: "#EFF4FA", borderRadius: 10, padding: 8, borderWidth: 1, borderColor: "#D5DFEC" },
  questionBubble: { backgroundColor: "#FFFBF0", borderColor: gold },
  msgSender: { color: sky, fontSize: 10, fontWeight: "900", textAlign: "right" },
  msgBody: { color: ink, fontSize: 12, fontWeight: "600", textAlign: "right", marginTop: 2 },
  chatComposer: { gap: 6, marginTop: 6 },
  chatKindRow: { flexDirection: "row", gap: 6, justifyContent: "flex-end" },
  kindChip: { backgroundColor: "#EFF4FA", borderRadius: 8, paddingHorizontal: 9, paddingVertical: 5 },
  kindChipActive: { backgroundColor: navy },
  kindText: { color: ink, fontSize: 10, fontWeight: "800" },
  chatInputRow: { flexDirection: "row", gap: 6, alignItems: "center" },
  chatInput: {
    flex: 1,
    backgroundColor: "#EFF4FA",
    borderWidth: 1,
    borderColor: "#D5DFEC",
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    color: ink,
    fontSize: 12,
  },
  sendBtn: { backgroundColor: navy, borderRadius: 10, padding: 9 },
  partRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    backgroundColor: "#F6F9FD",
    borderRadius: 10,
    padding: 8,
    borderWidth: 1,
    borderColor: "#E3ECF7",
  },
  partActions: { flexDirection: "row", gap: 5 },
  permBtn: { backgroundColor: navy, borderRadius: 8, padding: 6 },
  permBtnOn: { backgroundColor: gold },
  partName: { color: ink, fontSize: 12, fontWeight: "800", textAlign: "right" },
  partMeta: { color: muted, fontSize: 10, fontWeight: "600", textAlign: "right", marginTop: 2 },
  miniForm: { gap: 7, backgroundColor: "#F6F9FD", borderRadius: 12, padding: 10, borderWidth: 1, borderColor: "#D5DFEC" },
  miniFormTitle: { color: navy, fontSize: 12, fontWeight: "900", textAlign: "right" },
  input: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#D5DFEC",
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 8,
    color: ink,
    fontSize: 12,
  },
  navyBtn: { backgroundColor: navy, borderRadius: 10, paddingVertical: 9, alignItems: "center" },
  navyBtnText: { color: "#fff", fontSize: 11, fontWeight: "900" },
  pollCard: { backgroundColor: "#F6F9FD", borderRadius: 12, padding: 10, borderWidth: 1, borderColor: "#D5DFEC", gap: 6 },
  pollQ: { color: navy, fontSize: 12, fontWeight: "900", textAlign: "right" },
  pollOpt: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#D5DFEC",
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  pollOptMine: { borderColor: sky, backgroundColor: "#EBF1FC" },
  pollOptText: { color: ink, fontSize: 12, fontWeight: "700", textAlign: "right" },
  pollPct: { color: sky, fontSize: 11, fontWeight: "900" },
  centerBox: {
    margin: 20,
    backgroundColor: "#fff",
    borderRadius: 16,
    padding: 24,
    alignItems: "center",
    gap: 10,
    borderWidth: 1,
    borderColor: "#D5DFEC",
  },
  centerTitle: { color: navy, fontSize: 16, fontWeight: "900", textAlign: "center" },
  centerSub: { color: muted, fontSize: 12, textAlign: "center", lineHeight: 19 },
  leaveBtn: { backgroundColor: navy, borderRadius: 10, paddingHorizontal: 16, paddingVertical: 10 },
  leaveBtnText: { color: "#fff", fontSize: 12, fontWeight: "900" },
});
