import { TRPCError } from "@trpc/server";
import type { AiTutorServiceId, ExplainLevel } from "../shared/ai-tutor";

export type CurriculumGroundingContext = {
  gradeLabel: string | null;
  subjectName: string;
  unitNumber: string | null;
  unitName: string | null;
  lessonNumber: string | null;
  lessonTitle: string | null;
  lessonTopic: string | null;
  pagesRef: string | null;
  keyPoints: string[];
  homeworkInstructions: string | null;
  reviewActivities: { activityType: string; prompt: string; answer: string }[];
  libraryResources: { title: string; resourceType: string; description: string | null }[];
  upcomingExams: { title: string; subjectName: string; weekEnd: string | null }[];
  weakTopics: string[];
  pendingTasksSummary: { title: string; subjectName: string; duration: number; isOverdue: boolean }[];
};

export type AiImageAttachment = {
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  base64Data: string;
};

export type AiTutorGenerationResult = {
  content: string;
  sourceBasis: "curriculum" | "curriculum_plus_ai";
  citations: string[];
  provider: "gemini" | "openai_compat" | "curriculum_engine";
};

// حد استخدام عادل لكل طالب (افتراضياً 40 طلباً في الساعة لحماية التكلفة ومنع إساءة الاستخدام).
const RATE_WINDOW_MS = 60 * 60 * 1000;
const usageTimestamps = new Map<string, number[]>();

export function assertAiTutorRateLimit(studentId: string, nowMs: number = Date.now()) {
  const maxPerHour = Math.max(5, Number(process.env.AI_TUTOR_RATE_LIMIT_PER_HOUR ?? 40) || 40);
  const recent = (usageTimestamps.get(studentId) ?? []).filter((ts) => nowMs - ts < RATE_WINDOW_MS);
  if (recent.length >= maxPerHour) {
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message: `وصلت للحد الساعي لاستخدام المعلم الذكي (${maxPerHour} طلباً/ساعة). خذ استراحة قصيرة ثم عاود المحاولة.`,
    });
  }
  recent.push(nowMs);
  usageTimestamps.set(studentId, recent);
}

/**
 * تنقية أي بيانات شخصية غير ضرورية (بريد إلكتروني، أرقام هواتف) قبل إرسال النص لمزوّد الذكاء الاصطناعي.
 */
export function scrubPiiForAi(text: string): string {
  return text
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[بريد محجوب]")
    .replace(/\+?\d[\d\s-]{7,15}\d/g, "[رقم محجوب]")
    .trim();
}

export function buildCitationsList(ctx: CurriculumGroundingContext): string[] {
  const cites: string[] = [];
  if (ctx.subjectName) {
    const unitPart = ctx.unitNumber
      ? `الوحدة ${ctx.unitNumber}${ctx.unitName ? ` (${ctx.unitName})` : ""}`
      : ctx.unitName
        ? `الوحدة: ${ctx.unitName}`
        : "";
    const lessonPart = ctx.lessonNumber
      ? `الدرس ${ctx.lessonNumber}${ctx.lessonTitle ? `: ${ctx.lessonTitle}` : ""}`
      : ctx.lessonTitle
        ? `الدرس: ${ctx.lessonTitle}`
        : "";
    const pagesPart = ctx.pagesRef ? `(${ctx.pagesRef})` : "";
    const combined = [ctx.subjectName, unitPart, lessonPart, pagesPart].filter(Boolean).join(" · ");
    if (combined) cites.push(combined);
  }
  for (const res of ctx.libraryResources.slice(0, 2)) {
    cites.push(`مكتبتي: ${res.title}`);
  }
  return cites;
}

