import { ScrollViewStyleReset, useServerDocumentContext } from "expo-router/html";
import type { PropsWithChildren } from "react";

/**
 * وثيقة HTML الرئيسية لمنصة الويب وتطبيق سطح المكتب:
 * - تحقن headNodes و bodyNodes الخاصة بـ Expo SDK 58 لضمان تحميل كامل ملفات CSS و JS و React Native Web Styles.
 * - تضمن lang="ar" و dir="rtl" وخط Cairo العربي مع مظهر احترافي فائق الوضوح.
 */
export default function RootHtml({ children }: PropsWithChildren) {
  const { bodyAttributes, bodyNodes, htmlAttributes, headNodes } = useServerDocumentContext();

  return (
    <html {...htmlAttributes} lang="ar" dir="rtl">
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no" />
        <title>مدارس شام اليمن الحديثة — مساري التعليمي | منصة المتابعة التعليمية الذكية</title>
        <meta
          name="description"
          content="منصة تعليمية ذكية لمدارس شام اليمن الحديثة تربط الجدول المدرسي اليومي والدروس المشروحة بالمهام المنزلية والمراجعة المتباعدة والفصول المباشرة والمعلم الذكي AI."
        />
        <meta name="theme-color" content="#064E3B" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <link rel="icon" type="image/png" href="/icons/icon-192.png" />
        <link rel="apple-touch-icon" href="/icons/icon-192.png" />
        <link rel="manifest" href="/manifest.json" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800;900&display=swap"
        />
        <ScrollViewStyleReset />
        <style
          dangerouslySetInnerHTML={{
            __html: `
              html, body, #root {
                height: 100%;
                margin: 0;
                padding: 0;
                background-color: #F3F8F5;
                color: #0E241E;
                direction: rtl;
                font-family: "Cairo", "Segoe UI", Tahoma, "Noto Sans Arabic", Arial, sans-serif;
                -webkit-font-smoothing: antialiased;
                -moz-osx-font-smoothing: grayscale;
              }
              * {
                box-sizing: border-box;
                font-family: "Cairo", "Segoe UI", Tahoma, "Noto Sans Arabic", Arial, sans-serif;
              }
              a {
                text-decoration: none;
                color: inherit;
              }
              ::-webkit-scrollbar {
                width: 8px;
                height: 8px;
              }
              ::-webkit-scrollbar-track {
                background: #E8F3EE;
              }
              ::-webkit-scrollbar-thumb {
                background: #9CC7B7;
                border-radius: 999px;
              }
              ::-webkit-scrollbar-thumb:hover {
                background: #0F766E;
              }
              html[data-theme="dark"] {
                background-color: #091322;
                filter: invert(0.91) hue-rotate(180deg);
              }
              html[data-theme="dark"] img,
              html[data-theme="dark"] video,
              html[data-theme="dark"] iframe,
              html[data-theme="dark"] canvas,
              html[data-theme="dark"] svg {
                filter: invert(1) hue-rotate(180deg);
              }
              html[data-font-scale="medium"] body {
                zoom: 1.06;
              }
              html[data-font-scale="large"] body {
                zoom: 1.13;
              }
            `,
          }}
        />
        {headNodes}
      </head>
      <body {...bodyAttributes}>
        {children}
        {bodyNodes}
      </body>
    </html>
  );
}
