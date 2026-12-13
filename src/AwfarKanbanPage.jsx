import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, FileSpreadsheet, Layers, RefreshCw, Search, Users, CircleDot } from "lucide-react";
import "./awfar-kanban-page.css";

function CampaignMultiSelect({ campaigns, selectedCampaigns, onChange, label }) {
  const allSelected = selectedCampaigns.length === 0;
  const selectionLabel = allSelected
    ? "All campaigns"
    : selectedCampaigns.length === 1
      ? selectedCampaigns[0]
      : `${selectedCampaigns.length} campaigns selected`;

  function toggleCampaign(campaign) {
    onChange(selectedCampaigns.includes(campaign)
      ? selectedCampaigns.filter((name) => name !== campaign)
      : [...selectedCampaigns, campaign]);
  }

  return <details className="awfar-campaign-multiselect">
    <summary aria-label={`${label}: ${selectionLabel}`}><span>{label}</span><strong>{selectionLabel}</strong></summary>
    <div className="awfar-campaign-multiselect-options">
      <label className="awfar-campaign-multiselect-option">
        <input type="checkbox" checked={allSelected} onChange={() => onChange([])} />
        <span>All campaigns</span>
      </label>
      {campaigns.map((campaign) => <label className="awfar-campaign-multiselect-option" key={campaign}>
        <input type="checkbox" checked={selectedCampaigns.includes(campaign)} onChange={() => toggleCampaign(campaign)} />
        <span>{campaign}</span>
      </label>)}
    </div>
  </details>;
}

function EmployeeMultiSelect({ employees, selectedEmployees, onChange }) {
  const allSelected = selectedEmployees.length === 0;
  const selectionLabel = allSelected
    ? "All employees"
    : selectedEmployees.length === 1
      ? employees.find((employee) => employee.employeeId === selectedEmployees[0])?.fullName || "1 employee selected"
      : `${selectedEmployees.length} employees selected`;

  function toggleEmployee(employeeId) {
    onChange(selectedEmployees.includes(employeeId)
      ? selectedEmployees.filter((id) => id !== employeeId)
      : [...selectedEmployees, employeeId]);
  }

  return <details className="awfar-campaign-multiselect awfar-employee-multiselect">
    <summary aria-label={`Employee filter: ${selectionLabel}`}><span>Employees</span><strong>{selectionLabel}</strong></summary>
    <div className="awfar-campaign-multiselect-options">
      <label className="awfar-campaign-multiselect-option">
        <input type="checkbox" checked={allSelected} onChange={() => onChange([])} />
        <span>All employees</span>
      </label>
      {employees.map((employee) => <label className="awfar-campaign-multiselect-option" key={employee.employeeId}>
        <input type="checkbox" checked={selectedEmployees.includes(employee.employeeId)} onChange={() => toggleEmployee(employee.employeeId)} />
        <span>{employee.fullName}</span>
      </label>)}
    </div>
  </details>;
}

