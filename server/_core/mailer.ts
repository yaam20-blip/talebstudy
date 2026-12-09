import { ENV } from "./env";
import { serverLogger } from "./observability";

export type PasswordResetMailPayload = {
  to: string;
  name?: string | null;
  code: string;
  expiresInMinutes: number;
};

export type MailSendResult = {
  delivered: boolean;
  provider: "resend" | "console";
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * يرسل بريد استعادة كلمة المرور عبر Resend REST API عند ضبط RESEND_API_KEY
 * بدون إضافة حزم npm خارجية، ويعمل بوضع معاينة آمن في بيئة التطوير.
 */
export async function sendPasswordResetEmail(payload: PasswordResetMailPayload): Promise<MailSendResult> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.MAIL_FROM?.trim() || "مذاكرتي اليومية <no-reply@talebstudy.app>";
  const subject = "رمز استعادة كلمة المرور — مذاكرتي اليومية";
  const greetingName = payload.name?.trim() ? `مرحباً ${payload.name.trim()}،` : "مرحباً،";

  const text = [
    greetingName,
    "",
    `رمز استعادة كلمة المرور الخاص بك هو: ${payload.code}`,
    `ينتهي هذا الرمز خلال ${payload.expiresInMinutes} دقيقة وهو صالح لاستخدام واحد فقط.`,
    "",
    "إذا لم تطلب إعادة تعيين كلمة المرور يمكنك تجاهل هذه الرسالة بأمان.",
  ].join("\n");

  const html = `
    <div dir="rtl" lang="ar" style="font-family: Arial, sans-serif; background:#F8FBFF; padding:24px; color:#12233B;">
      <div style="max-width:480px; margin:0 auto; background:#FFFFFF; border:1px solid #D7E1EC; border-radius:16px; padding:24px;">
        <h2 style="margin:0 0 12px; color:#0D2747;">مذاكرتي اليومية</h2>
        <p style="margin:0 0 12px; line-height:1.7;">${escapeHtml(greetingName)}</p>
        <p style="margin:0 0 16px; line-height:1.7;">استخدم الرمز التالي لإعادة تعيين كلمة المرور:</p>
        <div style="background:#EAF3FF; border:1px solid #AFC9E8; border-radius:12px; padding:14px; text-align:center; font-size:22px; font-weight:bold; letter-spacing:3px; color:#0D2747;">
          ${escapeHtml(payload.code)}
        </div>
        <p style="margin:16px 0 0; font-size:13px; color:#4F6075; line-height:1.6;">
          ينتهي الرمز خلال ${payload.expiresInMinutes} دقيقة وهو صالح لمرة واحدة فقط. إذا لم تطلب ذلك، يمكنك تجاهل هذه الرسالة.
        </p>
      </div>
    </div>
  `.trim();

  if (!apiKey) {
    if (ENV.isProduction) {
      serverLogger.warn("mail.not_configured", {
        purpose: "password_reset",
        hint: "Set RESEND_API_KEY and MAIL_FROM to deliver password reset emails in production.",
      });
    } else {
      serverLogger.info("mail.dev_preview", {
        purpose: "password_reset",
        to: payload.to,
        code: payload.code,
        expiresInMinutes: payload.expiresInMinutes,
      });
    }
    return { delivered: false, provider: "console" };
  }

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [payload.to],
      subject,
      text,
      html,
    }),
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    const errBody = await response.text().catch(() => "");
    throw new Error(`Resend API error (${response.status}): ${errBody.slice(0, 200)}`);
  }

  return { delivered: true, provider: "resend" };
}
