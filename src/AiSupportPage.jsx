import { useEffect, useRef, useState } from "react";
import {
  Bot,
  ChartNoAxesCombined,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Clock3,
  Cloud,
  Cpu,
  Download,
  ExternalLink,
  HardDrive,
  LockKeyhole,
  LoaderCircle,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  TrendingUp,
  UserRound,
  UsersRound,
} from "lucide-react";
import "./ai-support-page.css";

const starterQuestions = [
  {
    text: "Who are the highest sales performers this month?",
    hint: "Rank people by results",
    Icon: ChartNoAxesCombined,
  },
  {
    text: "Compare sales, talk time, and quality for a team",
    hint: "Side-by-side metrics",
    Icon: UsersRound,
  },
  {
    text: "Create a coaching plan from an employee's recent results",
    hint: "Turn gaps into actions",
    Icon: TrendingUp,
  },
  {
    text: "Show performance trends from the last 6 months",
    hint: "Spot the direction",
    Icon: Sparkles,
  },
];

function formatTime(seconds) {
  if (seconds == null) return "—";
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return `${hours.toLocaleString()}:${String(minutes).padStart(2, "0")}`;
}

function formatNumber(value, digits = 0, locale) {
  if (value == null || !Number.isFinite(Number(value))) return "—";
  return Number(value).toLocaleString(locale, { maximumFractionDigits: digits });
}

function renderInline(text, keyPrefix) {
  return String(text).split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return <strong key={`${keyPrefix}-${index}`}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return <code key={`${keyPrefix}-${index}`}>{part.slice(1, -1)}</code>;
    }
    return part;
  });
}

function containsArabic(value) {
  return /[\u0600-\u06FF]/.test(String(value || ""));
}

function MarkdownAnswer({ text, direction }) {
  const lines = String(text || "").split(/\r?\n/);
  const blocks = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index].trim();
    if (!line) { index += 1; continue; }
    if (/^(?:-{3,}|_{3,}|\*{3,})$/.test(line)) {
      blocks.push(<hr className="ai-support-answer-divider" key={`divider-${index}`} />);
      index += 1;
      continue;
    }
    if (/^\|.*\|$/.test(line) && index + 1 < lines.length && /^\|[\s:|-]+\|$/.test(lines[index + 1].trim())) {
      const headers = line.slice(1, -1).split("|").map((cell) => cell.trim());
      index += 2;
      const rows = [];
      while (index < lines.length && /^\|.*\|$/.test(lines[index].trim())) {
        rows.push(lines[index].trim().slice(1, -1).split("|").map((cell) => cell.trim()));
        index += 1;
      }
      blocks.push(<div className="ai-support-table-wrap" key={`table-${index}`}><table className="ai-support-answer-table">
        <thead><tr>{headers.map((header, cellIndex) => <th dir={direction} key={cellIndex}>{renderInline(header, `th-${cellIndex}`)}</th>)}</tr></thead>
        <tbody>{rows.map((row, rowIndex) => <tr key={rowIndex}>{headers.map((_, cellIndex) => <td dir={direction} key={cellIndex}>{renderInline(row[cellIndex] || "—", `td-${rowIndex}-${cellIndex}`)}</td>)}</tr>)}</tbody>
      </table></div>);
      continue;
    }
    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      const Heading = heading[1].length === 1 ? "h3" : "h4";
      blocks.push(<Heading dir={direction} key={`heading-${index}`}>{renderInline(heading[2], `heading-${index}`)}</Heading>);
      index += 1;
      continue;
    }
    if (/^[-*]\s+/.test(line) || /^\d+[.)]\s+/.test(line)) {
      const ordered = /^\d+[.)]\s+/.test(line);
      const List = ordered ? "ol" : "ul";
      const items = [];
      while (index < lines.length && (/^[-*]\s+/.test(lines[index].trim()) || /^\d+[.)]\s+/.test(lines[index].trim()))) {
        items.push(lines[index].trim().replace(/^(?:[-*]|\d+[.)])\s+/, ""));
        index += 1;
      }
      blocks.push(<List dir={direction} key={`list-${index}`}>{items.map((item, itemIndex) => <li dir={direction} key={itemIndex}>{renderInline(item, `list-${index}-${itemIndex}`)}</li>)}</List>);
      continue;
    }
    const paragraph = [line];
    index += 1;
    while (index < lines.length && lines[index].trim() && !/^(?:#{1,3}\s+|[-*]\s+|\d+[.)]\s+)/.test(lines[index].trim())) {
      paragraph.push(lines[index].trim());
      index += 1;
    }
    blocks.push(<p dir={direction} key={`paragraph-${index}`}>{renderInline(paragraph.join(" "), `paragraph-${index}`)}</p>);
  }
  return <div className="ai-support-rich-answer" dir={direction}>{blocks}</div>;
}