export default function AwfarKanbanPage({ user }) {
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");
  const [exportMessage, setExportMessage] = useState("");
  const [query, setQuery] = useState("");
  const [employeeFilter, setEmployeeFilter] = useState([]);
  const [campaignFilter, setCampaignFilter] = useState([]);
  const [breakdownCampaignFilter, setBreakdownCampaignFilter] = useState([]);
  const [statusFilter, setStatusFilter] = useState("all");
  const [lastAutoRefresh, setLastAutoRefresh] = useState(null);
  const reportLoaded = useRef(false);
  const requestInProgress = useRef(false);

  const loadReport = useCallback(async (forceRefresh = false, autoRefresh = false) => {
    if (requestInProgress.current) return;
    requestInProgress.current = true;
    if (reportLoaded.current) setRefreshing(true);
    else setLoading(true);
    setError("");

    try {
      if (!window.qaDesk?.awfarKanban?.summary) {
        throw new Error("Awfar Campaign is unavailable. Restart the desktop app.");
      }
      const result = await window.qaDesk.awfarKanban.summary({ forceRefresh });
      if (!result.ok) throw new Error(result.message || "Awfar Campaign report could not be loaded.");
      setReport(result);
      reportLoaded.current = true;
      if (autoRefresh) setLastAutoRefresh(new Date());
    } catch (loadError) {
      setError(loadError.message || "Awfar Campaign report could not be loaded.");
    } finally {
      setLoading(false);
      setRefreshing(false);
      requestInProgress.current = false;
    }
  }, []);

  useEffect(() => { void loadReport(); }, [loadReport]);

  useEffect(() => {
    const interval = setInterval(() => {
      if (reportLoaded.current && !requestInProgress.current) {
        void loadReport(false, true);
      }
    }, 60000);

    return () => clearInterval(interval);
  }, [loadReport]);

  const campaigns = useMemo(
    () => [...new Set((report?.campaigns || []).map((campaign) => campaign.name))].sort((a, b) => a.localeCompare(b)),
    [report],
  );

  const availableEmployees = useMemo(
    () => [...(report?.employees || [])]
      .sort((a, b) => a.fullName.localeCompare(b.fullName)),
    [report],
  );

  const filteredEmployees = useMemo(() => {
    const normalizedQuery = (query || "").trim().toLocaleLowerCase();
    return (report?.employees || []).filter((employee) => {
      if (employeeFilter.length > 0 && !employeeFilter.includes(employee.employeeId)) return false;
      if (!normalizedQuery) return true;
      return [employee.fullName, employee.awfarUser]
        .some((value) => String(value || "").toLocaleLowerCase().includes(normalizedQuery));
    });
  }, [query, report, employeeFilter]);

  const employeesWithCases = useMemo(() => filteredEmployees
    .map((employee) => ({
      ...employee,
      campaigns: (employee.campaigns || [])
        .filter((campaign) => campaignFilter.length === 0 || campaignFilter.includes(campaign.name))
        .sort((a, b) => a.name.localeCompare(b.name)),
    }))
    .filter((employee) => employee.campaigns.length > 0)
    .sort((a, b) => a.fullName.localeCompare(b.fullName)), [filteredEmployees, report, campaignFilter]);

  const positiveCampaigns = useMemo(() => {
    let count = 0;
    for (const employee of employeesWithCases) {
      for (const campaign of employee.campaigns || []) {
        if (Object.values(campaign.counts || {}).some((value) => Number(value) > 0)) count += 1;
      }
    }
    return count;
  }, [employeesWithCases]);

  // Calculate total counts for all campaigns across all employees
  const totalCampaignStats = useMemo(() => {
    if (!report?.campaignTotals) return null;

    const failedKeys = new Set((report.failedJobs || []).map((job) => `${job.campaignName}\u0000${job.statusKey}`));
    const statusTotals = {};
    let grandTotal = 0;

    for (const [campaignName, campaignData] of Object.entries(report.campaignTotals)) {
      grandTotal += Number(campaignData.totalContacts) || 0;
      for (const [statusKey, count] of Object.entries(campaignData.statusTotals || {})) {
        if (failedKeys.has(`${campaignName}\u0000${statusKey}`)) continue;
        statusTotals[statusKey] = (statusTotals[statusKey] || 0) + (Number(count) || 0);
      }
    }

    return {
      statusTotals,
      grandTotal,
      campaigns: report.campaigns?.length || 0,
      statuses: report.statuses || []
    };
  }, [report]);

  // Calculate per-campaign statistics from backend campaignTotals
  const campaignStats = useMemo(() => {
    if (!report?.campaignTotals) return null;

    const failedKeys = new Set((report.failedJobs || []).map((job) => `${job.campaignName}\u0000${job.statusKey}`));

    const campaignEmployeeCounts = {};
    const campaignStatusTotals = {};

    for (const employee of report.employees || []) {
      for (const campaign of employee.campaigns || []) {
        if (!campaignEmployeeCounts[campaign.name]) {
          campaignEmployeeCounts[campaign.name] = new Set();
        }
        campaignEmployeeCounts[campaign.name].add(employee.employeeId);
      }
    }

    for (const [campaignName, campaignData] of Object.entries(report.campaignTotals)) {
      campaignStatusTotals[campaignName] = {};
      for (const [statusKey, count] of Object.entries(campaignData.statusTotals || {})) {
        if (failedKeys.has(`${campaignName}\u0000${statusKey}`)) continue;
        campaignStatusTotals[campaignName][statusKey] = Number(count) || 0;
      }
    }

    return Object.entries(campaignStatusTotals).map(([campaignName, statusTotals]) => {
      return {
        name: campaignName,
        statusTotals,
        total: Number(report.campaignTotals[campaignName]?.totalContacts) || 0,
        employees: campaignEmployeeCounts[campaignName]?.size || 0
      };
    }).sort((a, b) => b.total - a.total);
  }, [report]);

  const filteredCampaignStats = useMemo(() => {
    return (campaignStats || []).filter((campaign) => {
      if (breakdownCampaignFilter.length > 0 && !breakdownCampaignFilter.includes(campaign.name)) return false;
      if (statusFilter !== "all" && Number(campaign.statusTotals[statusFilter]) <= 0) return false;
      return true;
    });
  }, [campaignStats, breakdownCampaignFilter, statusFilter]);

  async function exportExcel() {
    if (!report || !employeesWithCases?.length || exporting) return;
    setExporting(true);
    setExportMessage("");
    setError("");
    try {
      const module = await import("xlsx-js-style");
      const XLSX = module.default || module;
      const generatedAt = new Date();
      const statuses = report.statuses || [];
      const unavailable = new Set((report.failedJobs || []).map((job) => `${job.campaignName}\u0000${job.statusKey}`));
      const detailHeaders = ["Employee", "Awfar User", "Campaign", ...statuses.map((status) => status.label), "Total Contacts"];
      const detailData = (employeesWithCases || []).flatMap((employee) => (employee.campaigns || []).map((campaign) => {
        const rowCounts = statuses.map((status) => unavailable.has(`${campaign.name}\u0000${status.key}`)
          ? null
          : Number(campaign.counts?.[status.key]) || 0);
        return [
          employee.fullName,
          employee.awfarUser,
          campaign.name,
          ...rowCounts,
          Number(campaign.totalContacts) || 0,
        ];
      }));
      const detailsRows = [
        ["NORTHSTAR | AWFAR CAMPAIGN DETAILS"],
        [`Generated: ${generatedAt.toLocaleString()}`],
        [`Applied filters: Campaign: ${campaignFilter.length ? campaignFilter.join(", ") : "All campaigns"} | Employees: ${employeeFilter.length ? employeeFilter.map((id) => availableEmployees.find((employee) => employee.employeeId === id)?.fullName || id).join(", ") : "All employees"} | Search: ${(query || "").trim() || "All employees"}`],
        [`Employees: ${employeesWithCases.length} | Campaign rows: ${detailData.length} | Unavailable statuses: ${(report.failedJobs || []).length} | Unavailable values are left blank.`],
        [],
        detailHeaders,
        ...detailData,
      ];
      const detailsSheet = XLSX.utils.aoa_to_sheet(detailsRows);
      const lastCol = detailHeaders.length - 1;
      const headerRow = 5;
      detailsSheet["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: lastCol } }];
      detailsSheet["!cols"] = [{ wch: 25 }, { wch: 22 }, { wch: 27 }, ...statuses.map(() => ({ wch: 15 })), { wch: 16 }];
      detailsSheet["!rows"] = [{ hpt: 32 }, { hpt: 21 }, { hpt: 24 }, { hpt: 22 }, { hpt: 8 }, { hpt: 28 }, ...detailData.map(() => ({ hpt: 21 }))];
      detailsSheet["!autofilter"] = { ref: `A6:${XLSX.utils.encode_cell({ r: detailsRows.length - 1, c: lastCol })}` };
      detailsSheet["!views"] = [{ state: "frozen", ySplit: headerRow + 1, topLeftCell: `A${headerRow + 2}`, activePane: "bottomLeft" }];
      detailsSheet["!pageSetup"] = { orientation: "landscape", fitToWidth: 1, fitToHeight: 0 };
      detailsSheet.A1.s = {
        fill: { fgColor: { rgb: "173B28" } },
        font: { name: "Aptos Display", sz: 17, bold: true, color: { rgb: "FFFFFF" } },
        alignment: { vertical: "center", indent: 1 },
      };
      for (let row = 1; row <= 3; row += 1) {
        const cell = detailsSheet[`A${row + 1}`];
        if (cell) cell.s = { font: { color: { rgb: "52645A" }, italic: row === 1 }, alignment: { vertical: "center", wrapText: true } };
      }
      for (let col = 0; col <= lastCol; col += 1) {
        const address = XLSX.utils.encode_cell({ r: headerRow, c: col });
        detailsSheet[address].s = {
          fill: { fgColor: { rgb: "286343" } },
          font: { name: "Aptos", sz: 10, bold: true, color: { rgb: "FFFFFF" } },
          alignment: { horizontal: "center", vertical: "center", wrapText: true },
          border: { bottom: { style: "medium", color: { rgb: "1D5738" } } },
        };
      }
      for (let row = headerRow + 1; row < detailsRows.length; row += 1) {
        for (let col = 0; col <= lastCol; col += 1) {
          const address = XLSX.utils.encode_cell({ r: row, c: col });
          const cell = detailsSheet[address];
          if (!cell) continue;
          cell.s = {
            fill: { fgColor: { rgb: row % 2 ? "F2F7F2" : "FFFFFF" } },
            font: { color: { rgb: "26382D" }, bold: col === lastCol },
            alignment: { vertical: "center", horizontal: col >= 3 ? "center" : "left" },
            border: { bottom: { style: "thin", color: { rgb: "D9E3DA" } } },
          };
          if (col >= 3 && cell.v !== null && cell.v !== undefined) cell.z = "#,##0";
        }
      }

      const employeeRows = (employeesWithCases || []).map((employee) => {
        const employeeStatusTotals = statuses.map((status) => (employee.campaigns || []).reduce((sum, campaign) => (
          unavailable.has(`${campaign.name}\u0000${status.key}`)
            ? sum
            : sum + (Number(campaign.counts?.[status.key]) || 0)
        ), 0));
        return [
          employee.fullName,
          employee.awfarUser,
          ...employeeStatusTotals,
          (employee.campaigns || []).reduce((sum, campaign) => sum + (Number(campaign.totalContacts) || 0), 0),
        ];
      });
      const summaryHeaders = ["Employee", "Awfar User", ...statuses.map((status) => status.label), "Total Contacts"];
      const summaryRows = [
        ["NORTHSTAR | AWFAR CAMPAIGN SUMMARY"],
        [`Generated: ${generatedAt.toLocaleString()}`],
        [`Campaign filter: ${campaignFilter.length ? campaignFilter.join(", ") : "All campaigns"} | Employees: ${employeeFilter.length ? employeeFilter.map((id) => availableEmployees.find((employee) => employee.employeeId === id)?.fullName || id).join(", ") : "All employees"} | Search: ${(query || "").trim() || "All employees"}`],
        ["Employees", employeesWithCases.length, "Campaigns", report.campaigns?.length || 0, "Employee-campaign rows with cases", positiveCampaigns],
        ["Unavailable campaign statuses", (report.failedJobs || []).length, "Report refreshed", report.fetchedAt ? new Date(report.fetchedAt).toLocaleString() : "Unknown"],
        ["Note", "Unavailable status values are excluded from totals."],
        [],
        summaryHeaders,
        ...employeeRows,
      ];
      const summarySheet = XLSX.utils.aoa_to_sheet(summaryRows);
      const summaryLastCol = summaryHeaders.length - 1;
      summarySheet["!merges"] = [
        { s: { r: 0, c: 0 }, e: { r: 0, c: summaryLastCol } },
        { s: { r: 5, c: 1 }, e: { r: 5, c: summaryLastCol } },
      ];
      summarySheet["!cols"] = [{ wch: 25 }, { wch: 22 }, ...statuses.map(() => ({ wch: 15 })), { wch: 16 }];
      summarySheet["!rows"] = [{ hpt: 32 }, { hpt: 21 }, { hpt: 22 }, { hpt: 22 }, { hpt: 22 }, { hpt: 22 }, { hpt: 8 }, { hpt: 28 }, ...employeeRows.map(() => ({ hpt: 22 }))];
      summarySheet["!autofilter"] = { ref: `A8:${XLSX.utils.encode_cell({ r: summaryRows.length - 1, c: summaryLastCol })}` };
      summarySheet["!views"] = [{ state: "frozen", ySplit: 8, topLeftCell: "A9", activePane: "bottomLeft" }];
      summarySheet["!pageSetup"] = { orientation: "landscape", fitToWidth: 1, fitToHeight: 0 };
      summarySheet.A1.s = {
        fill: { fgColor: { rgb: "173B28" } },
        font: { name: "Aptos Display", sz: 17, bold: true, color: { rgb: "FFFFFF" } },
        alignment: { vertical: "center", indent: 1 },
      };
      for (let col = 0; col <= summaryLastCol; col += 1) {
        const address = XLSX.utils.encode_cell({ r: 7, c: col });
        summarySheet[address].s = {
          fill: { fgColor: { rgb: "286343" } },
          font: { name: "Aptos", sz: 10, bold: true, color: { rgb: "FFFFFF" } },
          alignment: { horizontal: "center", vertical: "center", wrapText: true },
        };
      }
      for (let row = 8; row < summaryRows.length; row += 1) {
        for (let col = 0; col <= summaryLastCol; col += 1) {
          const address = XLSX.utils.encode_cell({ r: row, c: col });
          const cell = summarySheet[address];
          if (!cell) continue;
          cell.s = {
            fill: { fgColor: { rgb: row % 2 ? "F2F7F2" : "FFFFFF" } },
            font: { color: { rgb: "26382D" }, bold: col === summaryLastCol },
            alignment: { vertical: "center", horizontal: col >= 2 ? "center" : "left" },
            border: { bottom: { style: "thin", color: { rgb: "D9E3DA" } } },
          };
          if (col >= 2 && cell.v !== null && cell.v !== undefined) cell.z = "#,##0";
        }
      }

      const qualityHeaders = ["Campaign", "Status", "API response"];
      const qualityRows = [
        ["NORTHSTAR | AWFAR DATA QUALITY"],
        [`Generated: ${generatedAt.toLocaleString()}`],
        ["Unavailable status values are shown as blanks in Campaign Details and excluded from totals."],
        [],
        qualityHeaders,
        ...(report.failedJobs || []).map((job) => [job.campaignName, job.statusLabel, job.message]),
      ];
      if (!(report.failedJobs || []).length) qualityRows.push(["All campaigns", "All statuses", "All campaign statuses loaded successfully."]);
      const qualitySheet = XLSX.utils.aoa_to_sheet(qualityRows);
      const qualityLastRow = qualityRows.length - 1;
      qualitySheet["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: qualityHeaders.length - 1 } }];
      qualitySheet["!cols"] = [{ wch: 30 }, { wch: 20 }, { wch: 82 }];
      qualitySheet["!rows"] = [{ hpt: 32 }, { hpt: 21 }, { hpt: 24 }, { hpt: 8 }, { hpt: 26 }, ...qualityRows.slice(5).map(() => ({ hpt: 24 }))];
      qualitySheet["!autofilter"] = { ref: `A5:C${qualityLastRow}` };
      qualitySheet["!views"] = [{ state: "frozen", ySplit: 5, topLeftCell: "A6", activePane: "bottomLeft" }];
      qualitySheet["!pageSetup"] = { orientation: "landscape", fitToWidth: 1, fitToHeight: 0 };
      qualitySheet.A1.s = {
        fill: { fgColor: { rgb: "173B28" } },
        font: { name: "Aptos Display", sz: 17, bold: true, color: { rgb: "FFFFFF" } },
        alignment: { vertical: "center", indent: 1 },
      };
      qualitySheet.A2.s = { font: { color: { rgb: "52645A" }, italic: true } };
      qualitySheet.A3.s = { font: { color: { rgb: "785C1D" } }, alignment: { vertical: "center", wrapText: true } };
      for (let col = 0; col < qualityHeaders.length; col += 1) {
        qualitySheet[XLSX.utils.encode_cell({ r: 4, c: col })].s = {
          fill: { fgColor: { rgb: "286343" } },
          font: { bold: true, color: { rgb: "FFFFFF" } },
          alignment: { horizontal: "center", vertical: "center" },
        };
      }
      for (let row = 5; row <= qualityLastRow; row += 1) {
        for (let col = 0; col < qualityHeaders.length; col += 1) {
          const cell = qualitySheet[XLSX.utils.encode_cell({ r: row, c: col })];
          if (!cell) continue;
          cell.s = {
            fill: { fgColor: { rgb: row % 2 ? "FFF7E8" : "FFFFFF" } },
            font: { color: { rgb: "493B20" } },
            alignment: { vertical: "center", wrapText: col === 2 },
            border: { bottom: { style: "thin", color: { rgb: "E8DEC9" } } },
          };
        }
      }

      // Campaign Breakdown Sheet
      const campaignHeaders = ["#", "Campaign", "Employees", ...statuses.map((status) => status.label), "Total Contacts"];
      const campaignRows = (filteredCampaignStats || []).map((campaign, index) => [
        index + 1,
        campaign.name,
        campaign.employees,
        ...statuses.map((status) => (campaign.statusTotals[status.key] || 0).toLocaleString()),
        campaign.total.toLocaleString(),
      ]);
      const campaignSheetRows = [
        ["NORTHSTAR | AWFAR CAMPAIGN BREAKDOWN"],
        [`Generated: ${generatedAt.toLocaleString()}`],
        [`Employee table campaigns: ${campaignFilter.length ? campaignFilter.join(", ") : "All campaigns"} | Employees: ${employeeFilter.length ? employeeFilter.map((id) => availableEmployees.find((employee) => employee.employeeId === id)?.fullName || id).join(", ") : "All employees"} | Breakdown campaigns: ${breakdownCampaignFilter.length ? breakdownCampaignFilter.join(", ") : "All campaigns"} | Search: ${(query || "").trim() || "All employees"}`],
        ["Campaigns", filteredCampaignStats?.length || 0, "Total contacts", (filteredCampaignStats || []).reduce((sum, c) => sum + c.total, 0).toLocaleString()],
        [],
        campaignHeaders,
        ...campaignRows,
      ];
      const campaignSheet = XLSX.utils.aoa_to_sheet(campaignSheetRows);
      const campaignLastCol = campaignHeaders.length - 1;
      campaignSheet["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: campaignLastCol } }];
      campaignSheet["!cols"] = [{ wch: 8 }, { wch: 35 }, { wch: 20 }, ...statuses.map(() => ({ wch: 15 })), { wch: 16 }];
      campaignSheet["!rows"] = [{ hpt: 32 }, { hpt: 21 }, { hpt: 22 }, { hpt: 22 }, { hpt: 8 }, { hpt: 28 }, ...campaignRows.map(() => ({ hpt: 22 }))];
      campaignSheet["!autofilter"] = { ref: `A6:${XLSX.utils.encode_cell({ r: campaignSheetRows.length - 1, c: campaignLastCol })}` };
      campaignSheet["!views"] = [{ state: "frozen", ySplit: 6, topLeftCell: "A7", activePane: "bottomLeft" }];
      campaignSheet["!pageSetup"] = { orientation: "landscape", fitToWidth: 1, fitToHeight: 0 };
      campaignSheet.A1.s = {
        fill: { fgColor: { rgb: "173B28" } },
        font: { name: "Aptos Display", sz: 17, bold: true, color: { rgb: "FFFFFF" } },
        alignment: { vertical: "center", indent: 1 },
      };
      for (let col = 0; col <= campaignLastCol; col += 1) {
        const address = XLSX.utils.encode_cell({ r: 5, c: col });
        campaignSheet[address].s = {
          fill: { fgColor: { rgb: "286343" } },
          font: { name: "Aptos", sz: 10, bold: true, color: { rgb: "FFFFFF" } },
          alignment: { horizontal: "center", vertical: "center", wrapText: true },
        };
      }
      for (let row = 6; row < campaignSheetRows.length; row += 1) {
        for (let col = 0; col <= campaignLastCol; col += 1) {
          const address = XLSX.utils.encode_cell({ r: row, c: col });
          const cell = campaignSheet[address];
          if (!cell) continue;
          cell.s = {
            fill: { fgColor: { rgb: row % 2 ? "F2F7F2" : "FFFFFF" } },
            font: { color: { rgb: "26382D" }, bold: col === campaignLastCol },
            alignment: { vertical: "center", horizontal: col >= 3 ? "center" : "left" },
            border: { bottom: { style: "thin", color: { rgb: "D9E3DA" } } },
          };
          if (col >= 3 && cell.v !== null && cell.v !== undefined) cell.z = "#,##0";
        }
      }

      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, summarySheet, "Employee Summary");
      XLSX.utils.book_append_sheet(workbook, detailsSheet, "Campaign Details");
      XLSX.utils.book_append_sheet(workbook, campaignSheet, "Campaign Breakdown");
      XLSX.utils.book_append_sheet(workbook, qualitySheet, "Data Quality");
      workbook.Props = {
        Title: "Awfar Campaign Report",
        Subject: `Awfar campaign statuses · ${generatedAt.toLocaleDateString()}`,
        Author: "Northstar Quality Operations",
      };
      const datePart = generatedAt.toISOString().slice(0, 10);
      XLSX.writeFile(workbook, `Awfar_Campaign_${datePart}.xlsx`, { compression: true });
      setExportMessage(`Exported ${employeesWithCases.length} employees and ${detailData.length} campaign rows using the current filters.`);
    } catch (exportError) {
      console.error("Awfar Campaign Excel export failed:", exportError);
      setError("Excel export failed. Please try again.");
    } finally {
      setExporting(false);
    }
  }

  return (
    <section className="awfar-kanban-page">
      <header className="awfar-kanban-heading">
        <div>
          <span className="awfar-kanban-eyebrow">OPERATIONS · LIVE OVERVIEW</span>
          <h2><Layers size={22} /> Awfar Campaign</h2>
          <p>Campaign activity, agent assignments, and contact status in one clear view.</p>
        </div>
        <div className="awfar-kanban-actions">
          <button type="button" className="awfar-kanban-refresh" onClick={async () => {
            const cacheResult = await window.qaDesk.pageCache.refreshPage();
            if (!cacheResult?.ok) {
              setError(cacheResult?.message || "Campaign cache could not be refreshed.");
              return;
            }
            await loadReport(true);
          }} disabled={loading || refreshing}>
            <RefreshCw size={15} className={refreshing ? "is-spinning" : ""} />
            {refreshing ? "Refreshing..." : "Refresh data"}
          </button>
          <button type="button" className="awfar-kanban-export" onClick={() => void exportExcel()} disabled={!report || loading || exporting || !employeesWithCases?.length}>
            {exporting ? <RefreshCw size={15} className="is-spinning" /> : <FileSpreadsheet size={15} />}
            {exporting ? "Preparing Excel..." : "Export Excel"}
          </button>
        </div>
      </header>

      {error && <div className="awfar-kanban-error" role="alert">{error}</div>}
      {exportMessage && <div className="awfar-kanban-export-message" role="status"><Download size={14} />{exportMessage}</div>}
      {report?.warning && <div className="awfar-kanban-warning" role="status">{report.warning}</div>}
      {report?.failedJobs?.length > 0 && (
        <div className="awfar-kanban-warning" role="status">
          Some campaign statuses could not be loaded after retries ({report.failedJobs.length}). Unavailable values are shown as —. {report.failedJobs.slice(0, 5).map((job) => `${job.campaignName} / ${job.statusLabel}: ${job.message}`).join(" · ")}
          {report.failedJobs.length > 5 && ` · and ${report.failedJobs.length - 5} more`}
        </div>
      )}

      <section className="awfar-kanban-stats" aria-label="Report summary">
        <article><Users size={17} /><span>Employees in campaigns</span><strong className="is-live">{report ? employeesWithCases.length : "—"}</strong></article>
        <article><Layers size={17} /><span>Campaigns</span><strong className="is-live">{report?.campaigns?.length ?? "—"}</strong></article>
        <article><span className="awfar-kanban-stat-dot" /><span>Employee campaigns with cases</span><strong className="is-live">{report ? positiveCampaigns : "—"}</strong></article>
        <small className="awfar-kanban-live-indicator"><CircleDot size={12} className="is-pulsing" />{report?.stale ? "Showing last successful update" : (report?.fetchedAt ? `Live · Updated ${new Date(report.fetchedAt).toLocaleTimeString()}${lastAutoRefresh ? " (auto-refreshed)" : ""}` : "Click refresh to load live data")}</small>
      </section>

      {totalCampaignStats && (
        <section className="awfar-kanban-totals" aria-label="Total campaign statistics">
          <div className="awfar-kanban-totals-header">
            <div>
              <span className="awfar-kanban-eyebrow">TOTAL CAMPAIGN STATISTICS</span>
              <h3>Campaign performance</h3>
              <p>Contact totals reported by Awfar · Refreshes automatically every minute</p>
            </div>
            <div className="awfar-kanban-totals-live">
              <CircleDot size={14} className="is-pulsing" />
              <span>Live</span>
            </div>
          </div>
          <div className="awfar-kanban-totals-grid">
            <div className="awfar-kanban-total-card grand-total">
              <div className="awfar-kanban-total-icon"><Layers size={24} /></div>
              <div className="awfar-kanban-total-content">
                <span className="awfar-kanban-total-label">Grand Total</span>
                <strong className="awfar-kanban-total-value is-live">{totalCampaignStats.grandTotal.toLocaleString()}</strong>
                <small className="awfar-kanban-total-sub">Total contacts</small>
              </div>
            </div>
            {totalCampaignStats.statuses && totalCampaignStats.statuses.map((status) => (
              <div key={status.key} className={`awfar-kanban-total-card status-${status.key}`}>
                <div className="awfar-kanban-total-content">
                  <span className="awfar-kanban-total-label">{status.label}</span>
                  <strong className="awfar-kanban-total-value is-live">{(totalCampaignStats.statusTotals[status.key] || 0).toLocaleString()}</strong>
                  <small className="awfar-kanban-total-sub">{status.key}</small>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {campaignStats && campaignStats.length > 0 && (
        <section className="awfar-kanban-campaigns-grid" aria-label="Campaign-specific statistics">
          <div className="awfar-kanban-campaigns-header">
            <div>
              <span className="awfar-kanban-eyebrow">CAMPAIGN BREAKDOWN</span>
              <h3>{breakdownCampaignFilter.length === 0 ? "Compare campaigns" : breakdownCampaignFilter.length === 1 ? breakdownCampaignFilter[0] : "Selected campaigns"}</h3>
              <p>{breakdownCampaignFilter.length === 0 ? "Compare campaign agents and status totals, or select multiple campaigns." : `Showing status totals for ${breakdownCampaignFilter.length} selected campaign${breakdownCampaignFilter.length === 1 ? "" : "s"}.`}</p>
            </div>
            <div className="awfar-kanban-totals-live">
              <CircleDot size={14} className="is-pulsing" />
              <span>Live</span>
            </div>
          </div>
          <div className="awfar-kanban-campaigns-filters">
            <CampaignMultiSelect campaigns={campaigns} selectedCampaigns={breakdownCampaignFilter} onChange={setBreakdownCampaignFilter} label="Campaigns" />
            <label><span>Status</span><select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="all">All statuses</option>{report.statuses && report.statuses.map((status) => <option key={status.key} value={status.key}>{status.label}</option>)}</select></label>
          </div>
          <div className="awfar-kanban-campaigns-list">
            {filteredCampaignStats?.length > 0 ? filteredCampaignStats.map((campaign) => (
              <div key={campaign.name} className="awfar-kanban-campaign-card">
                <div className="awfar-kanban-campaign-card-header">
                  <div>
                    <h4>{campaign.name}</h4>
                    <p>{campaign.employees} employee{campaign.employees !== 1 ? 's' : ''} assigned</p>
                  </div>
                  <div className="awfar-kanban-campaign-total">
                    <span className="awfar-kanban-campaign-total-label">Total</span>
                    <strong className="awfar-kanban-campaign-total-value is-live">{campaign.total.toLocaleString()}</strong>
                  </div>
                </div>
                <div className="awfar-kanban-campaign-stats">
                  {report.statuses && report.statuses.map((status) => (
                    <div key={status.key} className={`awfar-kanban-campaign-stat status-${status.key}`}>
                      <span className="awfar-kanban-campaign-stat-label">{status.label}</span>
                      <strong className="awfar-kanban-campaign-stat-value is-live">{(campaign.statusTotals[status.key] || 0).toLocaleString()}</strong>
                    </div>
                  ))}
                </div>
              </div>
            )) : (
              <div className="awfar-kanban-campaigns-empty">No campaigns match your filters.</div>
            )}
          </div>
        </section>
      )}

      <div className="awfar-kanban-filters">
        <label className="awfar-kanban-search"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search employee or Awfar username" aria-label="Search Awfar Campaign employees" /></label>
        <EmployeeMultiSelect employees={availableEmployees} selectedEmployees={employeeFilter} onChange={setEmployeeFilter} />
        <CampaignMultiSelect campaigns={campaigns} selectedCampaigns={campaignFilter} onChange={setCampaignFilter} label="Campaigns" />
      </div>

      {loading ? (
        <div className="awfar-kanban-loading">Loading campaign statuses from Awfar...</div>
      ) : report && (!employeesWithCases || employeesWithCases.length === 0) ? (
        <div className="awfar-kanban-empty">{report.employees?.length ? "No agents match the selected campaign or search." : "No agents were returned by the Awfar platform."}</div>
      ) : report && (
        <div className="awfar-kanban-table-wrap">
          <table className="awfar-kanban-table">
            <thead>
              <tr>
                <th>Employee</th>
                <th>Awfar User</th>
                <th>Campaign</th>
                {report.statuses && report.statuses.map((status) => <th key={status.key} className={`status-${status.key}`}>{status.label}</th>)}
                <th>Total contacts</th>
              </tr>
            </thead>
            <tbody>
              {(employeesWithCases || []).flatMap((employee) => (employee.campaigns || []).map((campaign) => {
                const failedKeys = new Set((report.failedJobs || []).filter((job) => job.campaignName === campaign.name).map((job) => job.statusKey));
                const counts = (report.statuses || []).map((status) => failedKeys.has(status.key) ? null : Number(campaign.counts?.[status.key]) || 0);
                const total = Number(campaign.totalContacts) || 0;
                return (
                  <tr key={`${employee.employeeId}-${campaign.name}`} className={total > 0 ? "has-cases" : ""}>
                    <td><strong>{employee.fullName}</strong></td>
                    <td>{employee.awfarUser}</td>
                    <td className="awfar-kanban-campaign">{campaign.name}</td>
                    {(report.statuses || []).map((status, index) => {
                      const unavailable = failedKeys.has(status.key);
                      return <td key={status.key} className={`awfar-kanban-count status-${status.key} ${unavailable ? "is-unavailable" : ""} ${!unavailable ? "is-live" : ""}`}>{unavailable ? "—" : counts[index].toLocaleString()}</td>;
                    })}
                    <td className="awfar-kanban-total is-live">{total.toLocaleString()}</td>
                  </tr>
                );
              }))}
            </tbody>
          </table>
        </div>
      )}
      {report && <footer className="awfar-kanban-footer"><CircleDot size={10} className="is-pulsing" />{(employeesWithCases || []).length} employees · {positiveCampaigns} employee-campaign rows have cases · Unread is an independent status and may overlap other counts · Auto-refresh every 60 seconds</footer>}
    </section>
  );
}
