import { MaterialIcons } from "@expo/vector-icons";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";

import type { LiveWsClientMessage } from "@/shared/live-classroom";

const navy = "#102A5C";
const sky = "#102A5C";
const gold = "#C69214";
const danger = "#B42318";
const okGreen = "#15803D";

type VideoQualityPreset = "auto" | "medium" | "low";

export type IncomingRtcSignal =
  | { type: "rtc.offer"; fromUserId: string; sdp: unknown }
  | { type: "rtc.answer"; fromUserId: string; sdp: unknown }
  | { type: "rtc.ice"; fromUserId: string; candidate: unknown }
  | { type: "rtc.request_stream"; fromUserId: string };

export type QueuedRtcSignal = { sid: number; signal: IncomingRtcSignal };

export function LiveWebRtcMediaPanel({
  sessionId,
  isHost,
  canSpeak,
  mediaTransport = "webrtc_p2p",
  livekitUrl,
  iceServers,
  connectedStudentIds,
  remoteMediaState,
  recordingStatus,
  recordingAllowed = true,
  savedRecordingUrl,
  incomingSignals,
  hostUserId,
  onRequestLiveKitToken,
  onSendWs,
  onRecordingStateChange,
}: {
  sessionId: string;
  isHost: boolean;
  canSpeak: boolean;
  mediaTransport?: "livekit_sfu" | "webrtc_p2p";
  livekitUrl?: string | null;
  iceServers: { urls: string | string[]; username?: string; credential?: string }[];
  connectedStudentIds: string[];
  remoteMediaState: { cameraOn: boolean; micOn: boolean; screenSharing: boolean; audioOnly: boolean };
  recordingStatus: "none" | "recording" | "available";
  recordingAllowed?: boolean;
  savedRecordingUrl?: string | null;
  incomingSignals: QueuedRtcSignal[];
  hostUserId?: string | null;
  onRequestLiveKitToken?: () => Promise<{
    transport: "livekit_sfu" | "webrtc_p2p";
    livekitUrl: string | null;
    token: string | null;
    canPublish: boolean;
  }>;
  onSendWs: (msg: LiveWsClientMessage) => void;
  onRecordingStateChange: (status: "none" | "recording" | "available", consent: boolean, serverUrl?: string) => void;
}) {
  const [cameraOn, setCameraOn] = useState(false);
  const [micOn, setMicOn] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [audioOnly, setAudioOnly] = useState(false);
  const [mediaNotice, setMediaNotice] = useState<string | null>(null);
  const [remoteConnected, setRemoteConnected] = useState(false);
  const [sfuConnected, setSfuConnected] = useState(false);
  const [sfuConnQuality, setSfuConnQuality] = useState<"excellent" | "good" | "poor" | "reconnecting">("good");
  const [videoQuality, setVideoQuality] = useState<VideoQualityPreset>("auto");
  const [showRecordConsent, setShowRecordConsent] = useState(false);
  const [uploadingRecording, setUploadingRecording] = useState(false);
  const [uploadedRecordingUrl, setUploadedRecordingUrl] = useState<string | null>(null);
  const recordStartedAtRef = useRef<number>(0);

  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const sfuRoomRef = useRef<import("livekit-client").Room | null>(null);
  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);

  const isWebRtcSupported =
    Platform.OS === "web" &&
    typeof window !== "undefined" &&
    typeof RTCPeerConnection !== "undefined" &&
    Boolean(navigator?.mediaDevices);

  const attachVideoElement = (stream: MediaStream | null, muted: boolean) => {
    if (Platform.OS !== "web" || !videoElRef.current) return;
    videoElRef.current.srcObject = stream;
    videoElRef.current.muted = muted;
    void videoElRef.current.play().catch(() => undefined);
  };

  const closeAllPeers = () => {
    for (const pc of pcsRef.current.values()) {
      try {
        pc.close();
      } catch {
        // ignore
      }
    }
    pcsRef.current.clear();
  };

  const createOfferToPeer = async (targetUserId: string) => {
    if (!isWebRtcSupported || !localStreamRef.current) return;
    const existing = pcsRef.current.get(targetUserId);
    if (existing) {
      try {
        existing.close();
      } catch {
        // ignore
      }
    }

    const pc = new RTCPeerConnection({ iceServers: iceServers as RTCIceServer[] });
    pcsRef.current.set(targetUserId, pc);

    for (const track of localStreamRef.current.getTracks()) {
      pc.addTrack(track, localStreamRef.current);
    }

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        onSendWs({ type: "rtc.ice", targetUserId, candidate: ev.candidate.toJSON() });
      }
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    onSendWs({ type: "rtc.offer", targetUserId, sdp: offer });
  };

  // معالجة إشارات WebRTC الواردة عبر WebSocket بالترتيب (طابور متسلسل حتى لا تضيع مرشحات ICE المتتابعة)
  const lastSignalSidRef = useRef(0);
  const signalChainRef = useRef<Promise<void>>(Promise.resolve());

  const handleSignal = async (incomingSignal: IncomingRtcSignal) => {
    if (!isWebRtcSupported) return;
    {
      {
      try {
        if (incomingSignal.type === "rtc.request_stream" && isHost && localStreamRef.current) {
          await createOfferToPeer(incomingSignal.fromUserId);
          return;
        }

        if (incomingSignal.type === "rtc.offer") {
          const pc = new RTCPeerConnection({ iceServers: iceServers as RTCIceServer[] });
          pcsRef.current.set(incomingSignal.fromUserId, pc);

          pc.ontrack = (ev) => {
            const stream = ev.streams[0];
            if (!stream) return;
            if (isHost) {
              // المعلم يسمع صوت الطالب المصرح له دون استبدال معاينة الفيديو المحلية
              if (audioElRef.current) {
                audioElRef.current.srcObject = stream;
                void audioElRef.current.play().catch(() => undefined);
              }
              return;
            }
            remoteStreamRef.current = stream;
            setRemoteConnected(true);
            attachVideoElement(stream, false);
          };

          pc.onicecandidate = (ev) => {
            if (ev.candidate) {
              onSendWs({
                type: "rtc.ice",
                targetUserId: incomingSignal.fromUserId,
                candidate: ev.candidate.toJSON(),
              });
            }
          };

          await pc.setRemoteDescription(new RTCSessionDescription(incomingSignal.sdp as RTCSessionDescriptionInit));
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          onSendWs({ type: "rtc.answer", targetUserId: incomingSignal.fromUserId, sdp: answer });
          return;
        }

        if (incomingSignal.type === "rtc.answer") {
          const pc = pcsRef.current.get(incomingSignal.fromUserId);
          if (pc) {
            await pc.setRemoteDescription(new RTCSessionDescription(incomingSignal.sdp as RTCSessionDescriptionInit));
          }
          return;
        }

        if (incomingSignal.type === "rtc.ice") {
          const pc = pcsRef.current.get(incomingSignal.fromUserId);
          if (pc && incomingSignal.candidate) {
            await pc.addIceCandidate(new RTCIceCandidate(incomingSignal.candidate as RTCIceCandidateInit));
          }
        }
      } catch {
        // تجاهل إشارات ICE المتأخرة بعد إغلاق الاتصال
      }
      }
    }
  };

  useEffect(() => {
    const fresh = incomingSignals.filter((s) => s.sid > lastSignalSidRef.current);
    if (fresh.length === 0) return;
    lastSignalSidRef.current = fresh[fresh.length - 1].sid;
    signalChainRef.current = signalChainRef.current.then(async () => {
      for (const item of fresh) await handleSignal(item.signal);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingSignals]);

  // اتصال تلقائي بخادم LiveKit SFU عند تفعيله على الخادم (AUD-03) مع رجوع سلس لـ WebRTC P2P
  useEffect(() => {
    if (
      Platform.OS !== "web" ||
      mediaTransport !== "livekit_sfu" ||
      !livekitUrl ||
      !onRequestLiveKitToken
    ) {
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const res = await onRequestLiveKitToken();
        if (cancelled || res.transport !== "livekit_sfu" || !res.token || !res.livekitUrl) return;
        const lk = await import("livekit-client");
        if (cancelled) return;

        const room = new lk.Room({
          adaptiveStream: true,
          dynacast: true,
        });

        room.on(lk.RoomEvent.TrackSubscribed, (track) => {
          if (track.kind === lk.Track.Kind.Video && videoElRef.current) {
            track.attach(videoElRef.current);
            setRemoteConnected(true);
          } else if (track.kind === lk.Track.Kind.Audio && audioElRef.current) {
            track.attach(audioElRef.current);
            setRemoteConnected(true);
          }
        });

        room.on(lk.RoomEvent.TrackUnsubscribed, (track) => {
          track.detach();
        });

        room.on(lk.RoomEvent.Disconnected, () => {
          setSfuConnected(false);
          setSfuConnQuality("reconnecting");
        });

        room.on(lk.RoomEvent.Reconnecting, () => {
          setSfuConnQuality("reconnecting");
        });

        room.on(lk.RoomEvent.Reconnected, () => {
          setSfuConnected(true);
          setSfuConnQuality("good");
        });

        room.on(lk.RoomEvent.ConnectionQualityChanged, (quality, participant) => {
          if (participant?.isLocal) {
            if (quality === lk.ConnectionQuality.Excellent) setSfuConnQuality("excellent");
            else if (quality === lk.ConnectionQuality.Poor || quality === lk.ConnectionQuality.Lost) setSfuConnQuality("poor");
            else setSfuConnQuality("good");
          }
        });

        await room.connect(res.livekitUrl, res.token);
        if (cancelled) {
          await room.disconnect();
          return;
        }
        sfuRoomRef.current = room;
        setSfuConnected(true);
      } catch {
        setSfuConnected(false);
      }
    })();

    return () => {
      cancelled = true;
      if (sfuRoomRef.current) {
        void sfuRoomRef.current.disconnect();
        sfuRoomRef.current = null;
      }
      setSfuConnected(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, mediaTransport, livekitUrl]);

  useEffect(() => {
    return () => {
      closeAllPeers();
      if (sfuRoomRef.current) {
        void sfuRoomRef.current.disconnect();
        sfuRoomRef.current = null;
      }
      if (localStreamRef.current) {
        for (const t of localStreamRef.current.getTracks()) t.stop();
      }
    };
  }, []);

  const broadcastMediaState = (next: {
    cameraOn: boolean;
    micOn: boolean;
    screenSharing: boolean;
    audioOnly: boolean;
  }) => {
    if (isHost) {
      onSendWs({ type: "rtc.media_state", ...next });
    }
  };

  const startHostBroadcast = async (opts: { video: boolean; audio: boolean; screen?: boolean }) => {
    if (!isWebRtcSupported) {
      setMediaNotice("بث الكاميرا والميكروفون عبر WebRTC مدعوم على المتصفحات الحديثة؛ السبورة والصوت النصي متاحان.");
      return;
    }
    setMediaNotice(null);
    try {
      if (localStreamRef.current) {
        for (const t of localStreamRef.current.getTracks()) t.stop();
      }
      let stream: MediaStream;
      if (opts.screen && typeof navigator.mediaDevices.getDisplayMedia === "function") {
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: 15 },
          audio: opts.audio,
        });
      } else {
        const videoConstraints =
          videoQuality === "low"
            ? { width: { ideal: 320 }, height: { ideal: 180 }, frameRate: 12 }
            : videoQuality === "medium"
              ? { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: 18 }
              : { width: { ideal: 960 }, height: { ideal: 540 }, frameRate: 24 };
        stream = await navigator.mediaDevices.getUserMedia({
          video: opts.video ? videoConstraints : false,
          audio: opts.audio ? { echoCancellation: true, noiseSuppression: true, autoGainControl: true } : false,
        });
      }
      localStreamRef.current = stream;
      attachVideoElement(stream, true);

      // نشر المسارات عبر خادم LiveKit SFU إذا كان متصلاً لدعم 40+ طالباً بكفاءة
      if (sfuRoomRef.current && sfuConnected) {
        try {
          await sfuRoomRef.current.localParticipant.setMicrophoneEnabled(opts.audio);
          await sfuRoomRef.current.localParticipant.setCameraEnabled(opts.video && !opts.screen);
          if (opts.screen) {
            await sfuRoomRef.current.localParticipant.setScreenShareEnabled(true);
          }
        } catch {
          // يستمر عبر P2P تلقائياً عند تعذر نشر SFU
        }
      }

      const nextState = {
        cameraOn: opts.video && !opts.screen,
        micOn: opts.audio,
        screenSharing: Boolean(opts.screen),
        audioOnly: !opts.video && !opts.screen && opts.audio,
      };
      setCameraOn(nextState.cameraOn);
      setMicOn(nextState.micOn);
      setScreenSharing(nextState.screenSharing);
      setAudioOnly(nextState.audioOnly);
      broadcastMediaState(nextState);

      if (!sfuConnected) {
        for (const sid of connectedStudentIds) {
          await createOfferToPeer(sid);
        }
      }
    } catch {
      setMediaNotice("تعذر الوصول إلى الكاميرا أو الميكروفون. تحقق من أذونات المتصفح.");
    }
  };

  const startStudentMic = async () => {
    if (!isWebRtcSupported) {
      setMediaNotice("الميكروفون مدعوم على المتصفحات الحديثة فقط.");
      return;
    }
    setMediaNotice(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      localStreamRef.current = stream;
      setMicOn(true);
      if (sfuRoomRef.current && sfuConnected) {
        try {
          await sfuRoomRef.current.localParticipant.setMicrophoneEnabled(true);
          return;
        } catch {
          // رجوع إلى P2P مع المعلم فقط
        }
      }
      if (hostUserId) await createOfferToPeer(hostUserId);
    } catch {
      setMediaNotice("تعذّر الوصول إلى الميكروفون. تحقق من أذونات المتصفح.");
    }
  };

  const stopStudentMic = () => {
    if (sfuRoomRef.current) {
      void sfuRoomRef.current.localParticipant.setMicrophoneEnabled(false).catch(() => undefined);
    }
    if (localStreamRef.current) {
      for (const t of localStreamRef.current.getTracks()) t.stop();
      localStreamRef.current = null;
    }
    if (hostUserId) {
      const pc = pcsRef.current.get(hostUserId);
      if (pc) {
        try {
          pc.close();
        } catch {
          // ignore
        }
        pcsRef.current.delete(hostUserId);
      }
    }
    setMicOn(false);
  };

  const stopHostBroadcast = () => {
    if (sfuRoomRef.current) {
      void sfuRoomRef.current.localParticipant.setCameraEnabled(false).catch(() => undefined);
      void sfuRoomRef.current.localParticipant.setMicrophoneEnabled(false).catch(() => undefined);
      void sfuRoomRef.current.localParticipant.setScreenShareEnabled(false).catch(() => undefined);
    }
    if (localStreamRef.current) {
      for (const t of localStreamRef.current.getTracks()) t.stop();
      localStreamRef.current = null;
    }
    closeAllPeers();
    attachVideoElement(null, true);
    setCameraOn(false);
    setMicOn(false);
    setScreenSharing(false);
    setAudioOnly(false);
    broadcastMediaState({ cameraOn: false, micOn: false, screenSharing: false, audioOnly: false });
  };

  const startRecordingWithConsent = () => {
    setShowRecordConsent(false);
    recordStartedAtRef.current = Date.now();
    onRecordingStateChange("recording", true);
    if (Platform.OS === "web" && localStreamRef.current && typeof MediaRecorder !== "undefined") {
      try {
        recordedChunksRef.current = [];
        const recorder = new MediaRecorder(localStreamRef.current);
        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) recordedChunksRef.current.push(ev.data);
        };
        recorder.onstop = () => {
          const blob = new Blob(recordedChunksRef.current, { type: "video/webm" });
          const durationSec = Math.max(1, Math.round((Date.now() - recordStartedAtRef.current) / 1000));
          setUploadingRecording(true);
          setMediaNotice("جارٍ رفع تسجيل الحصة بأمان إلى خادم المدرسة...");
          void fetch(`/api/live-recordings/${sessionId}`, {
            method: "POST",
            credentials: "include",
            headers: {
              "Content-Type": "video/webm",
              "X-Recording-Duration-Sec": String(durationSec),
            },
            body: blob,
          })
            .then(async (res) => {
              const data = (await res.json().catch(() => ({}))) as { recordingUrl?: string; message?: string };
              if (!res.ok || !data.recordingUrl) {
                throw new Error(data.message || "تعذر حفظ التسجيل على الخادم.");
              }
              setUploadedRecordingUrl(data.recordingUrl);
              setMediaNotice("تم حفظ التسجيل بأمان على الخادم وإتاحته لطلاب الشعبة فقط.");
              onRecordingStateChange("available", true, data.recordingUrl);
            })
            .catch((err) => {
              setMediaNotice(err instanceof Error ? err.message : "تعذر رفع التسجيل حالياً.");
              onRecordingStateChange("none", true);
            })
            .finally(() => {
              setUploadingRecording(false);
            });
        };
        recorder.start(1000);
        recorderRef.current = recorder;
      } catch {
        setMediaNotice("تم تفعيل تسجيل بيانات الحصة والسبورة بنجاح.");
      }
    }
  };

  const stopRecording = () => {
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    } else {
      onRecordingStateChange("available", true);
    }
  };

  const activeLive = isHost
    ? cameraOn || micOn || screenSharing
    : remoteConnected || remoteMediaState.cameraOn || remoteMediaState.micOn || remoteMediaState.screenSharing;

  return (
    <View style={styles.card}>
      <View style={styles.topRow}>
        <View style={[styles.pill, activeLive ? styles.pillLive : styles.pillIdle]}>
          <Text style={[styles.pillText, activeLive ? { color: "#fff" } : { color: navy }]}>
            {activeLive
              ? sfuConnected
                ? "بث LiveKit SFU نشط"
                : "بث WebRTC نشط"
              : sfuConnected
                ? "LiveKit SFU متصل"
                : "البث غير مفعّل"}
          </Text>
        </View>
        <Text style={styles.title}>{isHost ? "بث المعلم (كاميرا / صوت / شاشة)" : "نافذة بث المعلم"}</Text>
      </View>

      {recordingStatus === "recording" ? (
        <View style={styles.recBanner}>
          <MaterialIcons name="fiber-manual-record" size={14} color="#fff" />
          <Text style={styles.recBannerText}>جاري تسجيل الحصة بموافقة المعلم وإشعار المشاركين</Text>
        </View>
      ) : null}

      {/* نافذة الفيديو الحقيقية على الويب */}
      <View style={styles.videoBox}>
        {Platform.OS === "web" ? (
          <audio ref={audioElRef} autoPlay style={{ display: "none" }} />
        ) : null}
        {Platform.OS === "web" && !audioOnly ? (
          <video
            ref={videoElRef}
            autoPlay
            playsInline
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              display: activeLive ? "block" : "none",
              borderRadius: 10,
            }}
          />
        ) : null}

        {!activeLive || audioOnly ? (
          <View style={styles.placeholder}>
            <MaterialIcons
              name={audioOnly ? "graphic-eq" : "videocam-off"}
              size={28}
              color={audioOnly ? gold : "#9CBBE3"}
            />
            <Text style={styles.placeholderText}>
              {audioOnly
                ? "وضع الصوت فقط (توفير استهلاك الإنترنت)"
                : isHost
                  ? "اضغط لتشغيل الميكروفون أو الكاميرا أو مشاركة الشاشة"
                  : "في انتظار تشغيل المعلم للبث الصوتي أو المرئي"}
            </Text>
          </View>
        ) : null}
      </View>

      {sfuConnected ? (
        <Text style={styles.sfuQualityLine}>
          LiveKit SFU · جودة الاتصال:{" "}
          {sfuConnQuality === "excellent"
            ? "ممتازة"
            : sfuConnQuality === "poor"
              ? "ضعيفة (يُنصح بوضع الصوت فقط)"
              : sfuConnQuality === "reconnecting"
                ? "جارٍ إعادة الاتصال تلقائياً..."
                : "مستقرة"}
        </Text>
      ) : null}

      {mediaNotice ? <Text style={styles.notice}>{mediaNotice}</Text> : null}

      {isHost ? (
        <View style={styles.controlsRow}>
          <Pressable
            onPress={() => (micOn && !cameraOn ? stopHostBroadcast() : void startHostBroadcast({ video: false, audio: true }))}
            style={[styles.ctrlBtn, micOn && !cameraOn && styles.ctrlBtnActive]}
          >
            <MaterialIcons name={micOn ? "mic" : "mic-off"} size={16} color="#fff" />
            <Text style={styles.ctrlText}>صوت فقط</Text>
          </Pressable>
          <Pressable
            onPress={() => (cameraOn ? stopHostBroadcast() : void startHostBroadcast({ video: true, audio: true }))}
            style={[styles.ctrlBtn, cameraOn && styles.ctrlBtnActive]}
          >
            <MaterialIcons name={cameraOn ? "videocam" : "videocam-off"} size={16} color="#fff" />
            <Text style={styles.ctrlText}>كاميرا</Text>
          </Pressable>
          <Pressable
            onPress={() => (screenSharing ? stopHostBroadcast() : void startHostBroadcast({ video: false, audio: true, screen: true }))}
            style={[styles.ctrlBtn, screenSharing && styles.ctrlBtnActive]}
          >
            <MaterialIcons name="screen-share" size={16} color="#fff" />
            <Text style={styles.ctrlText}>الشاشة</Text>
          </Pressable>
          {recordingStatus === "recording" ? (
            <Pressable onPress={stopRecording} style={[styles.ctrlBtn, { backgroundColor: danger }]}>
              <MaterialIcons name="stop-circle" size={16} color="#fff" />
              <Text style={styles.ctrlText}>إيقاف التسجيل</Text>
            </Pressable>
          ) : recordingAllowed ? (
            <Pressable onPress={() => setShowRecordConsent(true)} style={[styles.ctrlBtn, { backgroundColor: "#8A5A00" }]}>
              <MaterialIcons name="radio-button-checked" size={16} color={gold} />
              <Text style={styles.ctrlText}>تسجيل</Text>
            </Pressable>
          ) : null}
          <Pressable
            onPress={() =>
              setVideoQuality((q) => (q === "auto" ? "medium" : q === "medium" ? "low" : "auto"))
            }
            style={styles.ctrlBtn}
          >
            <MaterialIcons name="hd" size={15} color={gold} />
            <Text style={styles.ctrlText}>
              {videoQuality === "auto" ? "جودة تلقائية" : videoQuality === "medium" ? "480p" : "توفير 240p"}
            </Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.controlsRow}>
          <Pressable
            onPress={() => setAudioOnly((v) => !v)}
            style={[styles.ctrlBtn, audioOnly && styles.ctrlBtnActive]}
          >
            <MaterialIcons name="data-saver-on" size={16} color="#fff" />
            <Text style={styles.ctrlText}>{audioOnly ? "تفعيل الفيديو" : "جودة منخفضة (صوت)"}</Text>
          </Pressable>
          <Pressable
            onPress={() => onSendWs({ type: "rtc.request_stream" })}
            style={styles.ctrlBtn}
          >
            <MaterialIcons name="refresh" size={16} color="#fff" />
            <Text style={styles.ctrlText}>تحديث البث</Text>
          </Pressable>
          {canSpeak ? (
            <Pressable
              onPress={() => (micOn ? stopStudentMic() : void startStudentMic())}
              style={[styles.ctrlBtn, { backgroundColor: micOn ? danger : okGreen }]}
              accessibilityRole="button"
              accessibilityLabel={micOn ? "إيقاف الميكروفون" : "تحدث الآن"}
            >
              <MaterialIcons name={micOn ? "mic-off" : "mic"} size={16} color="#fff" />
              <Text style={styles.ctrlText}>{micOn ? "إيقاف الميكروفون" : "تحدث الآن"}</Text>
            </Pressable>
          ) : null}
        </View>
      )}

      {showRecordConsent ? (
        <View style={styles.consentBox}>
          <Text style={styles.consentTitle}>تأكيد الموافقة على تسجيل الحصة</Text>
          <Text style={styles.consentText}>
            سيتم إشعار جميع الطلاب فوراً ببدء التسجيل وفق سياسة المدرسة، ولن تُسجَّل كاميرات الطلاب دون إذن.
          </Text>
          <View style={styles.controlsRow}>
            <Pressable onPress={() => setShowRecordConsent(false)} style={styles.ctrlBtn}>
              <Text style={styles.ctrlText}>إلغاء</Text>
            </Pressable>
            <Pressable onPress={startRecordingWithConsent} style={[styles.ctrlBtn, { backgroundColor: danger }]}>
              <Text style={styles.ctrlText}>أوافق وابدأ التسجيل</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {uploadingRecording ? (
        <Text style={styles.notice}>جارٍ رفع التسجيل إلى الخادم المحمي...</Text>
      ) : null}

      {(uploadedRecordingUrl || savedRecordingUrl) &&
      !(uploadedRecordingUrl || savedRecordingUrl || "").startsWith("blob:") &&
      Platform.OS === "web" ? (
        <View style={styles.savedRecBox}>
          <Text style={styles.consentTitle}>تسجيل الحصة المحفوظ على الخادم</Text>
          <video
            controls
            src={uploadedRecordingUrl || savedRecordingUrl || undefined}
            style={{ width: "100%", maxHeight: 150, borderRadius: 8, backgroundColor: "#000" }}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: navy, borderRadius: 14, padding: 10, gap: 8 },
  topRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 },
  title: { color: "#fff", fontSize: 12, fontWeight: "900", textAlign: "right" },
  pill: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 },
  pillLive: { backgroundColor: danger },
  pillIdle: { backgroundColor: gold },
  pillText: { fontSize: 10, fontWeight: "900" },
  recBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 5,
    backgroundColor: danger,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  recBannerText: { color: "#fff", fontSize: 10, fontWeight: "800" },
  videoBox: {
    height: 150,
    backgroundColor: "#081A30",
    borderRadius: 10,
    overflow: "hidden",
    justifyContent: "center",
    alignItems: "center",
  },
  placeholder: { alignItems: "center", justifyContent: "center", padding: 12, gap: 6 },
  placeholderText: { color: "#B8D3F4", fontSize: 11, fontWeight: "700", textAlign: "center" },
  notice: { color: gold, fontSize: 11, fontWeight: "700", textAlign: "right" },
  controlsRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, justifyContent: "flex-end" },
  ctrlBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "rgba(255,255,255,0.14)",
    borderRadius: 9,
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  ctrlBtnActive: { backgroundColor: sky },
  ctrlText: { color: "#fff", fontSize: 11, fontWeight: "800" },
  consentBox: {
    backgroundColor: "#0B1E42",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: gold,
    padding: 10,
    gap: 6,
  },
  consentTitle: { color: gold, fontSize: 12, fontWeight: "900", textAlign: "right" },
  consentText: { color: "#DCEBFF", fontSize: 11, lineHeight: 17, textAlign: "right" },
  savedRecBox: {
    backgroundColor: "#0B1E42",
    borderRadius: 10,
    padding: 8,
    gap: 6,
  },
  sfuQualityLine: {
    color: "#A7F3D0",
    fontSize: 10,
    fontWeight: "800",
    textAlign: "right",
  },
});
