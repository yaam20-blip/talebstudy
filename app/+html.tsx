import { ScrollViewStyleReset } from "expo-router/html";
import type { PropsWithChildren } from "react";

/**
 * وثيقة HTML الرئيسية لمنصة الويب: تضمن lang="ar" وdir="rtl" منذ أول لحظة SSR
 * وتضيف إعدادات PWA وخطوط عربية واضحة بدون وميض اتجاه (FOUC).
 */
export default function RootHtml({ children }: PropsWithChildren) {
  return (
    <html lang="ar" dir="rtl">
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no" />
        <title>مذاكرتي اليومية — منصة المتابعة التعليمية الذكية</title>
        <meta
          name="description"
          content="منصة تعليمية ذكية تربط الجدول المدرسي اليومي والدروس المشروحة بالمهام المنزلية والمراجعة المتباعدة ومتابعة المعلم وولي الأمر والإدارة."
        />
        <meta name="theme-color" content="#0D2747" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <link rel="icon" type="image/png" href="/icons/icon-192.png" />
        <link rel="apple-touch-icon" href="/icons/icon-192.png" />
        <link rel="manifest" href="/manifest.json" />
        <ScrollViewStyleReset />
        <style
          dangerouslySetInnerHTML={{
            __html: `
              html, body, #root {
                height: 100%;
                margin: 0;
                padding: 0;
                background-color: #F4F8FD;
                direction: rtl;
                font-family: "Segoe UI", Tahoma, "Noto Sans Arabic", Arial, sans-serif;
                -webkit-font-smoothing: antialiased;
              }
              * { box-sizing: border-box; }
            `,
          }}
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
