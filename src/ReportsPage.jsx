import { useEffect, useMemo, useState } from "react";
import { Activity, CalendarRange, ChartNoAxesCombined, Clock3, FileSpreadsheet, Headphones, Search, Target, Users } from "lucide-react";
import "./reports-page.css";

const MAX_REPORT_MONTHS = 36;

const metricOptions = [
  { id: "talkingTime", label: "Talk time", icon: Clock3 },
  { id: "answeredCalls", label: "Answered calls", icon: Headphones },
  { id: "unansweredCalls", label: "Unanswered calls", icon: Headphones },
  { id: "sales", label: "Sales", icon: Activity },
  { id: "custom", label: "Custom KPI", icon: Target },
];

function currentMonth() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function shiftMonth(month, offset) {
  const [year, monthNumber] = month.split("-").map(Number);
  const date = new Date(year, monthNumber - 1 + offset, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function monthRange(fromMonth, toMonth) {
  const months = [];
  let month = fromMonth;
  while (month <= toMonth && months.length <= MAX_REPORT_MONTHS) {
    months.push(month);
    month = shiftMonth(month, 1);
  }
  return months;
}

function monthLabel(month, options = { month: "short", year: "2-digit" }) {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Date(year, monthNumber - 1, 1).toLocaleDateString("en-US", options);
}

function daysOfMonth(month) {
  const [year, monthNumber] = month.split("-").map(Number);
  const count = new Date(year, monthNumber, 0).getDate();
  return Array.from({ length: count }, (_, index) => `${month}-${String(index + 1).padStart(2, "0")}`);
}

function periodLabel(period, granularity, options = { month: "short", year: "2-digit" }) {
  return granularity === "daily"
    ? String(Number(period.slice(-2)))
    : monthLabel(period, options);
}

function formatTime(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainingSeconds = total % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`;
}

function formatValue(value, metric) {
  if (metric === "talkingTime") return formatTime(value);
  return Number(value || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function customKpiStorageKey(name) {
  return encodeURIComponent(name).replaceAll(".", "%2E");
}

function customKpiValue(employee, name, month) {
  const key = customKpiStorageKey(name);
  const monthlyValue = employee.customKpiAchievementsByMonth?.[month];
  if (monthlyValue && Object.hasOwn(monthlyValue, key)) return Number(monthlyValue[key] ?? 0);
  return month === currentMonth() ? Number(employee.customKpiAchievements?.[name] || 0) : 0;
}

function isEmployeeEligibleForKpi(employee, team, kpi) {
  const level = String(employee.employeeType || "Agent").toLowerCase() === "senior" ? "senior" : "agent";
  return level === kpi.level && (team.kpis?.[level]?.custom || []).some((item) => item.enabled && item.name === kpi.name);
}

function getEmployeeMetric(employee, month, metric, records, selectedKpi) {
  if (metric === "custom") return selectedKpi ? customKpiValue(employee, selectedKpi.name, month) : 0;
  const values = records[month]?.[employee.id] || {};
  if (metric === "talkingTime") return Number(values.talkingTime || 0);
  if (metric === "answeredCalls") return Number(values.answeredCalls || 0);
  if (metric === "unansweredCalls") return Number(values.unansweredCalls || 0);
  return Number(values.sales || 0);
}

function TrendChart({ employee, periods, values, metric, metricLabel, granularity }) {
  const width = 800;
  const height = 270;
  const plot = { left: 68, right: 24, top: 20, bottom: 56 };
  const plotWidth = width - plot.left - plot.right;
  const plotHeight = height - plot.top - plot.bottom;
  const maxValue = Math.max(1, ...values);
  const points = values.map((value, index) => ({
    x: plot.left + (periods.length < 2 ? plotWidth / 2 : (index / (periods.length - 1)) * plotWidth),
    y: plot.top + plotHeight - (value / maxValue) * plotHeight,
    value,
  }));
  const step = granularity === "daily" ? 5 : Math.max(1, Math.ceil(periods.length / 12));
  const pointList = points.map((point) => `${point.x},${point.y}`).join(" ");

  return <section className="reports-chart-card" aria-label={`${metricLabel} analysis for ${employee.fullName}`}>
    <header>
      <div>
        <span className="reports-chart-kicker">AGENT ANALYSIS</span>
        <h3>{employee.fullName}</h3>
        <p>{metricLabel} by {granularity === "daily" ? "day" : "month"} · {granularity === "daily" ? monthLabel(periods[0].slice(0, 7), { month: "long", year: "numeric" }) : `${monthLabel(periods[0], { month: "long", year: "numeric" })} – ${monthLabel(periods[periods.length - 1], { month: "long", year: "numeric" })}`}</p>
      </div>
      <div className="reports-chart-total"><small>Total</small><strong>{formatValue(values.reduce((sum, value) => sum + value, 0), metric)}</strong></div>
    </header>
    <div className="reports-chart-wrap">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${metricLabel} trend for ${employee.fullName}`}>
        <title>{`${metricLabel} trend for ${employee.fullName}`}</title>
        {[0, 0.5, 1].map((fraction) => {
          const y = plot.top + plotHeight - fraction * plotHeight;
          return <g key={fraction}>
            <line x1={plot.left} x2={width - plot.right} y1={y} y2={y} className="reports-chart-grid" />
            <text x={plot.left - 10} y={y + 4} textAnchor="end" className="reports-chart-axis">{formatValue(maxValue * fraction, metric)}</text>
          </g>;
        })}
        <polyline points={pointList} className="reports-chart-line" />
        {points.map((point, index) => <g key={periods[index]}>
          <circle cx={point.x} cy={point.y} r="4.5" className="reports-chart-point"><title>{`${granularity === "daily" ? `${periods[index].slice(0, 7)}-${periods[index].slice(-2)}` : monthLabel(periods[index], { month: "long", year: "numeric" })}: ${formatValue(point.value, metric)}`}</title></circle>
          {index % step === 0 && <text x={point.x} y={height - 20} textAnchor="middle" className="reports-chart-axis">{periodLabel(periods[index], granularity)}</text>}
        </g>)}
      </svg>
    </div>
  </section>;
}

export default function ReportsPage() {
  const thisMonth = useMemo(() => currentMonth(), []);
  const [fromMonth, setFromMonth] = useState(() => shiftMonth(thisMonth, -5));
  const [toMonth, setToMonth] = useState(thisMonth);
  const [metric, setMetric] = useState("talkingTime");
  const [granularity, setGranularity] = useState("daily");
  const [selectedKpiKey, setSelectedKpiKey] = useState("");
  const [selectedTeam, setSelectedTeam] = useState("all");
  const [query, setQuery] = useState("");
  const [baseData, setBaseData] = useState(null);
  const [baseLoading, setBaseLoading] = useState(true);
  const [baseError, setBaseError] = useState("");
  const [records, setRecords] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [exportMessage, setExportMessage] = useState("");
  const [exportFailed, setExportFailed] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState("");
  const usesDailyGranularity = granularity === "daily" && metric !== "sales" && metric !== "custom";

  useEffect(() => {
    let active = true;
    async function loadBaseData() {
      try {
        const [teamsResult, employeesResult] = await Promise.all([
          window.qaDesk.teams.list(),
          window.qaDesk.employees.list(),
        ]);
        if (!teamsResult.ok) throw new Error(teamsResult.message || "Teams could not be loaded.");
        if (!employeesResult.ok) throw new Error(employeesResult.message || "Employees could not be loaded.");
        if (active) setBaseData({ teams: teamsResult.teams, employees: employeesResult.employees });
      } catch (loadError) {
        console.error("Reports data could not be loaded:", loadError);
        if (active) setBaseError(loadError instanceof Error ? loadError.message : "Reports data could not be loaded.");
      } finally {
        if (active) setBaseLoading(false);
      }
    }

    void loadBaseData();
    return () => { active = false; };
  }, []);

  const teamsById = useMemo(() => new Map((baseData?.teams || []).map((team) => [team.id, team])), [baseData]);
  const visibleEmployees = useMemo(() => (baseData?.employees || []).filter((employee) =>
    employee.employmentStatus === "Active" && teamsById.has(employee.teamId)), [baseData, teamsById]);
  const customKpis = useMemo(() => {
    const definitions = new Map();
    for (const team of baseData?.teams || []) {
      for (const level of ["agent", "senior"]) {
        for (const kpi of team.kpis?.[level]?.custom || []) {
          if (!kpi.enabled || !kpi.name) continue;
          const key = `${level}:${kpi.name}`;
          if (!definitions.has(key)) definitions.set(key, { key, name: kpi.name, level });
        }
      }
    }
    return [...definitions.values()].sort((first, second) => first.name.localeCompare(second.name));
  }, [baseData]);
  const selectedKpi = customKpis.find((kpi) => kpi.key === selectedKpiKey) || customKpis[0] || null;

  useEffect(() => {
    if (!baseData || baseError) return undefined;
    let active = true;

    async function loadMetrics() {
      setLoading(true);
      setError("");
      setSelectedEmployeeId("");
      const months = monthRange(fromMonth, toMonth);
      if (!/^\d{4}-\d{2}$/.test(toMonth) || (!usesDailyGranularity && (!/^\d{4}-\d{2}$/.test(fromMonth) || !months.length || fromMonth > toMonth))) {
        setError("Choose a valid month range.");
        setLoading(false);
        return;
      }
      if (!usesDailyGranularity && months.length > MAX_REPORT_MONTHS) {
        setError(`The report range cannot exceed ${MAX_REPORT_MONTHS} months.`);
        setLoading(false);
        return;
      }
      if (metric === "custom") {
        setRecords({});
        setLoading(false);
        return;
      }

      try {
        const nextRecords = {};
        if (usesDailyGranularity) {
          const dates = daysOfMonth(toMonth);
          if (metric === "talkingTime") {
            for (let index = 0; index < dates.length; index += 5) {
              const batch = await Promise.all(dates.slice(index, index + 5).map(async (date) => {
                const result = await window.qaDesk.talkingTime.list(toMonth, date);
                if (!result.ok) throw new Error(result.message || "Talk-time data could not be loaded.");
                const byEmployee = {};
                result.teams.forEach((team) => team.employees.forEach((employee) => {
                  byEmployee[employee.id] = { talkingTime: Number(employee.dailySeconds || 0) };
                }));
                return [date, byEmployee];
              }));
              batch.forEach(([date, values]) => { nextRecords[date] = values; });
            }
          } else {
            const result = await window.qaDesk.callsTracking.list(toMonth);
            if (!result.ok) throw new Error(result.message || "Call data could not be loaded.");
            result.teams.forEach((team) => team.employees.forEach((employee) => {
              Object.entries(employee.days || {}).forEach(([date, entry]) => {
                nextRecords[date] ||= {};
                nextRecords[date][employee.id] = {
                  answeredCalls: Number(entry.calls || 0),
                  unansweredCalls: Number(entry.missedCalls || 0),
                };
              });
            }));
          }
          if (active) setRecords(nextRecords);
          return;
        }

        for (let index = 0; index < months.length; index += 3) {
          const batch = await Promise.all(months.slice(index, index + 3).map(async (month) => {
            if (metric === "talkingTime") {
              const result = await window.qaDesk.talkingTime.list(month, `${month}-01`);
              if (!result.ok) throw new Error(result.message || "Talk-time data could not be loaded.");
              const byEmployee = {};
              result.teams.forEach((team) => team.employees.forEach((employee) => {
                byEmployee[employee.id] = { talkingTime: Number(employee.monthTotalSeconds || 0) };
              }));
              return [month, byEmployee];
            }
            if (metric === "answeredCalls" || metric === "unansweredCalls") {
              const result = await window.qaDesk.callsTracking.list(month);
              if (!result.ok) throw new Error(result.message || "Call data could not be loaded.");
              const byEmployee = {};
              result.teams.forEach((team) => team.employees.forEach((employee) => {
                const entries = Object.values(employee.days || {});
                byEmployee[employee.id] = {
                  answeredCalls: entries.reduce((sum, entry) => sum + (Number(entry.calls) || 0), 0),
                  unansweredCalls: entries.reduce((sum, entry) => sum + (Number(entry.missedCalls) || 0), 0),
                };
              }));
              return [month, byEmployee];
            }
            const result = await window.qaDesk.qualityEvaluation.list(month);
            if (!result.ok) throw new Error(result.message || "Sales data could not be loaded.");
            const byEmployee = {};
            result.employees.forEach((employee) => {
              byEmployee[employee.id] = { sales: Number(employee.sales || 0) };
            });
            return [month, byEmployee];
          }));
          batch.forEach(([month, values]) => { nextRecords[month] = values; });
        }
        if (active) setRecords(nextRecords);
      } catch (loadError) {
        console.error("Reports metric data could not be loaded:", loadError);
        if (active) setError(loadError instanceof Error ? loadError.message : "Report data could not be loaded.");
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadMetrics();
    return () => { active = false; };
  }, [baseData, baseError, fromMonth, toMonth, metric, usesDailyGranularity]);

  const months = useMemo(() => monthRange(fromMonth, toMonth), [fromMonth, toMonth]);
  const periods = useMemo(() => usesDailyGranularity ? daysOfMonth(toMonth) : months, [usesDailyGranularity, toMonth, months]);
  const filteredTeams = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    return (baseData?.teams || [])
      .filter((team) => selectedTeam === "all" || team.id === selectedTeam)
      .map((team) => ({
        ...team,
        employees: visibleEmployees.filter((employee) => {
          if (employee.teamId !== team.id) return false;
          if (metric === "custom" && (!selectedKpi || !isEmployeeEligibleForKpi(employee, team, selectedKpi))) return false;
          if (!normalizedQuery) return true;
          return [employee.fullName, employee.code3cx, employee.awfarCode]
            .some((value) => String(value || "").toLocaleLowerCase().includes(normalizedQuery));
        }),
      }))
      .filter((team) => team.employees.length > 0);
  }, [baseData, visibleEmployees, selectedTeam, metric, selectedKpi, query]);
  const rows = useMemo(() => filteredTeams.flatMap((team) => team.employees.map((employee) => ({
    team,
    employee,
    values: periods.map((period) => getEmployeeMetric(employee, period, metric, records, selectedKpi)),
  }))), [filteredTeams, periods, metric, records, selectedKpi]);
  const totalValue = rows.reduce((total, row) => total + row.values.reduce((sum, value) => sum + value, 0), 0);
  const selectedRow = rows.find((row) => row.employee.id === selectedEmployeeId);
  const metricLabel = metric === "custom" ? selectedKpi?.name || "Custom KPI" : metricOptions.find((option) => option.id === metric)?.label || "Report";

  useEffect(() => {
    setExportMessage("");
    setExportFailed(false);
  }, [fromMonth, toMonth, metric, granularity, selectedTeam, query, selectedKpiKey]);

  async function exportExcel() {
    if (!rows.length || exporting) return;
    setExporting(true);
    setExportMessage("");
    setExportFailed(false);
    try {
      const module = await import("xlsx-js-style");
      const XLSX = module.default || module;
      const workbook = XLSX.utils.book_new();
      const generatedAt = new Date();
      const periodTitle = usesDailyGranularity
        ? monthLabel(toMonth, { month: "long", year: "numeric" })
        : `${monthLabel(fromMonth, { month: "long", year: "numeric" })} - ${monthLabel(toMonth, { month: "long", year: "numeric" })}`;
      const periodHeaders = periods.map((period) => usesDailyGranularity
        ? `${monthLabel(toMonth, { month: "short", year: "numeric" })} ${periodLabel(period, "daily")}`
        : monthLabel(period, { month: "short", year: "numeric" }));
      const filterDescription = [
        `Metric: ${metricLabel}`,
        `Period: ${periodTitle}`,
        `View: ${usesDailyGranularity ? "Daily" : "Monthly"}`,
        `Team: ${selectedTeam === "all" ? "All teams" : baseData?.teams.find((team) => team.id === selectedTeam)?.teamName || "Selected team"}`,
        `Search: ${query.trim() || "All agents"}`,
      ].join("  |  ");
      const columnHeaders = ["Employee", "Type", "3CX code", "Awfar code", ...periodHeaders, "Grand total"];
      const toExcelNumber = (value) => metric === "talkingTime"
        ? { t: "n", v: Number(value || 0) / 86400, z: "[h]:mm:ss" }
        : { t: "n", v: Number(value || 0), z: "#,##0.##" };
      const getTeamTotal = (teamRows) => teamRows.reduce((total, row) =>
        total + row.values.reduce((sum, value) => sum + value, 0), 0);
      const teamSummaries = filteredTeams.map((team) => {
        const teamRows = rows.filter((row) => row.team.id === team.id);
        return { name: team.teamName, agents: teamRows.length, total: getTeamTotal(teamRows) };
      });

      function addDetailSheet(sheetName, reportRows) {
        const dataRows = reportRows.map((row) => [
          row.employee.fullName,
          row.employee.employeeType || "Agent",
          row.employee.code3cx || "",
          row.employee.awfarCode || "",
          ...row.values.map(toExcelNumber),
          toExcelNumber(row.values.reduce((sum, value) => sum + value, 0)),
        ]);
        const sheet = XLSX.utils.aoa_to_sheet([columnHeaders, ...dataRows]);
        const lastRow = dataRows.length;
        const lastColumn = columnHeaders.length - 1;
        const headerStyle = {
          fill: { fgColor: { rgb: "1D5037" } },
          font: { name: "Aptos", sz: 10, bold: true, color: { rgb: "FFFFFF" } },
          alignment: { horizontal: "center", vertical: "center", wrapText: true },
          border: { bottom: { style: "medium", color: { rgb: "77B58B" } } },
        };
        const firstMetricColumn = 4;

        sheet["!freeze"] = { xSplit: firstMetricColumn, ySplit: 1 };
        sheet["!autofilter"] = { ref: `A1:${XLSX.utils.encode_cell({ r: lastRow, c: lastColumn })}` };
        sheet["!cols"] = [
          { wch: 29 },
          { wch: 14 },
          { wch: 16 },
          { wch: 16 },
          ...periodHeaders.map(() => ({ wch: usesDailyGranularity ? 15 : 17 })),
          { wch: 18 },
        ];
        sheet["!rows"] = [{ hpt: 32 }, ...dataRows.map(() => ({ hpt: 22 }))];

        for (let column = 0; column <= lastColumn; column += 1) {
          const headerAddress = XLSX.utils.encode_cell({ r: 0, c: column });
          sheet[headerAddress].s = headerStyle;
        }
        for (let rowIndex = 1; rowIndex <= lastRow; rowIndex += 1) {
          for (let column = 0; column <= lastColumn; column += 1) {
            const address = XLSX.utils.encode_cell({ r: rowIndex, c: column });
            const cell = sheet[address];
            if (!cell) continue;
            const isTotal = column === lastColumn;
            cell.s = {
              fill: { fgColor: { rgb: isTotal ? "E8F3EB" : rowIndex % 2 ? "FFFFFF" : "F4F8F4" } },
              font: { name: "Aptos", sz: 10, color: { rgb: isTotal ? "1B6341" : "34443A" }, bold: isTotal },
              alignment: { vertical: "center", horizontal: column >= firstMetricColumn ? "right" : "left" },
              border: { bottom: { style: "thin", color: { rgb: "E0E9E1" } } },
            };
          }
        }
        XLSX.utils.book_append_sheet(workbook, sheet, sheetName);
      }

      const summaryRows = [
        ["NORTHSTAR  |  REPORTS"],
        ["Performance overview", metricLabel],
        ["Reporting period", periodTitle],
        ["Time grouping", usesDailyGranularity ? "Daily" : "Monthly"],
        ["Generated at", generatedAt.toLocaleString()],
        ["Applied filters", filterDescription],
        [],
        ["TEAM SUMMARY", "AGENTS", `TOTAL ${metricLabel.toLocaleUpperCase()}`],
        ...teamSummaries.map((team) => [team.name, team.agents, toExcelNumber(team.total)]),
        ["ALL TEAMS", rows.length, toExcelNumber(totalValue)],
      ];
      const summarySheet = XLSX.utils.aoa_to_sheet(summaryRows);
      summarySheet["!cols"] = [{ wch: 30 }, { wch: 16 }, { wch: 28 }];
      summarySheet["!rows"] = [{ hpt: 36 }, { hpt: 25 }, { hpt: 23 }, { hpt: 23 }, { hpt: 23 }, { hpt: 38 }, { hpt: 10 }, { hpt: 28 }, ...teamSummaries.map(() => ({ hpt: 23 })), { hpt: 27 }];
      summarySheet["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 2 } }];
      summarySheet["!freeze"] = { xSplit: 0, ySplit: 8 };
      summarySheet.A1.s = {
        fill: { fgColor: { rgb: "173B2A" } },
        font: { name: "Aptos Display", sz: 19, bold: true, color: { rgb: "FFFFFF" } },
        alignment: { vertical: "center", indent: 1 },
      };
      for (let rowIndex = 1; rowIndex <= 5; rowIndex += 1) {
        const label = summarySheet[`A${rowIndex + 1}`];
        const value = summarySheet[`B${rowIndex + 1}`];
        if (label) label.s = {
          fill: { fgColor: { rgb: "EDF4EE" } },
          font: { name: "Aptos", sz: 10, bold: true, color: { rgb: "315B40" } },
          alignment: { vertical: "center", wrapText: true },
        };
        if (value) value.s = {
          fill: { fgColor: { rgb: "F8FAF7" } },
          font: { name: "Aptos", sz: 10, color: { rgb: "34443A" } },
          alignment: { vertical: "center", wrapText: true },
        };
      }
      for (let column = 0; column < 3; column += 1) {
        const address = XLSX.utils.encode_cell({ r: 7, c: column });
        summarySheet[address].s = {
          fill: { fgColor: { rgb: "1D5037" } },
          font: { name: "Aptos", sz: 10, bold: true, color: { rgb: "FFFFFF" } },
          alignment: { vertical: "center", wrapText: true },
        };
      }
      for (let rowIndex = 8; rowIndex < summaryRows.length; rowIndex += 1) {
        for (let column = 0; column < 3; column += 1) {
          const address = XLSX.utils.encode_cell({ r: rowIndex, c: column });
          const cell = summarySheet[address];
          if (!cell) continue;
          const isGrandTotal = rowIndex === summaryRows.length - 1;
          cell.s = {
            fill: { fgColor: { rgb: isGrandTotal ? "E2F0E5" : rowIndex % 2 ? "FFFFFF" : "F4F8F4" } },
            font: { name: "Aptos", sz: 10, bold: isGrandTotal || column === 0, color: { rgb: isGrandTotal ? "1B6341" : "34443A" } },
            alignment: { vertical: "center", horizontal: column === 1 || column === 2 ? "right" : "left" },
            border: { bottom: { style: "thin", color: { rgb: "E0E9E1" } } },
          };
        }
      }
      XLSX.utils.book_append_sheet(workbook, summarySheet, "Executive Summary");
      addDetailSheet("All Employees", rows);

      const usedSheetNames = new Set(["Executive Summary", "All Employees"]);
      for (const team of filteredTeams) {
        const baseName = String(team.teamName || "Team")
          .replace(/[\\/?*[\]:]/g, " ")
          .trim()
          .slice(0, 31) || "Team";
        let sheetName = baseName;
        let suffix = 2;
        while (usedSheetNames.has(sheetName)) {
          const suffixText = ` (${suffix})`;
          sheetName = `${baseName.slice(0, 31 - suffixText.length)}${suffixText}`;
          suffix += 1;
        }
        usedSheetNames.add(sheetName);
        addDetailSheet(sheetName, rows.filter((row) => row.team.id === team.id));
      }

      workbook.Props = {
        Title: `${metricLabel} report`,
        Subject: `${metricLabel} · ${periodTitle}`,
        Author: "Northstar Quality Operations",
        CreatedDate: generatedAt,
      };
      const safeMetric = metricLabel.replace(/[^a-z0-9]+/gi, "_").replace(/^_+|_+$/g, "");
      const filenamePeriod = usesDailyGranularity ? toMonth : `${fromMonth}_to_${toMonth}`;
      XLSX.writeFile(workbook, `Reports_${safeMetric}_${filenamePeriod}.xlsx`, { compression: true });
      setExportMessage(`Exported ${rows.length} employees across ${teamSummaries.length} teams, with an executive summary and team worksheets.`);
    } catch (exportError) {
      console.error("Reports Excel export failed:", exportError);
      setExportFailed(true);
      setExportMessage(`Excel export failed: ${exportError instanceof Error ? exportError.message : String(exportError)}`);
    } finally {
      setExporting(false);
    }
  }

  return <div className="reports-page">
    <section className="reports-header">
      <div className="reports-intro">
        <span className="reports-icon"><ChartNoAxesCombined size={20} /></span>
        <div><span className="reports-kicker">TEAM PERFORMANCE</span><h2>Reports</h2><p>Compare monthly employee performance and explore individual trends.</p></div>
      </div>
      <div className="reports-filters">
        {!usesDailyGranularity && <label><CalendarRange size={15} /><span>From</span><input type="month" value={fromMonth} max={toMonth} onChange={(event) => setFromMonth(event.target.value)} /></label>}
        <label><CalendarRange size={15} /><span>{usesDailyGranularity ? "Month" : "To"}</span><input type="month" value={toMonth} min={usesDailyGranularity ? undefined : fromMonth} onChange={(event) => setToMonth(event.target.value)} /></label>
        <label className="reports-team-filter"><Users size={15} /><span>Team</span><select value={selectedTeam} onChange={(event) => setSelectedTeam(event.target.value)}><option value="all">All teams</option>{(baseData?.teams || []).map((team) => <option value={team.id} key={team.id}>{team.teamName}</option>)}</select></label>
        <label className="reports-search"><Search size={15} /><span className="visually-hidden">Search agents</span><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name or code" /></label>
        <button type="button" className="reports-export-button" onClick={() => void exportExcel()} disabled={baseLoading || loading || exporting || rows.length === 0} title="Export the current report to an Excel workbook"><FileSpreadsheet size={16} />{exporting ? "Preparing Excel..." : "Export Excel"}</button>
      </div>
    </section>

    <nav className="reports-metric-tabs" aria-label="Report metric">
      {metricOptions.map(({ id, label, icon: Icon }) => <button type="button" key={id} className={metric === id ? "active" : ""} aria-pressed={metric === id} onClick={() => setMetric(id)}><Icon size={16} />{label}</button>)}
      {metric === "custom" && <label className="reports-kpi-select"><span>Custom KPI</span><select value={selectedKpi?.key || ""} onChange={(event) => setSelectedKpiKey(event.target.value)} disabled={!customKpis.length}><option value="">{customKpis.length ? "Select KPI" : "No custom KPIs configured"}</option>{customKpis.map((kpi) => <option value={kpi.key} key={kpi.key}>{kpi.name} · {kpi.level}</option>)}</select></label>}
      {metric !== "sales" && metric !== "custom" && <div className="reports-granularity" role="group" aria-label="Report time grouping">
        <button type="button" className={granularity === "daily" ? "active" : ""} aria-pressed={granularity === "daily"} onClick={() => setGranularity("daily")}>Daily</button>
        <button type="button" className={granularity === "monthly" ? "active" : ""} aria-pressed={granularity === "monthly"} onClick={() => setGranularity("monthly")}>Monthly</button>
      </div>}
    </nav>

    {(baseError || error) && <div className="reports-error" role="alert">{baseError || error}</div>}
    {exportMessage && <div className={`reports-export-message ${exportFailed ? "error" : "success"}`} role={exportFailed ? "alert" : "status"}>{exportMessage}</div>}
    <section className="reports-summary">
      <article><span className="reports-summary-icon"><Users size={17} /></span><div><small>Agents in report</small><strong>{rows.length}</strong></div></article>
      <article><span className="reports-summary-icon total"><Activity size={17} /></span><div><small>Total {metricLabel}</small><strong>{formatValue(totalValue, metric)}</strong></div></article>
      <article><span className="reports-summary-icon period"><CalendarRange size={17} /></span><div><small>Reporting period</small><strong>{usesDailyGranularity ? `${periods.length} days · ${monthLabel(toMonth)}` : `${months.length} months`}</strong></div></article>
    </section>

    {baseLoading || (!baseError && loading) ? <div className="reports-loading" role="status"><span className="reports-spinner" />Loading report data...</div> : !baseError && !error && !filteredTeams.length ? <div className="reports-empty"><Users size={22} /><strong>No matching agents</strong><span>Try another team or search term.</span></div> : !baseError && !error && <div className="reports-team-list">
      {filteredTeams.map((team) => {
        const teamRows = rows.filter((row) => row.team.id === team.id);
        const teamTotal = teamRows.reduce((total, row) => total + row.values.reduce((sum, value) => sum + value, 0), 0);
        const selectedTeamRow = selectedRow?.team.id === team.id ? selectedRow : null;
        return <section className="reports-team-card" key={team.id}>
          <header className="reports-team-heading"><div><span className="reports-team-mark"><Users size={15} /></span><div><span className="reports-team-kicker">TEAM REPORT</span><h3>{team.teamName}</h3></div></div><span>{teamRows.length} agents · Total {formatValue(teamTotal, metric)}</span></header>
          <div className="reports-table-scroll"><table className="reports-table">
            <thead><tr><th>Agent</th><th>3CX code</th><th>Awfar code</th>{periods.map((period) => <th key={period}>{usesDailyGranularity ? periodLabel(period, "daily") : monthLabel(period)}</th>)}<th className="reports-total-col">Total</th></tr></thead>
            <tbody>{teamRows.map((row) => {
              const rowTotal = row.values.reduce((sum, value) => sum + value, 0);
              return <tr key={row.employee.id}>
                <td><button className={`reports-agent-button ${selectedEmployeeId === row.employee.id ? "selected" : ""}`} type="button" onClick={() => setSelectedEmployeeId((current) => current === row.employee.id ? "" : row.employee.id)} aria-pressed={selectedEmployeeId === row.employee.id}>{row.employee.fullName}<small>{row.employee.employeeType || "Agent"} · {selectedEmployeeId === row.employee.id ? "Hide analysis" : "Click to view analysis"}</small></button></td>
                <td>{row.employee.code3cx || "—"}</td><td>{row.employee.awfarCode || "—"}</td>
                {row.values.map((value, index) => <td className="reports-value-cell" key={periods[index]}>{formatValue(value, metric)}</td>)}
                <td className="reports-value-cell reports-total-col">{formatValue(rowTotal, metric)}</td>
              </tr>;
            })}</tbody>
          </table></div>
          {selectedTeamRow && <TrendChart employee={selectedTeamRow.employee} periods={periods} values={selectedTeamRow.values} metric={metric} metricLabel={metricLabel} granularity={usesDailyGranularity ? "daily" : "monthly"} />}
        </section>;
      })}
    </div>}

    {!baseLoading && metric === "custom" && !customKpis.length && !baseError && <div className="reports-empty reports-empty-compact"><Target size={20} /><strong>No custom KPIs have been configured on teams.</strong><span>Add a custom KPI in team settings to report on its monthly results.</span></div>}
  </div>;
}
