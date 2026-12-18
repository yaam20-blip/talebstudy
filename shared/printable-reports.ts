/* ============================================================================
 * محرك التقارير الرسمية القابلة للطباعة والحفظ كـ PDF (عربي RTL — هوية مساري الزرقاء والذهبية)
 * يعمل بدون أي مكتبات خارجية ثقيلة، مع تعقيم كامل للنصوص ضد XSS.
 * ========================================================================== */

export type ReportKpiItem = {
  label: string;
  value: string | number;
  hint?: string;
};

export type ReportTableSection = {
  title: string;
  columns: string[];
  rows: (string | number)[][];
  emptyText?: string;
};

export type PrintableReportSpec = {
  title: string;
  subtitle: string;
  organizationName: string;
  issuedBy?: string;
  issuedDate?: string;
  badgeText?: string;
  kpis: ReportKpiItem[];
  highlights?: { title: string; items: string[] }[];
  tables: ReportTableSection[];
  footerNote?: string;
};

function escapeHtml(raw: unknown): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function buildOfficialArabicReportHtml(spec: PrintableReportSpec): string {
  const issuedDate = spec.issuedDate || new Date().toISOString().slice(0, 10);

  const kpisHtml = spec.kpis
    .map(
      (k) => `
      <div class="kpi-card">
        <div class="kpi-val">${escapeHtml(k.value)}</div>
        <div class="kpi-lbl">${escapeHtml(k.label)}</div>
        ${k.hint ? `<div class="kpi-hint">${escapeHtml(k.hint)}</div>` : ""}
      </div>`,
    )
    .join("");

  const highlightsHtml = (spec.highlights ?? [])
    .filter((h) => h.items.length > 0)
    .map(
      (h) => `
      <section class="section-card">
        <h2>${escapeHtml(h.title)}</h2>
        <ul class="bullet-list">
          ${h.items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}
        </ul>
      </section>`,
    )
    .join("");

  const tablesHtml = spec.tables
    .map((t) => {
      const head = t.columns.map((c) => `<th>${escapeHtml(c)}</th>`).join("");
      const body =
        t.rows.length > 0
          ? t.rows
              .map(
                (r) =>
                  `<tr>${r.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`,
              )
              .join("")
          : `<tr><td colspan="${Math.max(t.columns.length, 1)}" class="empty-cell">${escapeHtml(
              t.emptyText || "لا توجد بيانات متاحة لهذا القسم.",
            )}</td></tr>`;
      return `
      <section class="section-card">
        <h2>${escapeHtml(t.title)}</h2>
        <table>
          <thead><tr>${head}</tr></thead>
          <tbody>${body}</tbody>
        </table>
      </section>`;
    })
    .join("");

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(spec.title)} — مساري التعليمي</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 24px;
      font-family: "Segoe UI", Tahoma, Arial, sans-serif;
      background: #F4F8FD;
      color: #12233B;
      direction: rtl;
    }
    .page {
      max-width: 960px;
      margin: 0 auto;
      background: #FFFFFF;
      border-radius: 16px;
      border: 1px solid #D7E1EC;
      overflow: hidden;
      box-shadow: 0 8px 24px rgba(13, 39, 71, 0.08);
    }
    .letterhead {
      background: linear-gradient(135deg, #0D2747 0%, #1D5FAF 100%);
      color: #FFFFFF;
      padding: 24px 28px;
      border-bottom: 4px solid #F5C451;
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
    }
    .brand { font-size: 13px; font-weight: 800; color: #F5C451; margin-bottom: 4px; }
    h1 { margin: 0; font-size: 22px; font-weight: 900; }
    .subtitle { margin: 6px 0 0; font-size: 13px; color: #D7E8FC; }
    .meta-box {
      text-align: left;
      font-size: 12px;
      color: #E4F0FD;
      line-height: 1.7;
      white-space: nowrap;
    }
    .badge {
      display: inline-block;
      background: #F5C451;
      color: #0D2747;
      font-weight: 900;
      font-size: 11px;
      padding: 3px 10px;
      border-radius: 999px;
      margin-bottom: 6px;
    }
    .content { padding: 22px 26px; display: flex; flex-direction: column; gap: 18px; }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
      gap: 10px;
    }
    .kpi-card {
      background: #F8FBFF;
      border: 1px solid #D7E1EC;
      border-top: 3px solid #1D5FAF;
      border-radius: 12px;
      padding: 12px;
    }
    .kpi-val { font-size: 22px; font-weight: 900; color: #0D2747; }
    .kpi-lbl { font-size: 12px; font-weight: 800; color: #1D5FAF; margin-top: 2px; }
    .kpi-hint { font-size: 11px; color: #4F6075; margin-top: 3px; }
    .section-card {
      border: 1px solid #E2EAF4;
      border-radius: 12px;
      padding: 14px 16px;
      page-break-inside: avoid;
    }
    .section-card h2 {
      margin: 0 0 10px;
      font-size: 15px;
      font-weight: 900;
      color: #0D2747;
      border-right: 4px solid #F5C451;
      padding-right: 8px;
    }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th {
      background: #0D2747;
      color: #FFFFFF;
      font-weight: 800;
      text-align: right;
      padding: 8px 10px;
    }
    td {
      border-bottom: 1px solid #E6EEF7;
      padding: 8px 10px;
      text-align: right;
    }
    tr:nth-child(even) td { background: #FAFBFD; }
    .empty-cell { text-align: center; color: #6B7D92; padding: 14px; }
    .bullet-list { margin: 0; padding: 0 18px 0 0; line-height: 1.8; font-size: 13px; }
    .footer {
      border-top: 1px solid #D7E1EC;
      padding: 14px 26px;
      background: #F8FBFF;
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 11px;
      color: #4F6075;
    }
    .print-bar {
      max-width: 960px;
      margin: 0 auto 14px;
      display: flex;
      justify-content: flex-end;
      gap: 10px;
    }
    .print-btn {
      background: #0D2747;
      color: #FFFFFF;
      border: none;
      border-radius: 10px;
      padding: 10px 18px;
      font-size: 13px;
      font-weight: 800;
      cursor: pointer;
    }
    @media print {
      body { background: #FFFFFF; padding: 0; }
      .print-bar { display: none; }
      .page { box-shadow: none; border: none; border-radius: 0; }
    }
  </style>
</head>
<body>
  <div class="print-bar">
    <button class="print-btn" onclick="window.print()">طباعة / حفظ بصيغة PDF</button>
  </div>
  <div class="page">
    <header class="letterhead">
      <div>
        <div class="brand">منصة مساري التعليمي | Masari Edu — ${escapeHtml(spec.organizationName)}</div>
        <h1>${escapeHtml(spec.title)}</h1>
        <p class="subtitle">${escapeHtml(spec.subtitle)}</p>
      </div>
      <div class="meta-box">
        ${spec.badgeText ? `<div class="badge">${escapeHtml(spec.badgeText)}</div><br/>` : ""}
        <div>تاريخ الإصدار: ${escapeHtml(issuedDate)}</div>
        ${spec.issuedBy ? `<div>أصدره: ${escapeHtml(spec.issuedBy)}</div>` : ""}
      </div>
    </header>
    <main class="content">
      <div class="kpi-grid">${kpisHtml}</div>
      ${highlightsHtml}
      ${tablesHtml}
    </main>
    <footer class="footer">
      <div>${escapeHtml(spec.footerNote || "تقرير رسمي صادر من بيانات قاعدة البيانات الفعلية — منصة مساري التعليمي.")}</div>
      <div>ختم واعتماد الإدارة: ______________________</div>
    </footer>
  </div>
</body>
</html>`;
}
