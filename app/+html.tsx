import { ScrollViewStyleReset, useServerDocumentContext } from "expo-router/html";
import type { PropsWithChildren } from "react";
import { AppLocale } from "@/constants/rtl";

/**
 * وثيقة HTML الرئيسية لمنصة الويب وتطبيق سطح المكتب:
 * - تحقن headNodes و bodyNodes الخاصة بـ Expo SDK 58 لضمان تحميل كامل ملفات CSS و JS و React Native Web Styles.
 * - تضمن lang="ar" و dir="rtl" وخط Cairo العربي مع مظهر احترافي فائق الوضوح.
 */
export default function RootHtml({ children }: PropsWithChildren) {
  const { bodyAttributes, bodyNodes, htmlAttributes, headNodes } = useServerDocumentContext();

  return (
    <html {...htmlAttributes} lang={AppLocale.language} dir={AppLocale.direction}>
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no" />
        <title>مدارس شام اليمن الحديثة — مساري التعليمي | منصة المتابعة التعليمية الذكية</title>
        <meta
          name="description"
          content="منصة تعليمية ذكية لمدارس شام اليمن الحديثة تربط الجدول المدرسي اليومي والدروس المشروحة بالمهام المنزلية والمراجعة المتباعدة والفصول المباشرة والمعلم الذكي AI."
        />
        <meta name="theme-color" content="#102A5C" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <link rel="icon" type="image/png" href="/icons/icon-192.png" />
        <link rel="apple-touch-icon" href="/icons/icon-192.png" />
        <link rel="manifest" href="/manifest.json" />
        <link
          rel="preload"
          href="/fonts/IBMPlexSansArabic-Regular.woff"
          as="font"
          type="font/woff"
          crossOrigin="anonymous"
        />
        <link
          rel="preload"
          href="/fonts/Cairo-Bold.woff"
          as="font"
          type="font/woff"
          crossOrigin="anonymous"
        />
        <link
          rel="preload"
          href="/fonts/MaterialIcons.ttf"
          as="font"
          type="font/ttf"
          crossOrigin="anonymous"
        />
        <ScrollViewStyleReset />
        <style
          dangerouslySetInnerHTML={{
            __html: `
              @font-face {
                font-family: "material";
                src: url("/fonts/MaterialIcons.ttf") format("truetype");
                font-weight: normal;
                font-style: normal;
                font-display: block;
              }
              @font-face {
                font-family: "CairoBold";
                src: url("/fonts/Cairo-Bold.woff") format("woff");
                font-weight: 700;
                font-style: normal;
                font-display: swap;
              }
              @font-face {
                font-family: "CairoExtraBold";
                src: url("/fonts/Cairo-ExtraBold.woff") format("woff");
                font-weight: 800;
                font-style: normal;
                font-display: swap;
              }
              @font-face {
                font-family: "IBMPlexArabicRegular";
                src: url("/fonts/IBMPlexSansArabic-Regular.woff") format("woff");
                font-weight: 400;
                font-style: normal;
                font-display: swap;
              }
              @font-face {
                font-family: "IBMPlexArabicMedium";
                src: url("/fonts/IBMPlexSansArabic-Medium.woff") format("woff");
                font-weight: 500;
                font-style: normal;
                font-display: swap;
              }
              @font-face {
                font-family: "IBMPlexArabicSemiBold";
                src: url("/fonts/IBMPlexSansArabic-SemiBold.woff") format("woff");
                font-weight: 600;
                font-style: normal;
                font-display: swap;
              }
              @font-face {
                font-family: "IBMPlexArabicBold";
                src: url("/fonts/IBMPlexSansArabic-Bold.woff") format("woff");
                font-weight: 700;
                font-style: normal;
                font-display: swap;
              }
              @font-face {
                font-family: "IBMPlexMonoMedium";
                src: url("/fonts/IBMPlexMono-Medium.woff") format("woff");
                font-weight: 500;
                font-style: normal;
                font-display: swap;
              }
              html, body, #root {
                height: 100%;
                margin: 0;
                padding: 0;
                background-color: #F6F9FD;
                color: #121C2D;
                direction: rtl;
                font-family: "IBMPlexArabicRegular", "Segoe UI", Tahoma, "Noto Sans Arabic", Arial, sans-serif;
                -webkit-font-smoothing: antialiased;
                -moz-osx-font-smoothing: grayscale;
              }
              * {
                box-sizing: border-box;
              }
              body, button, input, select, textarea {
                font-family: "IBMPlexArabicRegular", "Segoe UI", Tahoma, "Noto Sans Arabic", Arial, sans-serif;
              }
              h1 {
                font-family: "CairoExtraBold", "CairoBold", "IBMPlexArabicBold", sans-serif;
              }
              h2, h3, h4, h5, h6 {
                font-family: "CairoBold", "IBMPlexArabicBold", sans-serif;
              }
              code, pre {
                font-family: "IBMPlexMonoMedium", monospace;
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
                background: #E6EEF8;
              }
              ::-webkit-scrollbar-thumb {
                background: #A8BBD4;
                border-radius: 999px;
              }
              ::-webkit-scrollbar-thumb:hover {
                background: #102A5C;
              }
              html[data-theme="dark"],
              html[data-theme="dark"] body,
              html[data-theme="dark"] #root {
                color-scheme: dark;
                background-color: #0B1220;
                color: #ECEDEE;
              }
              html[data-theme="dark"] ::-webkit-scrollbar-track {
                background: #111B2E;
              }
              html[data-theme="dark"] ::-webkit-scrollbar-thumb {
                background: #2C3F60;
              }
              html[data-font-scale="medium"] {
                font-size: 106%;
              }
              html[data-font-scale="large"] {
                font-size: 113%;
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
