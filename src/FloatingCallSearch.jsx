import { useMemo, useRef, useState } from "react";
import { ArrowLeft, Headphones, Maximize2, Minimize2, Minus, Phone, Play, Search, X, RefreshCw } from "lucide-react";
import NoSeekAudioPlayer from "./NoSeekAudioPlayer.jsx";
import { matches3cxSearch } from "./CallSelectionPage.jsx";
import "./floating-call-search.css";

function todayDateInputValue() {
  const today = new Date();
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
}

function isAnswered(call, system) {
  if (system === "awfar") {
    const event = String(call?.event || "").toLocaleLowerCase();
    if (/unanswered|no[\s_-]?answer|missed|busy|abandon|failed|failure/u.test(event)) return false;
    if (/answer|complete|success/u.test(event)) return true;
    const duration = String(call?.call_time || "").trim();
    const clockDuration = duration.match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2})$/u);
    if (clockDuration) {
      const [, hours = "0", minutes, seconds] = clockDuration;
      return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds) > 0;
    }
    return Number(duration) > 0;
  }

  if (typeof call?.Answered === "boolean") return call.Answered;
  const duration = String(call?.TalkingDuration || "").trim();
  if (!duration) return false;
  const isoDuration = duration.match(/^PT(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/iu);
  if (isoDuration) {
    const [, hours = "0", minutes = "0", seconds = "0"] = isoDuration;
    return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds) > 0;
  }
  const clockDuration = duration.match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2})$/u);
  if (clockDuration) {
    const [, hours = "0", minutes, seconds] = clockDuration;
    return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds) > 0;
  }
  return Number(duration) > 0;
}

function matchesAwfarSearch(call, query) {
  const searchValue = String(query || "").trim().toLocaleLowerCase();
  if (!searchValue) return true;
  const fields = [call.callerid, call.agent, call.agent_name, call.uniqueid, call.queue, call.queue_name, call.datetime, call.event];
  if (fields.some((value) => String(value || "").toLocaleLowerCase().includes(searchValue))) return true;

  const normalizeDigits = (value) => String(value || "")
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/\D/g, "");
  const digits = normalizeDigits(searchValue);
  return digits.length >= 3 && fields.some((value) => normalizeDigits(value).includes(digits));
}

function callDate(value) {
  if (!value) return "Unknown date";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Unknown date"
    : date.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
}

