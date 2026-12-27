import { Platform } from "react-native";
import { getApiBaseUrl } from "@/constants/oauth";
import { apiCall } from "@/lib/_core/api";

export const MAX_UPLOAD_SIZE_BYTES = 5 * 1024 * 1024;
export const ALLOWED_UPLOAD_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
] as const;

export type UploadedFileResult = {
  fileId: string;
  url: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
};

export function resolveAttachmentHref(rawUrl: string | null | undefined): string | null {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/api/uploads/")) {
    const base = getApiBaseUrl().replace(/\/+$/, "");
    return base ? `${base}${trimmed}` : trimmed;
  }
  // نسمح فقط بروابط http/https لمنع javascript: و data: و file: وغيرها.
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") return parsed.toString();
  } catch {
    // رابط غير صالح
  }
  return null;
}

/**
 * فتح منتقي الملفات على الويب ورفع الصورة أو ملف PDF إلى /api/uploads بحد أقصى 5MB.
 */
export function pickAndUploadWebFile(opts: {
  scope: "homework" | "library";
  schoolId?: string | null;
  taskId?: string | null;
}): Promise<UploadedFileResult | null> {
  if (Platform.OS !== "web" || typeof document === "undefined") {
    return Promise.reject(new Error("الرفع المباشر للملفات متاح حاليًا من متصفح الويب؛ يمكنك لصق رابط المرفق."));
  }

  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/jpeg,image/png,image/webp,application/pdf";
    input.style.display = "none";

    const cleanup = () => {
      if (input.parentNode) input.parentNode.removeChild(input);
    };

    input.addEventListener("change", () => {
      const file = input.files?.[0];
      cleanup();
      if (!file) {
        resolve(null);
        return;
      }
      if (!ALLOWED_UPLOAD_MIME_TYPES.includes(file.type as (typeof ALLOWED_UPLOAD_MIME_TYPES)[number])) {
        reject(new Error("الصيغ المدعومة هي: JPG وPNG وWebP وPDF فقط."));
        return;
      }
      if (file.size <= 0 || file.size > MAX_UPLOAD_SIZE_BYTES) {
        reject(new Error("الحد الأقصى لحجم الملف هو 5 ميجابايت."));
        return;
      }

      const reader = new FileReader();
      reader.onerror = () => reject(new Error("تعذر قراءة الملف المختار."));
      reader.onload = async () => {
        try {
          const dataBase64 = typeof reader.result === "string" ? reader.result : "";
          const uploaded = await apiCall<UploadedFileResult>("/api/uploads", {
            method: "POST",
            body: JSON.stringify({
              fileName: file.name,
              mimeType: file.type,
              dataBase64,
              scope: opts.scope,
              schoolId: opts.schoolId ?? undefined,
              taskId: opts.taskId ?? undefined,
            }),
          });
          resolve(uploaded);
        } catch (err) {
          reject(err instanceof Error ? err : new Error("تعذر رفع الملف."));
        }
      };
      reader.readAsDataURL(file);
    });

    document.body.appendChild(input);
    input.click();
  });
}