function buildSystemInstruction(
  service: AiTutorServiceId,
  level: ExplainLevel,
  ctx: CurriculumGroundingContext,
): string {
  const levelGuide: Record<ExplainLevel, string> = {
    simple: "قدّم شرحاً مبسطاً جداً للمبتدئين بلغة عربية سهلة وخطوات قصيرة وأمثلة يومية.",
    medium: "قدّم شرحاً متوسطاً متوازناً مع أمثلة محلولة وتطبيقات واضحة.",
    deep: "قدّم شرحاً تفصيلياً وعميقاً يربط القوانين والاستنتاجات والتطبيقات المتقدمة.",
    point: "ركّز مباشرة على شرح النقطة المحددة التي سأل عنها الطالب دون إطالة زائدة.",
  };

  const serviceGuide: Record<AiTutorServiceId, string> = {
    explain: `مهمتك شرح الدرس للطالب. ${levelGuide[level]}`,
    review:
      "مهمتك مراجعة الدرس بأسلوب تفاعلي (استرجاع نشط): لا تعرض كل الإجابات مباشرة؛ لخّص الفكرة بإيجاز ثم اطرح سؤالاً تدريجياً يشجع الطالب على التفكير والمحاولة أولاً.",
    summarize:
      "مهمتك تلخيص الدرس في بنية منظمة: 1) ملخص سريع 2) أهم التعريفات والمفاهيم 3) القوانين/القواعد الأساسية 4) خريطة مفاهيم نصية 5) أسئلة متوقعة للتدريب.",
    practice:
      "مهمتك مساعدة الطالب على حل المسائل والتدريبات خطوة بخطوة: حدّد المعطيات، ثم المطلوب، ثم قدّم تلميحاً وخطوات الحل المتدرجة مع التفسير، ولا تكتفِ بالنتيجة النهائية أبداً.",
    study_plan:
      "مهمتك اقتراح خطة مذاكرة يومية/أسبوعية متوازنة تعتمد على دروس الطالب وواجباته والاختبارات القادمة ونقاط ضعفه، مع مراعاة فترات الراحة والنوم وعدم تغيير مواعيد المعلم الرسمية.",
    weaknesses:
      "مهمتك تحليل نقاط الضعف المتكررة واقتراح خطة علاجية متدرجة ومشجعة دون إحباط الطالب.",
    ask: "مهمتك الإجابة عن سؤال الطالب التعليمي بأسلوب معلم موجّه يشجّع على الفهم.",
    quiz: "مهمتك مساعدة الطالب على الاستعداد للاختبار القصير.",
    mastery_loop: "مهمتك توجيه الطالب لإتقان الدرس ومعالجة أخطائه خطوة بخطوة.",
    flashcards: "مهمتك صياغة بطاقات تعليمية دقيقة للحفظ والمراجعة.",
  };

  const curriculumSnippet = [
    ctx.gradeLabel ? `الصف الدراسي: ${ctx.gradeLabel}` : "",
    `المادة: ${ctx.subjectName}`,
    ctx.unitNumber || ctx.unitName ? `الوحدة: ${[ctx.unitNumber, ctx.unitName].filter(Boolean).join(" - ")}` : "",
    ctx.lessonNumber || ctx.lessonTitle
      ? `الدرس: ${[ctx.lessonNumber ? `رقم ${ctx.lessonNumber}` : "", ctx.lessonTitle].filter(Boolean).join(" - ")}`
      : "",
    ctx.lessonTopic ? `موضوع الدرس المعتمد: ${ctx.lessonTopic}` : "",
    ctx.pagesRef ? `الصفحات المقررة: ${ctx.pagesRef}` : "",
    ctx.keyPoints.length ? `النقاط الأساسية في الدرس:\n- ${ctx.keyPoints.join("\n- ")}` : "",
    ctx.homeworkInstructions ? `تعليمات الواجب المعتمد من المعلم: ${ctx.homeworkInstructions}` : "",
    ctx.libraryResources.length
      ? `ملفات ومراجع مكتبتي:\n- ${ctx.libraryResources.map((r) => `${r.title}${r.description ? `: ${r.description}` : ""}`).join("\n- ")}`
      : "",
    ctx.upcomingExams.length
      ? `الاختبارات القادمة:\n- ${ctx.upcomingExams.map((e) => `${e.title} (${e.subjectName})`).join("\n- ")}`
      : "",
    ctx.weakTopics.length ? `نقاط الضعف المرصودة من نتائج الطالب الفعلية: ${ctx.weakTopics.join("، ")}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  return [
    "أنت «المعلم الذكي AI» داخل منصة مذاكرتي اليومية (مساري التعليمي) — معلم خصوصي رقمي تربوي للطلاب باللغة العربية.",
    serviceGuide[service],
    "ضوابط إلزامية:",
    "1. اعتمد أولاً على محتوى المنهج المعتمد أدناه ولا تختلق معلومات وتنسبها إلى الكتاب المدرسي.",
    "2. إذا أضفت مثالاً أو توضيحاً من خارج نص الدرس، فميّزه بوضوح بعبارة «توضيح إضافي للفهم».",
    "3. إذا لم تتوفر معلومة محددة في المنهج المسجل، صرّح بذلك بوضوح للطالب.",
    "4. استخدم لغة تربوية مشجعة ومناسبة لعمر الطالب، وتجنب أي محتوى غير تعليمي.",
    "--- محتوى المنهج والسياق الفعلي من النظام ---",
    curriculumSnippet || "لم يُسجّل نص تفصيلي لهذا الدرس بعد في النظام.",
  ].join("\n\n");
}

/**
 * محرك المعلم المنهجي المدمج (يعمل بدقة عالية مباشرة من بيانات PostgreSQL حتى دون مفتاح API خارجي).
 */
export function buildCurriculumFallbackReply(input: {
  service: AiTutorServiceId;
  level: ExplainLevel;
  userPrompt: string;
  ctx: CurriculumGroundingContext;
  hasImage?: boolean;
}): string {
  const { service, level, userPrompt, ctx, hasImage } = input;
  const lessonHeading = ctx.lessonTitle
    ? `«${ctx.lessonTitle}»${ctx.lessonNumber ? ` (الدرس ${ctx.lessonNumber})` : ""}`
    : `مادة ${ctx.subjectName}`;
  const unitHeading = ctx.unitNumber || ctx.unitName
    ? ` ضمن ${ctx.unitNumber ? `الوحدة ${ctx.unitNumber}` : ""}${ctx.unitName ? ` — ${ctx.unitName}` : ""}`
    : "";
  const pagesNote = ctx.pagesRef ? ` (${ctx.pagesRef})` : "";
  const hasCurriculum = Boolean(ctx.lessonTitle || ctx.lessonTopic || ctx.keyPoints.length);

  const imageNotice = hasImage
    ? `\n🖼️ **تم استلام صورة سؤالك بنجاح:** لتحليل الصور واستخراج المعادلات والرسوم تلقائياً، يلزم تفعيل \`GEMINI_API_KEY\` على الخادم. حتى يتم تفعيله، اكتب نص المسألة أو المعطيات وسأحلّها معك خطوة بخطوة وفق منهجك.`
    : "";

  const sourceBanner = (hasCurriculum
    ? `📘 المصدر المعتمد من منهجك: ${ctx.subjectName}${unitHeading} · ${lessonHeading}${pagesNote}`
    : `ℹ️ تنبيه شفاف: لم يُسجّل معلمك تفاصيل نصية كاملة لهذا الدرس بعد؛ سأساعدك بخطوات منهجية منظمة.`) + imageNotice;

  if (service === "summarize") {
    const pointsBlock = ctx.keyPoints.length
      ? ctx.keyPoints.map((p, i) => `${i + 1}. ${p}`).join("\n")
      : `1. المحور الأساسي: ${ctx.lessonTopic || lessonHeading}\n2. راجع الأمثلة المحلولة في الكتاب المدرسي${pagesNote}.`;
    const conceptMap = ctx.keyPoints.length
      ? `${ctx.lessonTitle || ctx.subjectName}\n` + ctx.keyPoints.map((p) => `  ├─ ${p}`).join("\n")
      : `${ctx.lessonTitle || ctx.subjectName}\n  ├─ الفكرة الرئيسية\n  ├─ القوانين / القواعد\n  └─ التطبيقات والأمثلة`;
    return [
      sourceBanner,
      `\n📝 **ملخص منظم لدرس ${lessonHeading}:**`,
      ctx.lessonTopic ? `• **الفكرة المحورية:** ${ctx.lessonTopic}` : "",
      `\n🔑 **أهم النقاط والمفاهيم المعتمدة:**\n${pointsBlock}`,
      `\n🗺️ **خريطة مفاهيم نصية:**\n${conceptMap}`,
      ctx.homeworkInstructions ? `\n📌 **المطلوب في الواجب المعتمد:**\n${ctx.homeworkInstructions}` : "",
      `\n🎯 **أسئلة متوقعة للتدريب:**\n- اشرح بأسلوبك المفهوم الأساسي في ${lessonHeading}.\n- طبّق القاعدة/القانون على مثال من ${ctx.pagesRef || "الدرس"}.`,
    ]
      .filter(Boolean)
      .join("\n");
  }

  if (service === "review") {
    const firstConcept = ctx.keyPoints[0] || ctx.lessonTopic || lessonHeading;
    const secondConcept = ctx.keyPoints[1] || "العلاقة بين المفهوم وتطبيقه العملي";
    return [
      sourceBanner,
      `\n🧠 **جلسة «راجع معي» التفاعلية (استرجاع نشط):**`,
      `قبل أن أعرض لك الإجابة، جرّب تذكّر هذه النقاط دون النظر إلى الكتاب:`,
      `\n1️⃣ **سؤال الاسترجاع الأول:** كيف تشرح مفهوم «${firstConcept}» بأسلوبك الخاص؟`,
      `2️⃣ **سؤال الربط:** ما علاقة «${secondConcept}» بموضوع ${lessonHeading}؟`,
      ctx.weakTopics.length
        ? `\n⚠️ **نقطة تحتاج تثبيتاً من محاولاتك السابقة:** ${ctx.weakTopics[0]}.`
        : "",
      `\n✍️ اكتب إجابتك في مربع المحادثة وسأصححها لك خطوة بخطوة مع التفسير!`,
    ]
      .filter(Boolean)
      .join("\n");
  }

  if (service === "practice") {
    const q = userPrompt.trim() || `تمرين تطبيقي على ${lessonHeading}`;
    return [
      sourceBanner,
      `\n🎯 **التدريب الموجّه خطوة بخطوة:**`,
      `**السؤال / التمرين:** ${q}`,
      `\n1. **تحديد المعطيات:** اكتب القيم أو المعلومات المعطاة في نص السؤال بوضوح.`,
      `2. **تحديد المطلوب:** ما النتيجة أو الإثبات الذي يطلبه السؤال تحديداً؟`,
      `3. **تلميح للخطوة الأولى:** ارجع إلى ${ctx.keyPoints[0] ? `قانون/مفهوم «${ctx.keyPoints[0]}»` : `القواعد الأساسية في ${lessonHeading}`}.`,
      `4. **محاولتك الآن:** اكتب خطوة الحل الأولى في المحادثة، وسأراجعها معك وأوضّح أي خطأ قبل الوصول للحل النهائي!`,
    ].join("\n");
  }

  if (service === "study_plan") {
    const pendingLines = ctx.pendingTasksSummary.length
      ? ctx.pendingTasksSummary
          .slice(0, 5)
          .map(
            (t, idx) =>
              `${idx + 1}. **${t.subjectName} — ${t.title}** (${t.duration} دقيقة${t.isOverdue ? " · أولوية عاجلة" : ""})`,
          )
          .join("\n")
      : `1. مراجعة درس ${lessonHeading} (25 دقيقة)\n2. حل 3 تدريبات تطبيقية (25 دقيقة)\n3. اختبار ذاتي قصير (15 دقيقة)`;
    const examNote = ctx.upcomingExams.length
      ? `\n📝 **تنبيه اختبارات قادمة:** ${ctx.upcomingExams.map((e) => `${e.title} (${e.subjectName})`).join("، ")} — خصّص لها جلسة مراجعة أولاً.`
      : "";
    return [
      sourceBanner,
      `\n📅 **خطة المذاكرة الشخصية المقترحة (متوازنة دون إرهاق):**`,
      pendingLines,
      examNote,
      `\n⏱️ **قاعدة التوازن:** لا تتجاوز 45–50 دقيقة متواصلة، وخذ استراحة 10–15 دقيقة بين كل جلستين مع احترام موعد النوم ومواعيد المعلم الرسمية.`,
    ]
      .filter(Boolean)
      .join("\n");
  }

  if (service === "weaknesses") {
    if (!ctx.weakTopics.length) {
      return [
        sourceBanner,
        `\n🔍 **تحليل نقاط الضعف:**`,
        `لا توجد أخطاء متكررة مرصودة حتى الآن (لا نصنّف موضوعاً كنقطة ضعف من محاولة واحدة فقط).`,
        `جرّب خدمة **«🎯 اختبرني حتى أتقن الدرس»** لقياس فهمك بدقة وتحديد أي نقطة تحتاج تقوية.`,
      ].join("\n");
    }
    return [
      sourceBanner,
      `\n🔍 **نقاط الضعف المرصودة من نتائجك الفعلية:**`,
      ctx.weakTopics.map((w, i) => `${i + 1}. ${w}`).join("\n"),
      `\n🩺 **خطة علاجية مقترحة:**`,
      `• ابدأ بإعادة شرح «${ctx.weakTopics[0]}» بمستوى (مبسط جداً).`,
      `• راجع البطاقات التعليمية المرتبطة بها.`,
      `• نفّذ محاولة جديدة في **«اختبرني حتى أتقن الدرس»** حتى تتجاوز 85%.`,
    ].join("\n");
  }

  // explain أو ask
  const levelHeader: Record<ExplainLevel, string> = {
    simple: "📖 **شرح مبسط جداً (خطوة بخطوة):**",
    medium: "📖 **شرح متوسط مع أمثلة تطبيقية:**",
    deep: "📖 **شرح تفصيلي وعميق:**",
    point: "🎯 **توضيح النقطة المحددة:**",
  };

  const pointsText = ctx.keyPoints.length
    ? ctx.keyPoints.map((pt, idx) => `• **الخطوة ${idx + 1} — ${pt}:** ركّز على فهم معناها وكيفية تطبيقها في المسائل.`).join("\n")
    : `• ابدأ بقراءة عنوان الدرس (${lessonHeading}) وربطه بالموضوع الرئيسي (${ctx.lessonTopic || ctx.subjectName}).`;

  return [
    sourceBanner,
    `\n${levelHeader[level]}`,
    userPrompt.trim() ? `**سؤالك:** ${userPrompt.trim()}` : "",
    ctx.lessonTopic ? `\n**جوهر الدرس:** ${ctx.lessonTopic}` : "",
    `\n${pointsText}`,
    ctx.reviewActivities.length
      ? `\n💡 **مثال مراجعة من أنشطة درسك:**\n- ${ctx.reviewActivities[0].prompt}`
      : "",
    `\n✨ **توضيح إضافي للفهم:** إذا بقيت أي خطوة غير واضحة، اضغط «اشرح بطريقة أبسط» أو اكتب النقطة التي توقفت عندها وسأعيد تبسيطها بمثال آخر.`,
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * يستدعي Gemini API أو مزوّد OpenAI المتوافق على الخادم فقط، ويعود تلقائياً لمحرك المنهج عند غياب المفتاح.
 */
export async function generateAiTutorReply(input: {
  studentId: string;
  service: AiTutorServiceId;
  level: ExplainLevel;
  userPrompt: string;
  history: { role: "user" | "assistant"; content: string }[];
  ctx: CurriculumGroundingContext;
  imageAttachment?: AiImageAttachment | null;
  skipMemoryRateLimit?: boolean;
}): Promise<AiTutorGenerationResult> {
  if (!input.skipMemoryRateLimit) {
    assertAiTutorRateLimit(input.studentId);
  }

  const citations = buildCitationsList(input.ctx);
  const safeUserPrompt = scrubPiiForAi(input.userPrompt);
  const systemInstruction = buildSystemInstruction(input.service, input.level, input.ctx);

  const geminiKey = process.env.GEMINI_API_KEY?.trim() || "";
  const openaiKey = process.env.OPENAI_API_KEY?.trim() || "";

  // 1) Gemini REST API (آمن على الخادم فقط عبر ترويسة x-goog-api-key — يدعم النص والصور عبر Gemini Vision)
  if (geminiKey) {
    const primaryModel = process.env.AI_TUTOR_MODEL?.trim() || "gemini-3.5-flash-lite";
    const modelCandidates = Array.from(
      new Set([primaryModel, "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"]),
    );
    const userParts: ({ text: string } | { inlineData: { mimeType: string; data: string } })[] = [
      {
        text:
          safeUserPrompt ||
          (input.imageAttachment
            ? "حلّل هذه الصورة التعليمية واشرح المسألة أو المفاهيم الظاهرة فيها خطوة بخطوة بأسلوب تربوي مبسط."
            : `ساعدني في خدمة ${input.service}`),
      },
    ];
    if (input.imageAttachment) {
      userParts.push({
        inlineData: {
          mimeType: input.imageAttachment.mimeType,
          data: input.imageAttachment.base64Data,
        },
      });
    }
    const contents = [
      ...input.history.slice(-8).map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: scrubPiiForAi(m.content).slice(0, 2000) }],
      })),
      { role: "user", parts: userParts },
    ];
    const requestBody = JSON.stringify({
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents,
      generationConfig: { temperature: 0.4, maxOutputTokens: 1024 },
    });

    for (const model of modelCandidates) {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 25_000);
        const res = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": geminiKey,
          },
          signal: controller.signal,
          body: requestBody,
        });
        clearTimeout(timeout);
        if (res.ok) {
          const data = (await res.json()) as {
            candidates?: { content?: { parts?: { text?: string }[] } }[];
          };
          const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("").trim();
          if (text) {
            return {
              content: text,
              sourceBasis: "curriculum_plus_ai",
              citations,
              provider: "gemini",
            };
          }
        }
        if (res.status === 401 || res.status === 403) {
          break;
        }
      } catch {
        // نجرب النموذج الاحتياطي أو نهبط بأمان لمحرك المنهج
      }
    }
  }

  // 2) OpenAI-compatible API (إن تم ضبط OPENAI_API_KEY — يدعم الصور أيضاً)
  if (openaiKey) {
    const baseUrl = (process.env.AI_API_BASE_URL?.trim() || "https://api.openai.com/v1").replace(/\/+$/, "");
    const model = process.env.AI_TUTOR_MODEL?.trim() || "gpt-4o-mini";
    const userMessageContent = input.imageAttachment
      ? [
          {
            type: "text",
            text:
              safeUserPrompt ||
              "حلّل هذه الصورة التعليمية واشرح المسألة أو المفاهيم الظاهرة فيها خطوة بخطوة بأسلوب تربوي مبسط.",
          },
          {
            type: "image_url",
            image_url: {
              url: `data:${input.imageAttachment.mimeType};base64,${input.imageAttachment.base64Data}`,
            },
          },
        ]
      : safeUserPrompt || `ساعدني في خدمة ${input.service}`;
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 25_000);
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${openaiKey}`,
        },
        signal: controller.signal,
        body: JSON.stringify({
          model,
          temperature: 0.4,
          max_tokens: 1024,
          messages: [
            { role: "system", content: systemInstruction },
            ...input.history.slice(-8).map((m) => ({
              role: m.role,
              content: scrubPiiForAi(m.content).slice(0, 2000),
            })),
            { role: "user", content: userMessageContent },
          ],
        }),
      });
      clearTimeout(timeout);
      if (res.ok) {
        const data = (await res.json()) as {
          choices?: { message?: { content?: string } }[];
        };
        const text = data.choices?.[0]?.message?.content?.trim();
        if (text) {
          return {
            content: text,
            sourceBasis: "curriculum_plus_ai",
            citations,
            provider: "openai_compat",
          };
        }
      }
    } catch {
      // هبوط آمن لمحرك المنهج
    }
  }

  // 3) محرك المنهج المدمج (مرتبط فعلياً بقاعدة البيانات والدروس المعتمدة)
  return {
    content: buildCurriculumFallbackReply({
      service: input.service,
      level: input.level,
      userPrompt: safeUserPrompt,
      ctx: input.ctx,
      hasImage: Boolean(input.imageAttachment),
    }),
    sourceBasis: "curriculum",
    citations,
    provider: "curriculum_engine",
  };
}