function formatDuration(value) {
  if (value === null || value === undefined || value === "") return "—";
  const duration = String(value).trim();
  const isoMatch = duration.match(/^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/iu);
  let totalSeconds;
  if (isoMatch) {
    const [, days = "0", hours = "0", minutes = "0", seconds = "0"] = isoMatch;
    totalSeconds = Number(days) * 86400 + Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
  } else {
    const clockMatch = duration.match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2})$/u);
    if (clockMatch) {
      const [, hours = "0", minutes, seconds] = clockMatch;
      totalSeconds = Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
    } else if (/^\d+(?:\.\d+)?$/u.test(duration)) {
      totalSeconds = Number(duration);
    } else {
      return duration;
    }
  }

  if (!Number.isFinite(totalSeconds)) return duration;
  const total = Math.floor(totalSeconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
    : `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function formatParty(name, number) {
  const displayName = String(name || "").trim();
  const callerId = String(number || "").trim();
  if (displayName && callerId && displayName !== callerId) return `${displayName} (${callerId})`;
  return displayName || callerId || "Unknown";
}

export default function FloatingCallSearch() {
  const today = todayDateInputValue();
  const [open, setOpen] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const [position, setPosition] = useState(() => ({
    left: Math.max(16, window.innerWidth - 550),
    top: Math.max(16, window.innerHeight - 650),
  }));
  const [launcherPosition, setLauncherPosition] = useState(() => ({
    left: Math.max(12, window.innerWidth - 82),
    top: Math.max(12, window.innerHeight - 82),
  }));
  const [periodFrom, setPeriodFrom] = useState(today);
  const [periodTo, setPeriodTo] = useState(today);
  const [selectedSystem, setSelectedSystem] = useState("");
  const [query, setQuery] = useState("");
  const [searchType, setSearchType] = useState("all");
  const [answerFilter, setAnswerFilter] = useState("all");
  const [calls, setCalls] = useState([]);
  const [accessToken, setAccessToken] = useState(null);
  const [awfarToken, setAwfarToken] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [selectedCall, setSelectedCall] = useState(null);
  const [audioUrl, setAudioUrl] = useState("");
  const [loadingRecording, setLoadingRecording] = useState(false);
  const playerRef = useRef(null);
  const dragRef = useRef(null);
  const windowRef = useRef(null);
  const searchRequestId = useRef(0);
  const launcherDragRef = useRef(null);
  const suppressLauncherClick = useRef(false);

  const filteredCalls = useMemo(() => calls.filter((call) => {
    if (query.trim()) {
      const matchesSearch = selectedSystem === "3cx"
        ? matches3cxSearch(call, query, searchType)
        : matchesAwfarSearch(call, query);
      if (!matchesSearch) return false;
    }
    const answered = isAnswered(call, selectedSystem);
    if (answerFilter === "answered" && !answered) return false;
    if (answerFilter === "unanswered" && answered) return false;
    return true;
  }), [calls, query, searchType, answerFilter, selectedSystem]);

  async function searchCalls(event) {
    event.preventDefault();
    if (!periodFrom || !periodTo || periodFrom > periodTo) {
      setError("Choose a valid date range. The start date must not be after the end date.");
      return;
    }

    const requestId = ++searchRequestId.current;
    setLoading(true);
    setError("");
    setCalls([]);
    setSelectedCall(null);
    setAudioUrl("");
    try {
      if (selectedSystem === "3cx") {
        let token = accessToken;
        if (!token) {
          const login = await window.qaDesk.threecx.login();
          if (!login.ok) throw new Error(login.message || "Could not connect to 3CX.");
          token = login.accessToken || login.token;
          if (!token) throw new Error("3CX did not return an access token.");
          setAccessToken(token);
        }

        const searchValue = query.trim();
        const result = await window.qaDesk.threecx.getCallLogs({
          accessToken: token,
          periodFrom: new Date(`${periodFrom}T00:00:00`).toISOString(),
          periodTo: new Date(`${periodTo}T23:59:59.999`).toISOString(),
          extension: "",
          code3cx: "",
          searchType,
          ...(searchValue ? { search: searchValue } : {}),
        });
        if (requestId !== searchRequestId.current) return;
        if (!result.ok) throw new Error(result.message || "3CX call search failed.");

        let resultCalls = result.calls || [];
        if (searchValue && !resultCalls.some((call) => matches3cxSearch(call, searchValue, searchType))) {
          const fallback = await window.qaDesk.threecx.getCallLogs({
            accessToken: token,
            periodFrom: new Date(`${periodFrom}T00:00:00`).toISOString(),
            periodTo: new Date(`${periodTo}T23:59:59.999`).toISOString(),
            extension: "",
            code3cx: "",
            searchType,
          });
          if (requestId !== searchRequestId.current) return;
          if (!fallback.ok) throw new Error(fallback.message || "3CX call search fallback failed.");
          resultCalls = fallback.calls || [];
        }
        setCalls(resultCalls);
      } else {
        let token = awfarToken;
        if (!token) {
          const login = await window.qaDesk.awfar.login();
          if (!login.ok) throw new Error(login.message || "Could not connect to Awfar.");
          token = login.token || login.accessToken;
          if (!token) throw new Error("Awfar did not return an access token.");
          setAwfarToken(token);
        }

        const result = await window.qaDesk.awfar.getCallLogs({
          token,
          startDate: periodFrom,
          endDate: periodTo,
        });
        if (requestId !== searchRequestId.current) return;
        if (!result.ok) throw new Error(result.message || "Awfar call search failed.");
        setCalls(result.calls || []);
      }
    } catch (searchError) {
      if (requestId === searchRequestId.current) {
        setError(searchError.message || `${selectedSystem === "3cx" ? "3CX" : "Awfar"} call search failed.`);
      }
    } finally {
      if (requestId === searchRequestId.current) setLoading(false);
    }
  }

  async function playCall(call) {
    const callId = selectedSystem === "3cx" ? call.CallHistoryId : call.uniqueid;
    const recording = selectedSystem === "3cx" ? call.SrcRecId : call.recording;
    if (!recording) {
      setSelectedCall(call);
      setAudioUrl("");
      setError("This call has no recording available.");
      return;
    }
    const selectedCallId = selectedSystem === "3cx" ? selectedCall?.CallHistoryId : selectedCall?.uniqueid;
    if (callId && selectedCallId === callId && audioUrl && playerRef.current) {
      playerRef.current.toggle();
      return;
    }

    setSelectedCall(call);
    setAudioUrl("");
    setLoadingRecording(true);
    setError("");
    try {
      let result;
      if (selectedSystem === "3cx") {
        let token = accessToken;
        if (!token) {
          const login = await window.qaDesk.threecx.login();
          if (!login.ok) throw new Error(login.message || "Could not connect to 3CX.");
          token = login.accessToken || login.token;
          if (!token) throw new Error("3CX did not return an access token.");
          setAccessToken(token);
        }
        result = await window.qaDesk.threecx.downloadRecording({ accessToken: token, recId: recording });
      } else {
        let token = awfarToken;
        if (!token) {
          const login = await window.qaDesk.awfar.login();
          if (!login.ok) throw new Error(login.message || "Could not connect to Awfar.");
          token = login.token || login.accessToken;
          if (!token) throw new Error("Awfar did not return an access token.");
          setAwfarToken(token);
        }
        result = await window.qaDesk.awfar.downloadRecording({
          recordingPath: recording,
          uniqueid: call.uniqueid,
          token,
        });
      }
      if (!result.ok) throw new Error(result.message || "Failed to download call recording.");
      setAudioUrl(`data:${result.mimeType};base64,${result.data}`);
    } catch (playbackError) {
      setError(playbackError.message || `Failed to download ${selectedSystem === "3cx" ? "3CX" : "Awfar"} call recording.`);
    } finally {
      setLoadingRecording(false);
    }
  }

  function startDrag(event) {
    if (event.button !== 0 || event.target.closest("button")) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      left: position.left,
      top: position.top,
    };
  }

  function moveWindow(event) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const width = windowRef.current?.offsetWidth || 540;
    const height = windowRef.current?.offsetHeight || 650;
    setPosition({
      left: Math.min(Math.max(8, drag.left + event.clientX - drag.x), Math.max(8, window.innerWidth - width - 8)),
      top: Math.min(Math.max(8, drag.top + event.clientY - drag.y), Math.max(8, window.innerHeight - height - 8)),
    });
  }

  function stopDrag(event) {
    if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null;
  }

  function toggleMinimize() {
    setMaximized(false);
    setMinimized((value) => !value);
  }

  function closeWindow() {
    playerRef.current?.pause();
    searchRequestId.current += 1;
    setOpen(false);
    setSelectedSystem("");
    setCalls([]);
    setSelectedCall(null);
    setAudioUrl("");
    setError("");
    setLoading(false);
    setLoadingRecording(false);
  }

  function chooseAnotherSystem() {
    playerRef.current?.pause();
    searchRequestId.current += 1;
    setSelectedSystem("");
    setAccessToken(null);
    setAwfarToken(null);
    setQuery("");
    setSearchType("all");
    setCalls([]);
    setSelectedCall(null);
    setAudioUrl("");
    setError("");
    setLoading(false);
    setLoadingRecording(false);
  }

  function startLauncherDrag(event) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    launcherDragRef.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      left: launcherPosition.left,
      top: launcherPosition.top,
      moved: false,
    };
  }

  function moveLauncher(event) {
    const drag = launcherDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - drag.x;
    const deltaY = event.clientY - drag.y;
    if (Math.abs(deltaX) > 4 || Math.abs(deltaY) > 4) drag.moved = true;
    if (!drag.moved) return;
    setLauncherPosition({
      left: Math.min(Math.max(8, drag.left + deltaX), Math.max(8, window.innerWidth - 66)),
      top: Math.min(Math.max(8, drag.top + deltaY), Math.max(8, window.innerHeight - 66)),
    });
  }

  function stopLauncherDrag(event) {
    if (launcherDragRef.current?.pointerId !== event.pointerId) return;
    suppressLauncherClick.current = launcherDragRef.current.moved;
    launcherDragRef.current = null;
  }

  return <>
    {!open && (
      <button
        type="button"
        className="floating-call-search-launcher"
        style={{ left: launcherPosition.left, top: launcherPosition.top }}
        aria-label="Open floating call search"
        title="Search calls"
        onPointerDown={startLauncherDrag}
        onPointerMove={moveLauncher}
        onPointerUp={stopLauncherDrag}
        onPointerCancel={stopLauncherDrag}
        onClick={() => {
          if (suppressLauncherClick.current) {
            suppressLauncherClick.current = false;
            return;
          }
          setSelectedSystem("");
          setOpen(true);
          setMinimized(false);
        }}
      >
        <Search size={22} />
      </button>
    )}
    {open && (
      <section
        ref={windowRef}
        className={`floating-call-search-window${maximized ? " is-maximized" : ""}${minimized ? " is-minimized" : ""}`}
        style={maximized ? undefined : { left: position.left, top: position.top }}
        role="dialog"
        aria-modal="false"
        aria-label={selectedSystem ? `${selectedSystem === "3cx" ? "3CX" : "Awfar"} call search window` : "Choose call search system"}
      >
        <header
          className="floating-call-search-titlebar"
          onPointerDown={startDrag}
          onPointerMove={moveWindow}
          onPointerUp={stopDrag}
          onPointerCancel={stopDrag}
        >
          <span className="floating-call-search-title">
            {selectedSystem === "awfar" ? <Headphones size={16} /> : <Phone size={16} />}
            {selectedSystem ? `${selectedSystem === "3cx" ? "3CX" : "Awfar"} Call Search` : "Call Search"}
          </span>
          <div className="floating-call-search-window-actions">
            {selectedSystem && (
              <button type="button" aria-label="Choose another call system" title="Choose another system" onClick={chooseAnotherSystem}>
                <ArrowLeft size={15} />
              </button>
            )}
            <button type="button" aria-label={minimized ? "Restore window" : "Minimize window"} title={minimized ? "Restore" : "Minimize"} onClick={toggleMinimize}>
              {minimized ? <Maximize2 size={15} /> : <Minus size={15} />}
            </button>
            {!minimized && (
              <button type="button" aria-label={maximized ? "Restore window size" : "Maximize window"} title={maximized ? "Restore size" : "Maximize"} onClick={() => setMaximized((value) => !value)}>
                {maximized ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
              </button>
            )}
            <button type="button" aria-label="Close call search" title="Close" onClick={closeWindow}><X size={16} /></button>
          </div>
        </header>
        {!minimized && (
          !selectedSystem ? (
            <div className="floating-call-search-system-picker">
              <p>Choose the call system you want to search.</p>
              <div className="floating-call-search-system-options">
                <button type="button" onClick={() => setSelectedSystem("3cx")}>
                  <span className="floating-call-search-system-icon"><Phone size={20} /></span>
                  <strong>3CX</strong>
                  <small>Search 3CX calls and recordings</small>
                </button>
                <button type="button" onClick={() => setSelectedSystem("awfar")}>
                  <span className="floating-call-search-system-icon"><Headphones size={20} /></span>
                  <strong>Awfar</strong>
                  <small>Search Awfar calls and recordings</small>
                </button>
              </div>
            </div>
          ) : <div className="floating-call-search-content">
            <form className="floating-call-search-form" onSubmit={searchCalls}>
              <label><span>From</span><input type="date" value={periodFrom} max={periodTo} onChange={(event) => setPeriodFrom(event.target.value)} required /></label>
              <label><span>To</span><input type="date" value={periodTo} min={periodFrom} onChange={(event) => setPeriodTo(event.target.value)} required /></label>
              {selectedSystem === "3cx" && <label><span>Search by</span>
                <select value={searchType} onChange={(event) => setSearchType(event.target.value)}>
                  <option value="all">All fields</option>
                  <option value="phone">Customer phone</option>
                  <option value="employee">Employee extension</option>
                  <option value="callId">Call ID</option>
                  <option value="name">Customer name</option>
                </select>
              </label>}
              <label className="floating-call-search-query"><span>Search value</span>
                <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={selectedSystem === "3cx" ? "Phone, extension, call ID or name" : "Phone, agent, call ID or queue"} />
              </label>
              <label><span>Call status</span>
                <select value={answerFilter} onChange={(event) => setAnswerFilter(event.target.value)}>
                  <option value="all">All calls</option>
                  <option value="answered">Answered only</option>
                  <option value="unanswered">Unanswered only</option>
                </select>
              </label>
              <button type="submit" className="floating-call-search-submit" disabled={loading}>
                {loading ? <RefreshCw size={15} className="spinner" /> : <Search size={15} />}
                {loading ? "Searching..." : "Search calls"}
              </button>
            </form>
            {error && <div className="floating-call-search-error" role="alert">{error}</div>}
            <div className="floating-call-search-results" aria-live="polite">
              {loading ? <p className="floating-call-search-empty">Searching {selectedSystem === "3cx" ? "3CX" : "Awfar"}...</p> : filteredCalls.length ? filteredCalls.map((call) => {
                const callId = String(selectedSystem === "3cx" ? call.CallHistoryId || "" : call.uniqueid || "");
                const selectedCallId = String(selectedSystem === "3cx" ? selectedCall?.CallHistoryId || "" : selectedCall?.uniqueid || "");
                const selected = Boolean(callId) && selectedCallId === callId;
                const answered = isAnswered(call, selectedSystem);
                const fromParty = selectedSystem === "3cx"
                  ? formatParty(call.SourceDisplayName, call.SourceCallerId)
                  : formatParty(call.callerid, "");
                const toParty = selectedSystem === "3cx"
                  ? formatParty(call.DestinationDisplayName, call.DestinationCallerId)
                  : formatParty(call.agent_name || call.agent, call.agent);
                const startedAt = selectedSystem === "3cx" ? call.StartTime : call.datetime;
                const recording = selectedSystem === "3cx" ? call.SrcRecId : call.recording;
                const fallbackKey = selectedSystem === "3cx"
                  ? `${call.StartTime}-${call.SourceCallerId}-${call.DestinationCallerId}`
                  : `${call.datetime}-${call.callerid}-${call.agent}-${call.queue}`;
                return <article className="floating-call-search-result" key={callId || fallbackKey}>
                  <div className="floating-call-result-heading">
                    <strong>{fromParty} → {toParty}</strong>
                    <span className={`floating-call-result-status ${answered ? "answered" : "unanswered"}`}>{answered ? "Answered" : "Unanswered"}</span>
                  </div>
                  <div className="floating-call-result-details">
                    <div><span>Started</span><strong>{callDate(startedAt)}</strong></div>
                    <div><span>Direction</span><strong>{selectedSystem === "3cx" ? call.Direction || "—" : call.call_flow || "—"}</strong></div>
                    <div><span>Total duration</span><strong>{formatDuration(selectedSystem === "3cx" ? call.CallDuration || call.Duration : call.call_time)}</strong></div>
                    <div><span>Talk time</span><strong>{formatDuration(selectedSystem === "3cx" ? call.TalkingDuration : call.call_time)}</strong></div>
                    <div><span>Ring time</span><strong>{formatDuration(selectedSystem === "3cx" ? call.RingingDuration : call.ring_time)}</strong></div>
                    <div><span>Call ID</span><strong>{callId || "—"}</strong></div>
                  </div>
                  {(selectedSystem === "3cx" ? call.Reason || call.TerminationReason : call.event) && <p className="floating-call-result-reason">{selectedSystem === "3cx" ? call.Reason || call.TerminationReason : call.event}</p>}
                  <button type="button" className="floating-call-result-play" onClick={() => void playCall(call)} disabled={!recording || (loadingRecording && selected)}>
                    {loadingRecording && selected ? <RefreshCw size={14} className="spinner" /> : <Play size={14} />}
                    {!recording ? "No recording" : loadingRecording && selected ? "Loading recording..." : "Play recording"}
                  </button>
                  {selected && audioUrl && <NoSeekAudioPlayer ref={playerRef} src={audioUrl} allowSeek onPlaybackError={setError} />}
                </article>;
              }) : <p className="floating-call-search-empty">{calls.length ? "No calls match the selected search and status." : "Choose a date range and search for calls."}</p>}
            </div>
          </div>
        )}
      </section>
    )}
  </>;
}
