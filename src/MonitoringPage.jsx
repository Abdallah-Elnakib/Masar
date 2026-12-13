import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Ban,
  CheckCircle2,
  Check,
  Clock3,
  Cpu,
  Database,
  HardDrive,
  Laptop,
  Loader2,
  Mail,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  X,
  Users,
  Wifi,
  XCircle,
} from "lucide-react";
import "./monitoring-page.css";

const REFRESH_INTERVAL_MS = 15_000;

function formatDuration(seconds = 0) {
  const total = Math.max(0, Math.floor(seconds));
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3_600);
  const minutes = Math.floor((total % 3_600) / 60);
  if (days) return `${days}d ${hours}h`;
  if (hours) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function formatBytes(bytes = 0) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  return `${(bytes / 1024 ** 2).toFixed(0)} MB`;
}

function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Unknown time"
    : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function MetricCard({ icon: Icon, label, value, detail, tone = "neutral" }) {
  return (
    <article className={`monitor-metric-card tone-${tone}`}>
      <span className="monitor-metric-icon"><Icon size={18} /></span>
      <div className="monitor-metric-copy">
        <span>{label}</span>
        <strong>{value}</strong>
        <small>{detail}</small>
      </div>
    </article>
  );
}

export default function MonitoringPage() {
  const [snapshot, setSnapshot] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("all");
  const [accountFilter, setAccountFilter] = useState("all");
  const [accountSearch, setAccountSearch] = useState("");
  const [deviceSearch, setDeviceSearch] = useState("");
  const [eventSearch, setEventSearch] = useState("");
  const [lastUpdated, setLastUpdated] = useState(null);
  const [deviceActionId, setDeviceActionId] = useState("");
  const [deviceAccessMessage, setDeviceAccessMessage] = useState("");

  const refresh = useCallback(async (isInitial = false) => {
    if (isInitial) setLoading(true);
    else setRefreshing(true);
    setError("");

    try {
      if (!window.qaDesk?.monitoring?.snapshot) {
        throw new Error("System monitoring is unavailable. Restart the desktop app.");
      }
      const startedAt = performance.now();
      const result = await window.qaDesk.monitoring.snapshot();
      const ipcLatencyMs = Math.round(performance.now() - startedAt);
      if (!result?.ok) throw new Error(result?.message || "Monitoring data could not be loaded.");
      setSnapshot({
        ...result.snapshot,
        ipcLatencyMs,
        accounts: result.accounts || [],
        sessions: result.sessions || [],
        deviceAccessRequests: result.deviceAccessRequests || [],
        events: result.events || [],
      });
      setLastUpdated(new Date());
    } catch (refreshError) {
      setError(refreshError.message || "Monitoring data could not be loaded.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void refresh(true);
    const interval = window.setInterval(() => void refresh(), REFRESH_INTERVAL_MS);
    return () => window.clearInterval(interval);
  }, [refresh]);

  const events = useMemo(() => {
    const query = eventSearch.trim().toLocaleLowerCase();
    return (snapshot?.events || []).filter((event) => {
      if (filter !== "all" && event.category !== filter) return false;
      return !query || [
        event.message,
        event.userName,
        event.userRole,
        event.deviceName,
        event.category,
        JSON.stringify(event.details || {}),
      ].some((value) => String(value || "").toLocaleLowerCase().includes(query));
    });
  }, [snapshot?.events, filter, eventSearch]);
  const accounts = snapshot?.accounts || [];
  const sessions = snapshot?.sessions || [];
  const deviceAccessRequests = snapshot?.deviceAccessRequests || [];
  const deviceNamesById = new Map(sessions.map((session) => [session.deviceId, session.deviceName]));
  const filteredAccounts = useMemo(() => {
    const query = accountSearch.trim().toLocaleLowerCase();
    return accounts.filter((account) => {
      if (accountFilter !== "all" && account.status !== accountFilter) return false;
      return !query || [account.name, account.username, account.role]
        .some((value) => String(value || "").toLocaleLowerCase().includes(query));
    });
  }, [accounts, accountFilter, accountSearch]);
  const filteredSessions = useMemo(() => {
    const query = deviceSearch.trim().toLocaleLowerCase();
    return sessions.filter((session) => !query || [
      session.userName,
      session.userRole,
      session.deviceName,
      session.operatingSystem,
      session.currentPage,
    ].some((value) => String(value || "").toLocaleLowerCase().includes(query)));
  }, [sessions, deviceSearch]);
  const databaseOnline = snapshot?.database?.status === "connected";
  const hasCriticalEvents = (snapshot?.events || []).some((event) => event.severity === "critical");
  const memoryPercent = snapshot?.system?.totalMemoryBytes
    ? Math.min(100, Math.round((snapshot.system.usedMemoryBytes / snapshot.system.totalMemoryBytes) * 100))
    : 0;

  async function updateDeviceAccess(request, action) {
    setDeviceActionId(request.deviceId);
    setDeviceAccessMessage("");
    try {
      const result = await window.qaDesk.monitoring.updateDeviceAccess({ deviceId: request.deviceId, action });
      if (!result?.ok) {
        setDeviceAccessMessage(result?.message || "Device access could not be updated.");
        await refresh();
        return;
      }
      setDeviceAccessMessage(
        action === "approve" ? "Device approved. Non-admin users can now sign in from it."
          : action === "reject" ? "Device request rejected."
            : action === "revoke" ? "Device access revoked. Active non-admin sessions will be signed out on their next heartbeat."
              : "Approval request email sent to the Admin accounts.",
      );
      await refresh();
    } catch (actionError) {
      setDeviceAccessMessage(actionError.message || "Device access could not be updated.");
    } finally {
      setDeviceActionId("");
    }
  }

  if (loading) {
    return <section className="monitoring-loading" aria-live="polite"><Loader2 size={24} />Loading system health...</section>;
  }

  return (
    <section className="monitoring-page">
      <div className="monitoring-toolbar">
        <div>
          <div className="monitoring-eyebrow"><Activity size={14} /> LIVE SYSTEM HEALTH</div>
        </div>
        <button type="button" className="monitoring-refresh" onClick={() => void refresh()} disabled={refreshing} aria-label="Refresh monitoring data">
          {refreshing ? <Loader2 size={16} className="monitor-spin" /> : <RefreshCw size={16} />}
          {refreshing ? "Refreshing..." : "Refresh"}
        </button>
      </div>

      {error && <div className="monitoring-error" role="alert"><AlertTriangle size={17} />{error}</div>}
      {deviceAccessMessage && <div className="monitoring-device-access-notice" role="status">{deviceAccessMessage}</div>}

      <div className={`monitoring-health-banner ${databaseOnline ? "is-healthy" : "is-warning"}`} role="status">
        {databaseOnline ? <CheckCircle2 size={21} /> : <XCircle size={21} />}
        <div>
          <strong>{databaseOnline ? "System is operational" : "Database connection needs attention"}</strong>
          <span>{databaseOnline ? "Database responded to the latest health check." : "The database health check failed. Review the latest events and connection settings."}</span>
        </div>
        <small>{lastUpdated ? `Updated ${lastUpdated.toLocaleTimeString()}` : "Waiting for health check"}</small>
      </div>

      <div className="monitoring-section-heading">
        <div><h2>System-wide accounts</h2><p>Live status for every account in the shared system database</p></div>
      </div>
      {!databaseOnline && <div className="monitoring-error" role="status"><Database size={17} />Account status is unavailable because the shared database is disconnected.</div>}
      <div className="monitoring-account-summary">
        <MetricCard icon={Users} label="Total accounts" value={snapshot?.accountCounts?.total ?? "—"} detail="Accounts in shared database" />
        <MetricCard icon={Activity} label="Online accounts" value={snapshot?.accountCounts?.online ?? "—"} detail={`${sessions.filter((session) => session.status === "online").length} active device sessions`} tone="good" />
        <MetricCard icon={ShieldAlert} label="Locked accounts" value={snapshot?.accountCounts?.locked ?? "—"} detail="Accounts blocked from signing in" tone={snapshot?.accountCounts?.locked ? "warning" : "neutral"} />
        <MetricCard icon={XCircle} label="Inactive accounts" value={snapshot?.accountCounts?.inactive ?? "—"} detail="Disabled accounts" />
      </div>

      <div className="monitoring-accounts-panel">
        <div className="monitoring-accounts-toolbar">
          <strong>Account activity</strong>
          <label className="monitoring-account-search"><Search size={15} /><input aria-label="Search accounts" placeholder="Search name, username or role..." value={accountSearch} onChange={(event) => setAccountSearch(event.target.value)} /></label>
          <label className="monitoring-filter">Status
            <select value={accountFilter} onChange={(event) => setAccountFilter(event.target.value)}>
              <option value="all">All accounts</option>
              <option value="online">Online</option>
              <option value="offline">Offline</option>
              <option value="locked">Locked</option>
              <option value="inactive">Inactive</option>
            </select>
          </label>
        </div>
        {databaseOnline && filteredAccounts.length ? (
          <div className="monitoring-account-table-wrap">
            <table className="monitoring-account-table">
              <thead><tr><th>ACCOUNT</th><th>ROLE</th><th>STATUS</th><th>LAST ACTIVITY</th><th>FAILED SIGN-INS</th></tr></thead>
              <tbody>{filteredAccounts.map((account) => (
                <tr key={account.id}>
                  <td><strong>{account.name}</strong><small>{account.username ? `@${account.username}` : "No username"}</small></td>
                  <td>{account.role}</td>
                  <td><span className={`monitoring-account-status status-${account.status}`}><i />{account.status}</span></td>
                  <td>{account.lastSeenAt ? formatDate(account.lastSeenAt) : "Never signed in"}</td>
                  <td>{account.failedLoginAttempts}</td>
                </tr>
              ))}</tbody>
            </table>
            <div className="monitoring-account-footer">Showing {filteredAccounts.length} of {accounts.length} accounts</div>
          </div>
        ) : (
          <div className="monitoring-empty">
            <Users size={22} />
            <strong>{databaseOnline ? "No accounts match this search" : "Account data is unavailable"}</strong>
            <span>{databaseOnline ? "Try a different account name or status." : "Reconnect to the shared database to load accounts."}</span>
          </div>
        )}
      </div>

      <div className="monitoring-section-heading">
        <div>
          <h2>Device access requests</h2>
          <p>Approve a device once to allow non-admin accounts to sign in from that installation. Admin accounts are not restricted.</p>
          <small className="monitoring-device-database-source">
            Reading {deviceAccessRequests.length} request(s) from database {snapshot?.runtime?.databaseName || "unknown"} · ID {snapshot?.runtime?.databaseFingerprint || "unknown"}
          </small>
        </div>
        <span className="monitoring-session-count">{deviceAccessRequests.filter((request) => request.status === "pending").length} pending</span>
      </div>
      <div className="monitoring-accounts-panel">
        {databaseOnline && deviceAccessRequests.length ? (
          <div className="monitoring-device-access-list">
            {deviceAccessRequests.map((request) => (
              <article className="monitoring-device-access-card" key={request.deviceId}>
                <div className="monitoring-device-access-details">
                  <div className="monitoring-device-access-title">
                    <Laptop size={17} />
                    <strong>{request.deviceName || "Unknown device"}</strong>
                    <span className={`monitoring-device-access-status status-${request.status}`}>{request.status}</span>
                  </div>
                  <p>{request.requestedBy?.name || "Unknown user"} · {request.requestedBy?.role || "User"}{request.requestedBy?.username ? ` · @${request.requestedBy.username}` : ""}{request.requestedBy?.email ? ` · ${request.requestedBy.email}` : ""}</p>
                  <small>{request.operatingSystem || "Unknown OS"} · {request.architecture || "Unknown architecture"} · Version {request.appVersion || "Unknown"}</small>
                  {request.databaseFingerprint && <small>Database {request.databaseName || "unknown"} · ID {request.databaseFingerprint}</small>}
                  <small>Request {request.requestId || "—"} · Submitted {request.createdAt ? formatDate(request.createdAt) : "Unknown"}</small>
                  {request.requestedUsers?.length > 1 && <small>Also requested by: {request.requestedUsers.slice(1).map((requestedUser) => requestedUser.name).filter(Boolean).join(", ")}</small>}
                  {request.status === "pending" && request.emailNotificationStatus === "failed" && (
                    <small className="monitoring-device-email-warning">
                      Admin email failed: {request.emailNotificationError || "Check the central mail service and Admin email addresses."} The request remains available for approval here.
                    </small>
                  )}
                  {request.decidedBy?.name && <small>Last decision by {request.decidedBy.name}{request.decidedAt ? ` · ${formatDate(request.decidedAt)}` : ""}</small>}
                </div>
                <div className="monitoring-device-access-actions">
                  {request.status === "pending" ? (
                    <>
                      <button type="button" className="is-approve" disabled={deviceActionId === request.deviceId} onClick={() => void updateDeviceAccess(request, "approve")}><Check size={14} />Approve</button>
                      <button type="button" className="is-reject" disabled={deviceActionId === request.deviceId} onClick={() => void updateDeviceAccess(request, "reject")}><X size={14} />Reject</button>
                      <button type="button" className="is-email" disabled={deviceActionId === request.deviceId} onClick={() => void updateDeviceAccess(request, "resend-email")}><Mail size={14} />{request.emailNotificationStatus === "failed" ? "Resend email" : "Send email"}</button>
                    </>
                  ) : request.status === "approved" ? (
                    <button type="button" className="is-revoke" disabled={deviceActionId === request.deviceId} onClick={() => void updateDeviceAccess(request, "revoke")}><Ban size={14} />Revoke access</button>
                  ) : (
                    <button type="button" className="is-approve" disabled={deviceActionId === request.deviceId} onClick={() => void updateDeviceAccess(request, "approve")}><Check size={14} />Approve device</button>
                  )}
                </div>
              </article>
            ))}
            <div className="monitoring-account-footer">Device approvals apply to this installation for all non-admin accounts. Revoke access to block future sign-ins.</div>
          </div>
        ) : (
          <div className="monitoring-empty">
            <ShieldCheck size={22} />
            <strong>{databaseOnline ? "No device access requests" : "Device access data is unavailable"}</strong>
            <span>{databaseOnline ? "No device requests were found in the database identified above. Compare its ID with the database used by the device that submitted the request." : "Reconnect to the shared database to review device requests."}</span>
          </div>
        )}
      </div>

      <div className="monitoring-section-heading">
        <div><h2>Devices & active sessions</h2><p>Technical details sent by each signed-in app installation</p></div>
        <span className="monitoring-session-count">{sessions.length} sessions · {sessions.filter((session) => session.status === "online").length} online</span>
      </div>
      <div className="monitoring-accounts-panel">
        <div className="monitoring-accounts-toolbar">
          <strong>Device inventory</strong>
          <label className="monitoring-account-search"><Search size={15} /><input aria-label="Search devices and sessions" placeholder="Search user, device, OS or page..." value={deviceSearch} onChange={(event) => setDeviceSearch(event.target.value)} /></label>
        </div>
        {databaseOnline && filteredSessions.length ? (
          <div className="monitoring-account-table-wrap">
            <table className="monitoring-device-table">
              <thead><tr><th>USER / DEVICE</th><th>DEVICE DETAILS</th><th>RESOURCES</th><th>APP / DATABASE</th><th>PAGE</th><th>LAST SIGNAL</th></tr></thead>
              <tbody>{filteredSessions.map((session) => (
                <tr key={session.sessionId}>
                  <td>
                    <strong>{session.userName}</strong>
                    <small>{session.userRole} · {session.deviceName || "Unknown device"}</small>
                    <span className={`monitoring-account-status status-${session.status}`}><i />{session.status}</span>
                  </td>
                  <td>
                    <strong>{session.operatingSystem || "Unknown OS"} · {session.architecture || "Unknown arch"}</strong>
                    <small>{session.cpuModel || "Unknown CPU"}{session.cpuCores ? ` · ${session.cpuCores} cores` : ""}</small>
                    <small>Host CPU {session.systemCpuPercent ?? "—"}% · RAM {session.systemMemoryBytes ? `${formatBytes(session.systemMemoryUsedBytes)} / ${formatBytes(session.systemMemoryBytes)}` : "—"}</small>
                  </td>
                  <td>
                    <strong>App CPU {session.appCpuPercent ?? "—"}%</strong>
                    <small>App memory {formatBytes(session.appMemoryBytes)}</small>
                    <small>App uptime {formatDuration(session.appUptimeSeconds)}</small>
                  </td>
                  <td>
                    <strong>{session.telemetryAvailable === false ? "Version unavailable" : `Version ${session.appVersion || "Unknown"}`}</strong>
                    {session.telemetryAvailable === false ? (
                      <small>Reconnect the app to report its version and device details.</small>
                    ) : (
                      <>
                        <small>DB ping {session.databaseLatencyMs == null ? "—" : `${session.databaseLatencyMs} ms`}</small>
                        <small>Electron {session.electronVersion || "—"} · Node {session.nodeVersion || "—"}</small>
                      </>
                    )}
                  </td>
                  <td>
                    <strong>{session.currentPage || "Unknown"}</strong>
                    <small>Page since {session.pageOpenedAt ? formatDate(session.pageOpenedAt) : "Unknown"}</small>
                  </td>
                  <td>
                    <strong>{session.lastSeenAt ? formatDate(session.lastSeenAt) : "No signal"}</strong>
                    <small>Session started {session.startedAt ? formatDate(session.startedAt) : "Unknown"}</small>
                  </td>
                </tr>
              ))}</tbody>
            </table>
            <div className="monitoring-account-footer">Showing {filteredSessions.length} of {sessions.length} sessions and active accounts. Device telemetry refreshes every 20 seconds.</div>
          </div>
        ) : (
          <div className="monitoring-empty">
            <Cpu size={22} />
            <strong>{databaseOnline ? "No device sessions match this search" : "Device data is unavailable"}</strong>
            <span>{databaseOnline ? "Signed-in devices appear here after their next heartbeat." : "Reconnect to the shared database to load device sessions."}</span>
          </div>
        )}
      </div>

      <div className="monitoring-section-heading">
        <div><h2>Services & performance</h2><p>App resource readings below are from this device; MongoDB latency is for the shared database.</p></div>
      </div>
      <div className="monitoring-metrics-grid">
        <MetricCard
          icon={Database}
          label="MongoDB"
          value={databaseOnline ? "Connected" : "Unavailable"}
          detail={databaseOnline ? `Ping ${snapshot.database.latencyMs} ms` : snapshot?.database?.message || "No response"}
          tone={databaseOnline ? "good" : "bad"}
        />
        <MetricCard
          icon={Cpu}
          label="This device · App CPU"
          value={`${snapshot?.app?.cpuPercent ?? 0}%`}
          detail="Electron processes"
          tone="neutral"
        />
        <MetricCard
          icon={HardDrive}
          label="This device · App memory"
          value={formatBytes(snapshot?.app?.memoryBytes)}
          detail={`System memory ${memoryPercent}% used`}
          tone={memoryPercent > 90 ? "warning" : "neutral"}
        />
        <MetricCard
          icon={Clock3}
          label="This device · App uptime"
          value={formatDuration(snapshot?.app?.uptimeSeconds)}
          detail={`System uptime ${formatDuration(snapshot?.system?.uptimeSeconds)}`}
          tone="neutral"
        />
        <MetricCard
          icon={Wifi}
          label="Database response"
          value={databaseOnline ? `${snapshot.database.latencyMs} ms` : "No response"}
          detail={`This device request ${snapshot?.ipcLatencyMs ?? 0} ms`}
          tone={databaseOnline && snapshot.database.latencyMs < 500 ? "good" : "warning"}
        />
        <MetricCard
          icon={snapshot?.events?.some((event) => event.category === "security") ? ShieldAlert : ShieldCheck}
          label="Security events"
          value={snapshot?.eventCounts?.security ?? 0}
          detail="Recorded failed or blocked sign-ins"
          tone={snapshot?.eventCounts?.security ? "warning" : "good"}
        />
      </div>

      <div className="monitoring-runtime">
        <div>
          <span>This admin device · Host memory</span>
          <strong>{formatBytes(snapshot?.system?.usedMemoryBytes)} / {formatBytes(snapshot?.system?.totalMemoryBytes)}</strong>
          <div className="monitoring-memory-track" role="progressbar" aria-label="System memory used" aria-valuenow={memoryPercent} aria-valuemin={0} aria-valuemax={100}>
            <i style={{ width: `${memoryPercent}%` }} />
          </div>
        </div>
        <div>
          <span>This admin device · Runtime</span>
          <strong>{snapshot?.runtime?.platform} · Electron {snapshot?.runtime?.electronVersion}</strong>
          <small>App {snapshot?.runtime?.appVersion} · Database {snapshot?.runtime?.databaseName || "unknown"} · ID {snapshot?.runtime?.databaseFingerprint || "unknown"} · Node {snapshot?.runtime?.nodeVersion}</small>
        </div>
        <div>
          <span>Shared system event history</span>
          <strong>{snapshot?.events?.length ?? 0} recent events</strong>
          <small>{hasCriticalEvents ? "Critical events require review" : "No critical events recorded"}</small>
        </div>
      </div>

      <div className="monitoring-section-heading monitoring-events-heading">
        <div><h2>Recent events</h2><p>Errors, connection changes and recorded account activity · 30 days</p></div>
        <div className="monitoring-event-controls">
          <label className="monitoring-account-search"><Search size={15} /><input aria-label="Search events" placeholder="Search user or event..." value={eventSearch} onChange={(event) => setEventSearch(event.target.value)} /></label>
          <label className="monitoring-filter">Category
            <select value={filter} onChange={(event) => setFilter(event.target.value)}>
              <option value="all">All events</option>
              <option value="activity">User activity</option>
              <option value="application">Application</option>
              <option value="database">Database</option>
              <option value="security">Security</option>
            </select>
          </label>
        </div>
      </div>
      <div className="monitoring-events-panel">
        {events.length ? events.map((event) => (
          <article className="monitoring-event" key={event.id}>
            <span className={`monitoring-event-icon severity-${event.severity}`}>
              {event.category === "security" ? <ShieldAlert size={16} /> : event.severity === "critical" || event.severity === "error" ? <AlertTriangle size={16} /> : <Activity size={16} />}
            </span>
            <div className="monitoring-event-content">
              <div><strong>{event.category}</strong><span className={`monitoring-severity severity-${event.severity}`}>{event.severity}</span></div>
              <p>{event.message}</p>
              {event.userName && <small className="monitoring-event-meta">{event.userName} · {event.userRole || "User"}{event.deviceName || deviceNamesById.get(event.deviceId) ? ` · ${event.deviceName || deviceNamesById.get(event.deviceId)}` : ""}{event.details?.page ? ` · ${event.details.page}` : ""}{event.details?.employeeName ? ` · ${event.details.employeeName}` : ""}{event.details?.teamName ? ` · ${event.details.teamName}` : ""}{event.details?.targetName ? ` · ${event.details.targetName}` : ""}</small>}
            </div>
            <time dateTime={event.timestamp}>{formatDate(event.timestamp)}</time>
          </article>
        )) : (
          <div className="monitoring-empty">
            <ShieldCheck size={22} />
            <strong>{snapshot ? "No events in this category" : "Monitoring data is not available"}</strong>
            <span>New system errors and security events will appear here.</span>
          </div>
        )}
      </div>
    </section>
  );
}