function ReportChart({ title, data, metric, color, format = formatNumber }) {
  const values = data.map((item) => item[metric] == null ? null : Number(item[metric]) || 0);
  if (!values.some((value) => value != null)) {
    return <section className="ai-support-chart-card"><h4>{title}</h4><p className="ai-support-chart-empty">No data is available for this metric in the selected period.</p></section>;
  }
  const max = Math.max(1, ...values.filter((value) => value != null));
  const width = 560;
  const height = 130;
  const left = 32;
  const right = 12;
  const top = 14;
  const bottom = 25;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const points = values.map((value, index) => ({
    x: left + (values.length < 2 ? plotWidth / 2 : index / (values.length - 1) * plotWidth),
    y: value == null ? null : top + plotHeight - value / max * plotHeight,
    value,
  }));
  const step = Math.max(1, Math.ceil(data.length / 8));
  return <section className="ai-support-chart-card">
    <h4>{title}</h4>
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${title} monthly trend`}>
      {[0, 0.5, 1].map((fraction) => {
        const y = top + plotHeight - fraction * plotHeight;
        return <g key={fraction}>
          <line x1={left} x2={width - right} y1={y} y2={y} className="ai-support-chart-grid" />
          <text x={left - 5} y={y + 3} textAnchor="end" className="ai-support-chart-axis">{format(max * fraction)}</text>
        </g>;
      })}
      {points.slice(1).map((point, pointIndex) => {
        const previous = points[pointIndex];
        return previous.value == null || point.value == null ? null : <line key={`segment-${pointIndex}`} x1={previous.x} y1={previous.y} x2={point.x} y2={point.y} stroke={color} strokeWidth="3" strokeLinecap="round" />;
      })}
      {points.map((point, pointIndex) => <g key={data[pointIndex].month}>
        {point.value != null && <circle cx={point.x} cy={point.y} r="3.5" fill={color}><title>{`${data[pointIndex].month}: ${format(point.value)}`}</title></circle>}
        {pointIndex % step === 0 && <text x={point.x} y={height - 5} textAnchor="middle" className="ai-support-chart-axis">{data[pointIndex].month.slice(2)}</text>}
      </g>)}
    </svg>
  </section>;
}

function downloadReport(report, locale = "en") {
  const isArabic = locale === "ar";
  const rows = [
    isArabic
      ? ["الشهر", "المبيعات", "وقت التحدث (ثوانٍ)", "المكالمات", "المكالمات الفائتة", "المكالمات المُقيّمة", "تقييم الجودة"]
      : ["Month", "Sales", "Talking time (seconds)", "Calls", "Missed calls", "Evaluated calls", "Quality score"],
    ...(report.monthly || []).map((item) => [
      item.month,
      item.sales,
      item.talkingTimeSeconds,
      item.calls,
      item.missedCalls,
      item.evaluatedCalls,
      item.qualityScore,
    ]),
    ...(report.latestEmployees?.length ? [
      [],
      isArabic
        ? ["الموظف", "الفريق", "المبيعات", "وقت التحدث (ثوانٍ)", "المكالمات", "المكالمات الفائتة", "تقييم الجودة"]
        : ["Employee", "Team", "Sales", "Talking time (seconds)", "Calls", "Missed calls", "Quality score"],
      ...report.latestEmployees.map((employee) => [
        employee.employee,
        employee.team,
        employee.sales,
        employee.talkingTimeSeconds,
        employee.calls,
        employee.missedCalls,
        employee.qualityScore,
      ]),
    ] : []),
    ...(report.teamEmployees?.length ? [
      [],
      isArabic
        ? ["الموظف", "الفريق", "المبيعات", "الجودة", "المكالمات", "تغير المبيعات (%)", "تغير الجودة (نقطة)"]
        : ["Employee", "Team", "Sales", "Quality", "Calls", "Sales change (%)", "Quality change (points)"],
      ...report.teamEmployees.map((employee) => [
        employee.employee,
        employee.team,
        employee.sales,
        employee.qualityScore,
        employee.calls,
        employee.salesChangePercent,
        employee.qualityChangePoints,
      ]),
    ] : []),
  ];
  const csv = rows.map((row) => row.map((value) => {
    let text = String(value ?? "");
    if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  }).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${String(report.title || "performance-report").replace(/[^\p{L}\p{N}-]+/gu, "-") || "performance-report"}.csv`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function PerformanceReport({ report, locale = "en" }) {
  if (!report?.monthly?.length) return null;
  const isArabic = locale === "ar";
  const numberLocale = isArabic ? "ar-EG" : undefined;
  const last = report.monthly.at(-1);
  const formatChange = (value, suffix) => value == null
    ? "—"
    : `${Number(value) > 0 ? "+" : ""}${formatNumber(value, 1, numberLocale)}${suffix}`;
  const titleTail = String(report.title || "").replace(/^(?:Performance report|Team report)\s*[·-]\s*/i, "");
  const reportTitle = isArabic
    ? `${report.scope === "employee" ? "تقرير أداء الموظف" : report.scope === "team" ? "تقرير الفريق" : "أداء مساحة العمل"}${report.scope === "workspace" ? "" : ` · ${titleTail}`}`
    : report.title;
  return <section className="ai-support-report" dir={isArabic ? "rtl" : "ltr"}>
    <header className="ai-support-report-header">
      <div><span className="ai-support-report-eyebrow"><ChartNoAxesCombined size={14} />{isArabic ? "تقرير البيانات" : "DATA REPORT"}</span><h3 dir="auto">{reportTitle}</h3>
        <p><bdi dir="ltr">{report.period.startMonth} – {report.period.endMonth}</bdi> · {formatNumber(report.employeeCount, 0, numberLocale)} {isArabic ? "موظف" : `employee${report.employeeCount === 1 ? "" : "s"}`}{report.truncated ? (isArabic ? " · عينة محدودة" : " · limited sample shown") : ""}</p>
      </div>
      <button type="button" onClick={() => downloadReport(report, locale)}><Download size={14} />{isArabic ? "تصدير CSV" : "Export CSV"}</button>
    </header>
    {report.truncated && <p className="ai-support-report-note">{isArabic
      ? `الإجماليات تشمل أول ${formatNumber(report.employeeCount, 0, numberLocale)} موظف ضمن نتائج البحث. حدّد فريقًا أو موظفًا للحصول على تقرير أدق.`
      : `The totals use the first ${report.employeeCount} employees returned by the workspace search. Ask for a specific team or employee for a focused report.`}</p>}
    <div className="ai-support-report-metrics">
      <article><span>{isArabic ? "المبيعات" : "Sales"} · <bdi dir="ltr">{last.month}</bdi></span><strong dir="ltr">{formatNumber(last.sales, 0, numberLocale)}</strong></article>
      <article><span>{isArabic ? "وقت التحدث" : "Talk time"} · <bdi dir="ltr">{last.month}</bdi></span><strong dir="ltr">{formatTime(last.talkingTimeSeconds)}</strong></article>
      <article><span>{isArabic ? "المكالمات" : "Calls"} · <bdi dir="ltr">{last.month}</bdi></span><strong dir="ltr">{formatNumber(last.calls, 0, numberLocale)}</strong></article>
      <article><span>{isArabic ? "تقييم الجودة" : "Quality score"} · <bdi dir="ltr">{last.month}</bdi></span><strong dir="ltr">{last.qualityScore == null ? "—" : `${formatNumber(last.qualityScore, 1, numberLocale)}%`}</strong></article>
    </div>
    <div className="ai-support-report-charts">
      <ReportChart title={isArabic ? "المبيعات حسب الشهر" : "Sales by month"} data={report.monthly} metric="sales" color="var(--theme-color-405f4eff, #405f4e)" format={(value) => formatNumber(value, 0, numberLocale)} />
      <ReportChart title={isArabic ? "وقت التحدث حسب الشهر" : "Talking time by month"} data={report.monthly} metric="talkingTimeSeconds" color="#4086b8" format={(seconds) => `${formatNumber(seconds / 3600, 0, numberLocale)} ${isArabic ? "س" : "h"}`} />
      <ReportChart title={isArabic ? "المكالمات حسب الشهر" : "Calls by month"} data={report.monthly} metric="calls" color="#805ad5" format={(value) => formatNumber(value, 0, numberLocale)} />
      <ReportChart title={isArabic ? "تقييم الجودة حسب الشهر" : "Quality score by month"} data={report.monthly} metric="qualityScore" color="#b7791f" format={(score) => `${formatNumber(score, 0, numberLocale)}%`} />
    </div>
    {report.teamEmployeesTruncated && <p className="ai-support-report-note">{isArabic
      ? "جدول الفريق يعرض أول 100 موظف من النتائج. حدّد فريقًا أصغر لعرض القائمة كاملة."
      : "The team table is limited to the first 100 employees returned. Ask about a smaller group for a complete breakdown."}</p>}
    {report.latestEmployees?.length > 1 && !report.teamEmployees?.length && <div className="ai-support-table-wrap"><table className="ai-support-answer-table ai-support-report-table">
      <thead><tr>{(isArabic ? ["الموظف", "الفريق", "المبيعات", "وقت التحدث", "المكالمات", "الفائتة", "الجودة"] : ["Employee", "Team", "Sales", "Talk time", "Calls", "Missed", "Quality"]).map((label) => <th dir="auto" key={label}>{label}</th>)}</tr></thead>
      <tbody>{report.latestEmployees.map((employee) => <tr key={`${employee.employee}-${employee.team}`}>
        <td dir="auto">{employee.employee}</td><td dir="auto">{employee.team}</td><td dir="ltr">{formatNumber(employee.sales, 0, numberLocale)}</td>
        <td dir="ltr">{formatTime(employee.talkingTimeSeconds)}</td><td dir="ltr">{formatNumber(employee.calls, 0, numberLocale)}</td>
        <td dir="ltr">{formatNumber(employee.missedCalls, 0, numberLocale)}</td><td dir="ltr">{employee.qualityScore == null ? "—" : `${formatNumber(employee.qualityScore, 1, numberLocale)}%`}</td>
      </tr>)}</tbody>
    </table></div>}
    {report.teamEmployees?.length > 0 && <div className="ai-support-table-wrap">
      <table className="ai-support-answer-table ai-support-report-table ai-support-team-table">
        <thead><tr>{(isArabic ? ["الموظف", "المبيعات", "الجودة", "المكالمات", "تغير المبيعات", "تغير الجودة"] : ["Employee", "Sales", "Quality", "Calls", "Sales change", "Quality change"]).map((label) => <th dir="auto" key={label}>{label}</th>)}</tr></thead>
        <tbody>{report.teamEmployees.map((employee) => <tr key={`${employee.employee}-${employee.team}`}>
          <td dir="auto">{employee.employee}</td>
          <td dir="ltr">{formatNumber(employee.sales, 0, numberLocale)}</td>
          <td dir="ltr">{employee.qualityScore == null ? "—" : `${formatNumber(employee.qualityScore, 1, numberLocale)}%`}</td>
          <td dir="ltr">{formatNumber(employee.calls, 0, numberLocale)}</td>
          <td dir="ltr">{formatChange(employee.salesChangePercent, "%")}</td>
          <td dir="ltr">{formatChange(employee.qualityChangePoints, isArabic ? " نقطة" : " pts")}</td>
        </tr>)}</tbody>
      </table>
    </div>}
  </section>;
}

function formatTimeLabel(value) {
  return new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export default function AiSupportPage() {
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState("");
  const [provider, setProvider] = useState(() => localStorage.getItem("ai-support-provider") === "ollama" ? "ollama" : "cloud");
  const [ollamaStatus, setOllamaStatus] = useState({ checking: true, available: false, modelAvailable: false });
  const [ollamaProgress, setOllamaProgress] = useState(null);
  const [ollamaDownloading, setOllamaDownloading] = useState(false);
  const [ollamaConsent, setOllamaConsent] = useState(false);
  const endOfMessagesRef = useRef(null);

  useEffect(() => {
    endOfMessagesRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, sending]);

  useEffect(() => {
    let active = true;
    const unsubscribe = window.qaDesk.aiSupport.onOllamaProgress((progress) => {
      if (active) setOllamaProgress(progress);
    });
    window.qaDesk.aiSupport.ollamaStatus().then((result) => {
      if (active) setOllamaStatus(result.ok
        ? { ...result, checking: false }
        : { checking: false, available: false, modelAvailable: false });
    }).catch(() => {
      if (active) setOllamaStatus({ checking: false, available: false, modelAvailable: false });
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  function chooseProvider(nextProvider) {
    setProvider(nextProvider);
    localStorage.setItem("ai-support-provider", nextProvider);
    setChatError("");
  }

  async function refreshOllamaStatus() {
    try {
      const result = await window.qaDesk.aiSupport.ollamaStatus();
      if (!result.ok) throw new Error(result.message || "Ollama status could not be checked.");
      setOllamaStatus({ ...result, checking: false });
    } catch (error) {
      setChatError(error.message || "Ollama status could not be checked.");
    }
  }

  async function downloadOllamaModel() {
    if (!ollamaConsent || ollamaDownloading || !ollamaStatus?.available) return;
    setOllamaDownloading(true);
    setOllamaProgress({ status: "Starting download", completed: 0, total: 0, percent: null });
    setChatError("");
    try {
      const result = await window.qaDesk.aiSupport.ollamaPull();
      if (!result.ok) throw new Error(result.message || "The local model could not be downloaded.");
      const status = await window.qaDesk.aiSupport.ollamaStatus();
      if (!status.ok) throw new Error(status.message || "The model was downloaded, but its status could not be verified.");
      setOllamaStatus({ ...status, checking: false });
      if (!status.modelAvailable) throw new Error("Ollama finished the download, but the model is not listed as installed. Refresh status and try again.");
      chooseProvider("ollama");
      setOllamaConsent(false);
    } catch (error) {
      setChatError(error.message || "The local model could not be downloaded.");
    } finally {
      setOllamaDownloading(false);
      setOllamaProgress(null);
    }
  }

  async function sendMessage(event) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;
    setChatError("");
    const updatedMessages = [...messages, { role: "user", text, createdAt: new Date().toISOString() }];
    setMessages(updatedMessages);
    setDraft("");
    setSending(true);
    try {
      const result = await window.qaDesk.aiSupport.chat({
        provider,
        messages: updatedMessages.slice(-12).map(({ role, text: messageText }) => ({ role, text: messageText })),
      });
      if (!result.ok) throw new Error(result.message || "AI Support could not answer this question.");
      setMessages((current) => [...current, {
        role: "model",
        text: result.answer,
        question: text,
        report: result.report || null,
        model: result.model || (provider === "ollama" ? "Ollama" : "AI Support"),
        createdAt: new Date().toISOString(),
      }]);
    } catch (error) {
      setMessages(messages);
      setDraft(text);
      setChatError(error.message || "AI Support could not answer this question.");
    } finally {
      setSending(false);
    }
  }

  function startNewChat() {
    setMessages([]);
    setDraft("");
    setChatError("");
  }

  return (
    <section className="ai-support-page">
      <div className="ai-support-shell">
        <aside className="ai-support-rail">
          <div className="ai-support-brand">
            <span className="ai-support-brand-orb"><Bot size={22} /></span>
            <div>
              <span className="ai-support-kicker">Operations copilot</span>
              <h1>AI Support</h1>
            </div>
          </div>
          <p className="ai-support-rail-lead">
            Ask about people, teams, performance, or coaching. Answers stay within your account permissions.
          </p>

          <div className="ai-support-capability-list">
            <div className="ai-support-capability">
              <span><ChartNoAxesCombined size={16} /></span>
              <div>
                <strong>Performance</strong>
                <small>Sales, quality, calls, and trends.</small>
              </div>
            </div>
            <div className="ai-support-capability">
              <span><UsersRound size={16} /></span>
              <div>
                <strong>People &amp; teams</strong>
                <small>Look up records and compare results.</small>
              </div>
            </div>
            <div className="ai-support-capability">
              <span><TrendingUp size={16} /></span>
              <div>
                <strong>Coaching</strong>
                <small>Turn results into next steps.</small>
              </div>
            </div>
          </div>

          <section className={`ai-support-local ${ollamaStatus?.modelAvailable ? "is-ready" : ""}`}>
            <div className="ai-support-local-heading">
              <span className="ai-support-local-icon">
                {ollamaStatus?.modelAvailable ? <CheckCircle2 size={16} /> : <HardDrive size={16} />}
              </span>
              <div>
                <h2>{ollamaStatus?.modelAvailable ? "Local AI is ready" : "Private local AI"}</h2>
                <p>
                  {ollamaStatus?.modelAvailable
                    ? "Qwen3 8B is installed on this computer."
                    : "Run the assistant on-device without cloud quotas."}
                </p>
              </div>
              <button
                type="button"
                className="ai-support-icon-button"
                onClick={() => void refreshOllamaStatus()}
                disabled={ollamaDownloading}
                title="Check Ollama again"
                aria-label="Check Ollama again"
              >
                <RefreshCw size={14} />
              </button>
            </div>
            {!ollamaStatus?.modelAvailable && (
              <div className="ai-support-local-body">
                {ollamaStatus?.checking ? (
                  <p>Checking for Ollama on this computer...</p>
                ) : !ollamaStatus?.available ? (
                  <div className="ai-support-local-install">
                    <p>Ollama is not running. Install it, start it, then check again.</p>
                    <a href="https://ollama.com/download" target="_blank" rel="noreferrer">
                      Get Ollama <ExternalLink size={13} />
                    </a>
                  </div>
                ) : (
                  <>
                    <p className="ai-support-local-specs">
                      <HardDrive size={14} /> Qwen3 8B · 5.2 GB · 16 GB RAM recommended
                    </p>
                    <label className="ai-support-local-consent">
                      <input
                        type="checkbox"
                        checked={ollamaConsent}
                        onChange={(event) => setOllamaConsent(event.target.checked)}
                        disabled={ollamaDownloading}
                      />
                      <span>I approve downloading Qwen3 8B (about 5.2 GB) to this computer.</span>
                    </label>
                    <button
                      type="button"
                      className="ai-support-download"
                      onClick={() => void downloadOllamaModel()}
                      disabled={!ollamaConsent || ollamaDownloading}
                    >
                      {ollamaDownloading ? <LoaderCircle size={15} className="ai-support-spin" /> : <Download size={15} />}
                      {ollamaDownloading ? "Downloading model..." : "Download local model"}
                    </button>
                    {ollamaDownloading && (
                      <div className="ai-support-progress" role="status">
                        <div>
                          <span>{ollamaProgress?.status || "Preparing download"}</span>
                          <span>{ollamaProgress?.percent == null ? "—" : `${ollamaProgress.percent}%`}</span>
                        </div>
                        <progress max="100" value={ollamaProgress?.percent ?? 0} />
                      </div>
                    )}
                  </>
                )}
                {ollamaStatus?.memoryBytes > 0 && (
                  <small>
                    {Math.round(ollamaStatus.memoryBytes / (1024 ** 3))} GB RAM detected. Speed depends on memory and CPU.
                  </small>
                )}
              </div>
            )}
          </section>

          <div className="ai-support-prompts">
            <div className="ai-support-prompts-heading">
              <span>Quick prompts</span>
            </div>
            {starterQuestions.slice(0, 3).map((question) => (
              <button
                type="button"
                className="ai-support-prompt"
                key={question.text}
                onClick={() => setDraft(question.text)}
              >
                <question.Icon size={14} />
                <span>{question.text}</span>
              </button>
            ))}
          </div>

          <div className="ai-support-privacy">
            {provider === "ollama" ? <LockKeyhole size={16} /> : <ShieldAlert size={16} />}
            <p>
              {provider === "ollama"
                ? "Local mode keeps the AI request on this computer. Workspace access is still permission-scoped."
                : "Only employee and team data permitted for your account is included in answers."}
            </p>
          </div>
        </aside>

        <div className="ai-support-stage">
          <header className="ai-support-toolbar">
            <div className="ai-support-identity">
              <span className="ai-support-avatar"><Sparkles size={18} /></span>
              <div>
                <strong>AI Support</strong>
                <span>
                  <span className="ai-support-live" />
                  {provider === "ollama" ? "Private on this device" : "Secure workspace access"}
                </span>
              </div>
            </div>
            <div className="ai-support-toolbar-actions">
              <div className="ai-support-mode" role="group" aria-label="AI provider">
                <button
                  type="button"
                  className={provider === "cloud" ? "is-active" : ""}
                  onClick={() => chooseProvider("cloud")}
                >
                  <Cloud size={14} /> Cloud
                </button>
                <button
                  type="button"
                  className={provider === "ollama" ? "is-active" : ""}
                  onClick={() => chooseProvider("ollama")}
                  disabled={!ollamaStatus?.modelAvailable}
                  title={ollamaStatus?.modelAvailable ? "Use local Qwen3 8B" : "Download the local model first"}
                >
                  <Cpu size={14} /> Local
                </button>
              </div>
              <button
                type="button"
                className="ai-support-new"
                onClick={startNewChat}
                disabled={!messages.length && !draft}
              >
                <Plus size={16} />
                <span>New chat</span>
              </button>
            </div>
          </header>

          <div className="ai-support-thread" role="log" aria-live="polite" aria-relevant="additions text">
            {!messages.length ? (
              <div className="ai-support-welcome">
                <div className="ai-support-welcome-mark">
                  <span />
                  <Sparkles size={28} />
                </div>
                <span className="ai-support-kicker">Your AI workspace</span>
                <h2>What would you like to know?</h2>
                <p>Ask a question to get a clear answer grounded in the data available to your account.</p>
                <div className="ai-support-starters">
                  {starterQuestions.map((question) => (
                    <button type="button" key={question.text} onClick={() => setDraft(question.text)}>
                      <span className="ai-support-starter-icon"><question.Icon size={16} /></span>
                      <span>
                        <strong>{question.hint}</strong>
                        {question.text}
                      </span>
                      <ChevronRight size={15} />
                    </button>
                  ))}
                </div>
              </div>
            ) : messages.map((message, index) => (
              <article className={`ai-support-message ai-support-message-${message.role}`} key={`${message.createdAt}-${index}`}>
                <span className="ai-support-message-avatar">
                  {message.role === "user" ? <UserRound size={16} /> : <Sparkles size={16} />}
                </span>
                <div className="ai-support-message-body">
                  {message.role === "model" && (
                    <div className="ai-support-message-meta">
                      <strong dir="ltr">
                        {message.model === "gemini-3.6-flash"
                          ? "AI Support · Gemini fallback"
                          : `AI Support · ${message.model || "AI model"}`}
                      </strong>
                    </div>
                  )}
                  {message.role === "user" ? (
                    <p className="ai-support-message-text" dir="auto">{message.text}</p>
                  ) : (
                    <MarkdownAnswer
                      text={message.text}
                      direction={containsArabic(message.question) ? "rtl" : "ltr"}
                    />
                  )}
                  {message.report && (
                    <PerformanceReport
                      report={message.report}
                      locale={containsArabic(message.question) ? "ar" : "en"}
                    />
                  )}
                  <div className="ai-support-message-footer">
                    <time dir="ltr">{formatTimeLabel(message.createdAt)}</time>
                    {message.role === "user" && <CheckCircle2 size={13} aria-label="Sent" />}
                  </div>
                </div>
              </article>
            ))}
            {sending && (
              <div className="ai-support-typing" role="status">
                <span className="ai-support-message-avatar"><Sparkles size={15} /></span>
                <span className="ai-support-typing-bubble">
                  <i /><i /><i />
                  Searching authorized data and preparing your answer...
                </span>
              </div>
            )}
            <div ref={endOfMessagesRef} />
          </div>

          {chatError && (
            <p className="ai-support-error" role="alert">
              <CircleAlert size={16} />
              {chatError}
            </p>
          )}

          <form className="ai-support-composer" onSubmit={sendMessage}>
            <div className="ai-support-composer-shell">
              <textarea
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    event.currentTarget.form.requestSubmit();
                  }
                }}
                maxLength={4000}
                placeholder="Ask about performance, people, or coaching..."
                rows={2}
                aria-label="Ask AI Support"
                disabled={sending}
              />
              <div className="ai-support-composer-bar">
                <span>{draft.length.toLocaleString()}/4,000 · Verify important answers.</span>
                <span>Enter to send · Shift + Enter for a new line</span>
                <button type="submit" aria-label="Send message" title="Send message" disabled={!draft.trim() || sending}>
                  {sending ? <LoaderCircle size={18} className="ai-support-spin" /> : <Send size={18} />}
                </button>
              </div>
            </div>
            <p className="ai-support-disclaimer">
              <Clock3 size={12} /> Chat history is cleared when you start a new chat or leave this page.
            </p>
          </form>
        </div>
      </div>
    </section>
  );
}
