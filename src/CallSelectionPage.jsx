import { useState, useEffect, useMemo, useRef } from "react";
import { Calendar, Play, Pause, Search, X, Phone, CheckCircle, AlertCircle, ArrowLeft, ArrowRight, RefreshCw } from "lucide-react";
import NoSeekAudioPlayer from "./NoSeekAudioPlayer.jsx";
import "./call-selection-page.css";

function todayDateInputValue() {
  const today = new Date();
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
}

function callLogErrorMessage(message, system) {
  if (system === "3cx" && /HTTP 500\b/i.test(String(message || ""))) {
    return "3CX couldn't load calls for this period. Try another date range or reload the calls.";
  }
  return message;
}

function getCallReference(call) {
  return String(call?.CallHistoryId || call?.SrcRecId || call?.uniqueid || "").trim().toLowerCase();
}

function normalizeSearchText(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .toLocaleLowerCase()
    .trim()
    .replace(/\s+/g, " ");
}

function normalizePhone(value) {
  return normalizeSearchText(value).replace(/\D/g, "");
}

function matchesPhoneNumber(value, query) {
  const phone = normalizePhone(value);
  const phoneQuery = normalizePhone(query);
  return phone.length >= 7 && phoneQuery.length >= 7
    && (phone.includes(phoneQuery) || phoneQuery.endsWith(phone));
}

function parseDurationSeconds(duration) {
  if (duration === null || duration === undefined || duration === "") return null;
  const value = String(duration).trim();
  const isoMatch = value.match(/^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i);
  let totalSeconds;
  if (isoMatch) {
    const [, days = "0", hours = "0", minutes = "0", seconds = "0"] = isoMatch;
    totalSeconds = Number(days) * 86400 + Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
  } else {
    const clockMatch = value.match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2})$/);
    if (clockMatch) {
      const [, hours = "0", minutes, seconds] = clockMatch;
      totalSeconds = Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
    } else if (/^\d+(?:\.\d+)?$/.test(value)) {
      totalSeconds = Number(value);
    } else {
      return null;
    }
  }
  return Number.isFinite(totalSeconds) && totalSeconds >= 0 ? Math.floor(totalSeconds) : null;
}

function getTalkingDurationSeconds(call, system) {
  return parseDurationSeconds(system === "3cx" ? call?.TalkingDuration : call?.call_time);
}

function getReasonPhoneNumbers(reason) {
  return [...String(reason || "").matchAll(/\(([^)]*)\)/g)]
    .map((match) => normalizePhone(match[1]))
    .filter((phone) => phone.length >= 7);
}

function matchesCustomerName(name, query) {
  const nameTokens = normalizeSearchText(name).match(/[\p{L}\p{N}]+/gu) || [];
  const queryTokens = [...new Set(normalizeSearchText(query).match(/[\p{L}\p{N}]+/gu) || [])];
  return queryTokens.length > 0 && queryTokens.every((queryToken) => (
    queryToken.length >= 2 && nameTokens.some((nameToken) => nameToken.startsWith(queryToken))
  ));
}

function get3cxCustomerNames(call, employee) {
  const sourceNames = [call.SourceDisplayName];
  const destinationNames = [call.DestinationDisplayName];
  const employeeName = normalizeSearchText(employee?.fullName);
  const extension = normalizePhone(employee?.code3cx);
  const sourceIsEmployee = sourceNames.some((name) => normalizeSearchText(name) === employeeName)
    || [call.SourceExtension, call.SourceDn].some((value) => extension && normalizePhone(value) === extension);
  const destinationIsEmployee = destinationNames.some((name) => normalizeSearchText(name) === employeeName)
    || [call.DestinationExtension, call.DestinationDn].some((value) => extension && normalizePhone(value) === extension);
  if (sourceIsEmployee && !destinationIsEmployee) return destinationNames;
  if (destinationIsEmployee && !sourceIsEmployee) return sourceNames;
  return [...sourceNames, ...destinationNames];
}

export function matches3cxSearch(call, query, searchType, employee = null) {
  const needle = normalizeSearchText(query);
  if (!needle) return true;

  const callId = normalizeSearchText(call.CallHistoryId);
  const phoneQuery = normalizePhone(needle);
  const isNumericQuery = /^\d+$/u.test(phoneQuery);
  const matchesCallId = callId === needle;
  const matchesPhone = phoneQuery.length >= 7 && [
    call.SourceCallerId,
    call.DestinationCallerId,
    call.SrcCallerNumber,
    call.DstCallerNumber,
    call.SourceDn,
    call.DestinationDn,
    call.SrcDn,
    call.DstDn,
    call.DidNumber,
    ...getReasonPhoneNumbers(call.Reason || call.TerminationReason),
  ].some((value) => matchesPhoneNumber(value, phoneQuery));
  const matchesExtension = phoneQuery.length > 0 && [
    call.SourceExtension,
    call.DestinationExtension,
    call.SourceDn,
    call.DestinationDn,
  ].some((value) => normalizePhone(value) === phoneQuery);
  const names = employee ? get3cxCustomerNames(call, employee) : [call.SourceDisplayName, call.DestinationDisplayName];
  const matchesName = names
    .some((name) => matchesCustomerName(name, needle));

  if (searchType === "callId") return matchesCallId;
  if (searchType === "phone") return matchesPhone;
  if (searchType === "employee") return isNumericQuery && matchesExtension;
  if (searchType === "name") return !isNumericQuery && matchesName;
  if (isNumericQuery) return matchesPhone || matchesExtension || matchesCallId;
  return matchesName || matchesCallId;
}

export default function CallSelectionPage({ employee, month, onBack, onCallSelected, isActive = true, evaluationRefreshKey = 0, trainingMode = false }) {
  const [selectedSystem, setSelectedSystem] = useState(null); // "3cx" or "awfar"
  const [accessToken, setAccessToken] = useState(null);
  const [awfarToken, setAwfarToken] = useState(null);
  const [calls, setCalls] = useState([]);
  const [evaluatedCallIds, setEvaluatedCallIds] = useState(() => new Set());
  const [evaluationHistoryError, setEvaluationHistoryError] = useState("");
  const [evaluationHistoryLoading, setEvaluationHistoryLoading] = useState(false);
  const [evaluationHistoryVerified, setEvaluationHistoryVerified] = useState(false);
  const [hasLoadedCalls, setHasLoadedCalls] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingRecording, setLoadingRecording] = useState(false);
  const [error, setError] = useState("");
  const [periodFrom, setPeriodFrom] = useState(todayDateInputValue);
  const [periodTo, setPeriodTo] = useState(todayDateInputValue);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchType, setSearchType] = useState("all");
  const [answerFilter, setAnswerFilter] = useState("all");
  const [selectedCall, setSelectedCall] = useState(null);
  const [audioUrl, setAudioUrl] = useState(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [hasPlayedFully, setHasPlayedFully] = useState(false);
  const [playingCallId, setPlayingCallId] = useState(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCalls, setTotalCalls] = useState(0);
  const pageSize = 30;
  const playerRef = useRef(null);
  const searchPlaceholder = selectedSystem !== "3cx"
    ? "Filter loaded call details..."
    : {
      all: "Filter loaded calls by ID, phone number or name...",
      callId: "Filter by exact call ID...",
      phone: "Filter by customer phone number...",
      name: "Filter by customer name...",
      employee: "Filter by employee extension...",
    }[searchType];

  useEffect(() => {
    loadAccessToken();
  }, [selectedSystem]);

  useEffect(() => {
    if (trainingMode) {
      setEvaluatedCallIds(new Set());
      setEvaluationHistoryError("");
      setEvaluationHistoryLoading(false);
      setEvaluationHistoryVerified(true);
      return undefined;
    }

    if (!selectedSystem || !employee?.id || !month) {
      setEvaluatedCallIds(new Set());
      setEvaluationHistoryError("");
      setEvaluationHistoryLoading(false);
      setEvaluationHistoryVerified(false);
      return undefined;
    }

    let active = true;
    setEvaluationHistoryError("");
    setEvaluatedCallIds(new Set());
    setEvaluationHistoryLoading(true);
    setEvaluationHistoryVerified(false);
    void window.qaDesk.qualityEvaluation.callList(employee.id, month)
      .then((result) => {
        if (!active) return;
        if (!result.ok) {
          setEvaluationHistoryError(result.message || "Previously evaluated calls could not be checked.");
          return;
        }
        setEvaluatedCallIds(new Set(
          (result.evaluations || [])
            .map((evaluation) => String(evaluation.callReference || "").trim().toLowerCase())
            .filter(Boolean),
        ));
        setEvaluationHistoryVerified(true);
      })
      .catch((historyError) => {
        if (active) setEvaluationHistoryError(historyError.message || "Previously evaluated calls could not be checked.");
      })
      .finally(() => {
        if (active) setEvaluationHistoryLoading(false);
      });

    return () => {
      active = false;
    };
  }, [selectedSystem, employee?.id, month, evaluationRefreshKey, trainingMode]);

  const filteredCalls = useMemo(() => {
    const needle = normalizeSearchText(searchQuery);
    return calls.filter((call) => {
      if (answerFilter !== "all") {
        const answered = isAnswered(call);
        if (answerFilter === "answered" && !answered) return false;
        if (answerFilter === "unanswered" && answered) return false;
      }
      if (!needle) return true;
      if (selectedSystem === "3cx") {
        return matches3cxSearch(call, searchQuery, searchType, employee);
      }
      if (/^\d+$/u.test(needle)) {
        const exactCode = new RegExp(`(^|[^\\d])${needle}($|[^\\d])`);
        return [
          call.callerid,
          call.agent,
          call.agent_name,
          call.uniqueid,
          call.queue,
          call.queue_name,
        ].some((value) => exactCode.test(String(value || "")))
          || matchesPhoneNumber(call.callerid, needle);
      }
      const values = [
        call.callerid,
        call.agent,
        call.agent_name,
        call.uniqueid,
        call.queue,
        call.queue_name,
      ];
      return values.some((value) => normalizeSearchText(value).includes(needle));
    });
  }, [searchQuery, searchType, calls, selectedSystem, answerFilter, employee]);
  const selectedCallReference = getCallReference(selectedCall);
  const selectedCallWasEvaluated = Boolean(selectedCallReference && evaluatedCallIds.has(selectedCallReference));
  const selectedCallDirection = selectedSystem === "3cx"
    ? selectedCall?.Direction
    : selectedCall?.call_flow;
  const selectedCallAnswered = selectedCall ? isAnswered(selectedCall) : false;
  const minimumEvaluatableTalkTimeSeconds = Number(employee?.minimumEvaluatableTalkTimeSeconds) || 0;
  const selectedCallTalkSeconds = selectedCall ? getTalkingDurationSeconds(selectedCall, selectedSystem) : null;
  const selectedCallBelowMinimum = minimumEvaluatableTalkTimeSeconds > 0
    && (selectedCallTalkSeconds === null || selectedCallTalkSeconds < minimumEvaluatableTalkTimeSeconds);
  const awfarPageCount = Math.max(1, Math.ceil(filteredCalls.length / pageSize));
  const displayedCalls = selectedSystem === "awfar"
    ? filteredCalls.slice((currentPage - 1) * pageSize, currentPage * pageSize)
    : filteredCalls;
  const displayedTotalPages = selectedSystem === "awfar" ? awfarPageCount : totalPages;

  useEffect(() => {
    setCurrentPage(1);
  }, [periodFrom, periodTo, selectedSystem]);

  useEffect(() => {
    if (selectedSystem === "awfar") setCurrentPage(1);
  }, [searchQuery, searchType, answerFilter, selectedSystem]);

  useEffect(() => {
    if (!isActive) {
      playerRef.current?.pause();
      setIsPlaying(false);
    }
  }, [isActive]);

  async function loadAccessToken() {
    if (!selectedSystem) return;

    setLoading(true);
    setError("");
    try {
      if (selectedSystem === "3cx") {
        const result = await window.qaDesk.threecx.login();
        if (!result.ok) {
          setError(result.message);
          setAccessToken(null);
          return;
        }
        const token = result.accessToken || result.token;
        setAccessToken(token);
        await loadCallLogs(token);
      } else if (selectedSystem === "awfar") {
        const result = await window.qaDesk.awfar.login();
        if (!result.ok) {
          setError(result.message);
          setAwfarToken(null);
          return;
        }
        const token = result.token || result.accessToken;
        setAwfarToken(token);
        await loadAwfarCallLogs(token);
      }
    } catch (err) {
      setError(`Failed to connect to ${selectedSystem.toUpperCase()}. Please check your credentials in Settings.`);
    } finally {
      setLoading(false);
    }
  }

  async function loadCallLogs(token = accessToken, pageToLoad = currentPage) {
    if (!token || selectedSystem !== "3cx") return;

    if (!periodFrom || !periodTo || periodFrom > periodTo) {
      setError("Choose a valid call period. The start date must not be after the end date.");
      setCalls([]);
      setHasLoadedCalls(true);
      return;
    }

    setLoading(true);
    setError("");
    try {
      const from = new Date(`${periodFrom}T00:00:00`);
      const to = new Date(`${periodTo}T23:59:59.999`);

      const result = await window.qaDesk.threecx.getCallLogs({
        accessToken: token,
        periodFrom: from.toISOString(),
        periodTo: to.toISOString(),
        extension: employee?.code3cx || "",
        code3cx: employee?.code3cx || "",
        page: pageToLoad,
        pageSize: pageSize,
      });

      if (!result.ok) {
        setError(callLogErrorMessage(result.message, "3cx"));
        setCalls([]);
        setHasLoadedCalls(true);
        return;
      }

      setCalls(result.calls || []);
      setCurrentPage(pageToLoad);
      if (result.total !== undefined && result.total !== null) {
        setTotalCalls(result.total);
        setTotalPages(result.totalPages || Math.ceil(result.total / pageSize));
      } else {
        // When total is null, we don't know the exact count
        setTotalCalls(result.calls?.length || 0);
        setTotalPages(result.calls?.length >= pageSize ? pageToLoad + 1 : pageToLoad);
      }
    } catch (err) {
      setError(callLogErrorMessage(err.message || "Failed to load call logs from 3CX.", "3cx"));
      setCalls([]);
    } finally {
      setHasLoadedCalls(true);
      setLoading(false);
    }
  }

  async function loadAwfarCallLogs(token = awfarToken, pageToLoad = currentPage) {
    if (!token || selectedSystem !== "awfar") return;

    if (!periodFrom || !periodTo || periodFrom > periodTo) {
      setError("Choose a valid call period. The start date must not be after the end date.");
      setCalls([]);
      setHasLoadedCalls(true);
      return;
    }

    setLoading(true);
    setError("");
    try {
      const result = await window.qaDesk.awfar.getCallLogs({
        token,
        startDate: periodFrom,
        endDate: periodTo,
      });

      if (!result.ok) {
        setError(callLogErrorMessage(result.message, "awfar"));
        setCalls([]);
        setHasLoadedCalls(true);
        return;
      }

      setCalls(result.calls || []);
      setCurrentPage(pageToLoad);
      if (result.total !== undefined && result.total !== null) {
        setTotalCalls(result.total);
        setTotalPages(Math.ceil(result.total / pageSize));
      } else {
        setTotalCalls(result.calls?.length || 0);
        setTotalPages(Math.ceil((result.calls?.length || 0) / pageSize));
      }
    } catch (err) {
      setError(err.message || "Failed to load call logs from Awfar.");
      setCalls([]);
    } finally {
      setHasLoadedCalls(true);
      setLoading(false);
    }
  }

  async function playCall(call) {
    const callId = selectedSystem === "3cx" ? call.CallHistoryId : call.uniqueid;
    const hasRecording = selectedSystem === "3cx" ? call.SrcRecId : call.recording;

    if (!hasRecording) {
      setSelectedCall(call);
      setAudioUrl(null);
      setPlayingCallId(null);
      setError("This call has no recording available.");
      return;
    }

    const currentCallId = selectedSystem === "3cx" ? selectedCall?.CallHistoryId : selectedCall?.uniqueid;
    if (currentCallId === callId && audioUrl && playerRef.current) {
      playerRef.current.toggle();
      return;
    }

    setSelectedCall(call);
    setAudioUrl(null);
    setHasPlayedFully(false);
    setIsPlaying(false);
    setPlayingCallId(callId);
    setLoadingRecording(true);
    setError("");
    try {
      let result;
      if (selectedSystem === "3cx") {
        result = await window.qaDesk.threecx.downloadRecording({
          accessToken,
          recId: call.SrcRecId,
        });
      } else {
        result = await window.qaDesk.awfar.downloadRecording({
          recordingPath: call.recording,
          uniqueid: call.uniqueid,
          token: awfarToken,
        });
      }

      if (!result.ok) {
        const errorMessage = result.message || "Failed to download call recording.";
        // Provide more helpful context for Awfar recording errors
        if (selectedSystem === "awfar" && errorMessage.includes("Access denied")) {
          setError(`${errorMessage} This is a server configuration issue. Please contact your system administrator to check the Asternic recording path settings.`);
        } else {
          setError(errorMessage);
        }
        setPlayingCallId(null);
        return;
      }

      const audioDataUrl = `data:${result.mimeType};base64,${result.data}`;
      setAudioUrl(audioDataUrl);
    } catch (err) {
      setError(err.message || "Failed to download call recording.");
      setPlayingCallId(null);
    } finally {
      setLoadingRecording(false);
    }
  }

  function handleAudioEnded() {
    setIsPlaying(false);
    setHasPlayedFully(true);
  }

  function proceedToEvaluation() {
    if (selectedCall && audioUrl && !selectedCallWasEvaluated && !selectedCallBelowMinimum && !evaluationHistoryLoading && evaluationHistoryVerified) {
      onCallSelected({ ...selectedCall, talkingDurationSeconds: selectedCallTalkSeconds }, audioUrl);
    }
  }

  function formatDuration(duration) {
    if (duration === null || duration === undefined || duration === "") return "";
    const value = String(duration).trim();
    const isoMatch = value.match(/^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i);
    let totalSeconds;
    if (isoMatch) {
      const [, days = "0", hours = "0", minutes = "0", seconds = "0"] = isoMatch;
      totalSeconds = Number(days) * 86400 + Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
    } else {
      const clockMatch = value.match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2})$/);
      if (clockMatch) {
        const [, hours = "0", minutes, seconds] = clockMatch;
        totalSeconds = Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
      } else if (/^\d+(?:\.\d+)?$/.test(value)) {
        totalSeconds = Number(value);
      } else {
        return value;
      }
    }

    if (!Number.isFinite(totalSeconds)) return value;
    const total = Math.floor(totalSeconds);
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;

    if (hours > 0) {
      return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
    }
    return `${minutes}:${String(seconds).padStart(2, "0")}`;
  }

  function changePeriod(setPeriod, value) {
    setPeriod(value);
    setHasLoadedCalls(false);
    setCalls([]);
    setSelectedCall(null);
    setAudioUrl(null);
    setError("");
  }

  function chooseAnotherSystem() {
    playerRef.current?.pause();
    setSelectedSystem(null);
    setAccessToken(null);
    setAwfarToken(null);
    setSearchQuery("");
    setSearchType("all");
    setCalls([]);
    setSelectedCall(null);
    setAudioUrl(null);
    setIsPlaying(false);
    setHasLoadedCalls(false);
    setError("");
  }

  function formatDateTime(dateTime) {
    if (!dateTime) return "";
    const date = new Date(dateTime);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  function formatParty(number, name) {
    const id = String(number || "").trim();
    const display = String(name || "").trim();
    if (id && display && display !== id) return `${display} (${id})`;
    return display || id || "Unknown";
  }

  function isAnswered(call) {
    if (selectedSystem === "3cx") {
      if (typeof call?.Answered === "boolean") return call.Answered;
      const talking = formatDuration(call?.TalkingDuration);
      return Boolean(talking && talking !== "0:00");
    } else {
      const event = String(call?.event || "").trim().toUpperCase();
      if (["COMPLETECALLER", "COMPLETEAGENT", "ANSWERED", "ANSWER", "CONNECT", "CONNECTED"].includes(event)) return true;
      if (["ABANDON", "ABANDONED", "NO ANSWER", "NOANSWER", "BUSY", "FAILED", "TIMEOUT", "EXITWITHTIMEOUT", "EXITWITHKEY", "RINGNOANSWER"].includes(event)) return false;
      const callSeconds = Number(call?.call_time);
      return Number.isFinite(callSeconds) && callSeconds > 0;
    }
  }

  function callDetailRows(call) {
    if (!call) return [];
    if (selectedSystem === "3cx") {
      const rows = [
        { label: "From", value: formatParty(call.SourceCallerId, call.SourceDisplayName) },
        { label: "To", value: formatParty(call.DestinationCallerId, call.DestinationDisplayName) },
        { label: "Date", value: formatDateTime(call.StartTime) },
        { label: "Talking", value: formatDuration(call.TalkingDuration) || "0:00" },
        { label: "Ringing", value: formatDuration(call.RingingDuration) },
        { label: "Total", value: formatDuration(call.CallDuration || call.Duration) },
        { label: "DID", value: call.DidNumber },
        { label: "Call ID", value: call.CallHistoryId },
        { label: "Reason", value: call.Reason || call.TerminationReason },
      ];
      return rows.filter((row) => String(row.value || "").trim());
    } else {
      const rows = [
        { label: "Caller", value: call.callerid || "—" },
        { label: "Agent", value: call.agent_name || call.agent || "—" },
        { label: "Queue", value: call.queue_name || call.queue || "—" },
        { label: "Date", value: formatDateTime(call.datetime) },
        { label: "Wait Time", value: `${call.wait_time}s` || "0s" },
        { label: "Ring Time", value: `${call.ring_time}s` || "0s" },
        { label: "Call Time", value: formatDuration(call.call_time) || "0:00" },
        { label: "Event", value: call.event || "—" },
        { label: "Call Flow", value: call.call_flow || "—" },
        { label: "Call ID", value: call.uniqueid || "—" },
      ];
      return rows.filter((row) => String(row.value || "").trim());
    }
  }

  return <div className="call-selection-page">
    <div className="page-header">
      <button className="back-button" onClick={onBack}>
        <ArrowLeft size={20} />
        Back
      </button>
      <div className="header-content">
        <h1>Select Call for Evaluation</h1>
        <p>Choose a call to evaluate for {employee.fullName}</p>
      </div>
    </div>

    {!selectedSystem && (
      <div className="system-selection">
        <span className="system-selection-kicker">CALL SOURCE</span>
        <h2>Choose a call system</h2>
        <p>Connect to the system where this employee's calls are recorded.</p>
        <div className="system-buttons">
          <button
            className="system-button"
            onClick={() => {
              setHasLoadedCalls(false);
              setSearchQuery("");
              setSearchType("all");
              setCalls([]);
              setSelectedSystem("3cx");
            }}
          >
            <span className="system-button-icon"><Phone size={23} /></span>
            <span className="system-button-copy"><strong>3CX</strong><small>Phone system recordings</small></span>
            <ArrowRight size={18} className="system-button-arrow" />
          </button>
          <button
            className="system-button"
            onClick={() => {
              setHasLoadedCalls(false);
              setSearchQuery("");
              setSearchType("all");
              setCalls([]);
              setSelectedSystem("awfar");
            }}
          >
            <span className="system-button-icon awfar"><Phone size={23} /></span>
            <span className="system-button-copy"><strong>Awfar</strong><small>Campaign and support calls</small></span>
            <ArrowRight size={18} className="system-button-arrow" />
          </button>
        </div>
      </div>
    )}

    {evaluationHistoryError && selectedSystem && (
      <div className="error-banner" role="status">
        <AlertCircle size={16} />
        {evaluationHistoryError}
        <button type="button" onClick={() => setEvaluationHistoryError("")} aria-label="Dismiss evaluation history message">
          <X size={14} />
        </button>
      </div>
    )}

    {selectedSystem && (
      <div className="selected-system-banner">
        <span className={`selected-system-mark ${selectedSystem}`}><Phone size={17} /></span>
        <div><strong>{selectedSystem === "3cx" ? "3CX call records" : "Awfar call records"}</strong><span>Viewing calls for {employee.fullName}</span></div>
        <button type="button" onClick={chooseAnotherSystem}>Change system <ArrowLeft size={14} /></button>
      </div>
    )}

    {selectedSystem && (
      <div className="date-filters">
      <div className="filter-group">
        <label>
          <Calendar size={16} />
          From
        </label>
        <input
          type="date"
          value={periodFrom}
          onChange={(e) => changePeriod(setPeriodFrom, e.target.value)}
        />
      </div>
      <div className="filter-group">
        <label>
          <Calendar size={16} />
          To
        </label>
        <input
          type="date"
          value={periodTo}
          onChange={(e) => changePeriod(setPeriodTo, e.target.value)}
        />
      </div>
      <button
        className="refresh-button"
        onClick={() => selectedSystem === "3cx" ? loadCallLogs(accessToken, 1) : loadAwfarCallLogs(awfarToken, 1)}
        disabled={loading || (selectedSystem === "3cx" ? !accessToken : !awfarToken)}
      >
        <RefreshCw size={16} />
        Reload
      </button>
    </div>
    )}

    {error && (
      <div className="error-banner">
        <AlertCircle size={16} />
        {error}
        <button onClick={() => setError("")}>
          <X size={14} />
        </button>
      </div>
    )}

    {((selectedSystem === "3cx" && !accessToken) || (selectedSystem === "awfar" && !awfarToken)) && !loading && selectedSystem && (
      <div className="empty-state">
        <Phone size={48} />
        <h3>Connect to {selectedSystem === "3cx" ? "3CX" : "Awfar"}</h3>
        <p>{error || (selectedSystem === "3cx"
          ? "3CX credentials from Settings could not be used. Save the 3CX username and password, then try again."
          : "Awfar credentials from Settings could not be used. Save the Afwar talking-time extension and password, then try again.")}</p>
        <button onClick={loadAccessToken}>Retry connection</button>
      </div>
    )}

    {loading && (
      <div className="loading-state">
        <RefreshCw size={32} className="spinner" />
        <p>Loading call logs...</p>
      </div>
    )}

    {((selectedSystem === "3cx" && accessToken) || (selectedSystem === "awfar" && awfarToken)) && !loading && (
      <div className="content-layout">
        <div className="calls-list">
          {selectedSystem && (
            <div className="search-bar">
              <Search size={16} />
              {selectedSystem === "3cx" && (
                <select
                  aria-label="Search field"
                  value={searchType}
                  onChange={(event) => setSearchType(event.target.value)}
                >
                  <option value="all">All fields</option>
                  <option value="callId">Call ID</option>
                  <option value="phone">Customer phone</option>
                  <option value="employee">Employee extension</option>
                  <option value="name">Customer name</option>
                </select>
              )}
              <input
                type="text"
                placeholder={searchPlaceholder}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              {searchQuery && (
                <button
                  type="button"
                  className="search-clear-button"
                  aria-label="Clear search"
                  onClick={() => setSearchQuery("")}
                >
                  <X size={15} />
                </button>
              )}
            </div>
          )}
          {selectedSystem && (
            <label className="answer-filter">
              <span>Call status</span>
              <select value={answerFilter} onChange={(event) => setAnswerFilter(event.target.value)}>
                <option value="all">All calls</option>
                <option value="answered">Answered</option>
                <option value="unanswered">Unanswered</option>
              </select>
            </label>
          )}

          {selectedSystem === "3cx" && searchQuery.trim() && (
            <div className="search-status" role="status">
              Matching calls: {filteredCalls.length}
            </div>
          )}

          <div className="calls-grid">
            {displayedCalls.length === 0 ? (
              <div className="empty-calls">
                <Phone size={32} />
                {(searchQuery.trim() || answerFilter !== "all") ? (
                  <>
                    <h3 className="empty-calls-title">No matching calls</h3>
                    <p className="empty-calls-message">No calls match your current search and filters. Try changing or clearing them.</p>
                  </>
                ) : hasLoadedCalls ? (
                  <>
                    <h3 className="empty-calls-title">No calls found for this employee</h3>
                    <p className="empty-calls-message">
                      {selectedSystem === "3cx" ? "3CX" : "Awfar"} has no calls for {employee.fullName} from {periodFrom} to {periodTo}.
                      {" "}Try a different date range or confirm the employee's extension in Settings.
                    </p>
                  </>
                ) : (
                  <>
                    <h3 className="empty-calls-title">Ready to find calls</h3>
                    <p className="empty-calls-message">Choose a date range, then click Reload to load calls.</p>
                  </>
                )}
              </div>
            ) : (
              displayedCalls.map((call) => {
                const callId = selectedSystem === "3cx" ? call.CallHistoryId : call.uniqueid;
                const isSelected = (selectedSystem === "3cx" ? selectedCall?.CallHistoryId : selectedCall?.uniqueid) === callId;
                const isThisPlaying = isSelected && isPlaying;
                const isThisLoading = loadingRecording && playingCallId === callId;
                const hasRecording = selectedSystem === "3cx" ? call.SrcRecId : call.recording;
                const direction = selectedSystem === "3cx" ? call.Direction : call.call_flow;
                const callReference = getCallReference(call);
                const wasEvaluated = Boolean(callReference && evaluatedCallIds.has(callReference));
                return (
                  <div
                    key={callId}
                    className={`call-card ${isSelected ? "selected" : ""}`}
                  >
                    <div className="call-header">
                      <span className={`direction-badge ${direction?.toLowerCase()}`}>
                        {direction || "Call"}
                      </span>
                      <span className={`answered-badge ${isAnswered(call) ? "answered" : "missed"}`}>
                        {isAnswered(call) ? "Answered" : "Missed"}
                      </span>
                      {wasEvaluated && <span className="evaluated-badge"><CheckCircle size={12} /> Evaluated</span>}
                    </div>
                    <div className="call-details">
                      {callDetailRows(call).map((row) => (
                        <div className="call-row" key={row.label}>
                          <span className="label">{row.label}</span>
                          <span className="value">{row.value}</span>
                        </div>
                      ))}
                    </div>
                    {hasRecording && (
                      <div className="recording-indicator">
                        <CheckCircle size={12} />
                        Recording Available
                      </div>
                    )}
                    <button
                      type="button"
                      className="call-play-button"
                      onClick={() => playCall(call)}
                      disabled={isThisLoading}
                    >
                      {isThisLoading ? <RefreshCw size={14} className="spinner" /> : isThisPlaying ? <Pause size={14} /> : <Play size={14} />}
                      {isThisLoading ? "Loading" : isThisPlaying ? "Pause" : "Play"}
                    </button>
                  </div>
                );
              })
            )}
          </div>

          {(calls.length > 0 || currentPage > 1) && (
            <div className="pagination-bar">
              <button
                className="pagination-button"
                onClick={() => selectedSystem === "3cx" ? loadCallLogs(accessToken, 1) : setCurrentPage(1)}
                disabled={currentPage === 1 || loading}
              >
                First
              </button>
              <button
                className="pagination-button"
                onClick={() => {
                  const previousPage = Math.max(1, currentPage - 1);
                  selectedSystem === "3cx" ? loadCallLogs(accessToken, previousPage) : setCurrentPage(previousPage);
                }}
                disabled={currentPage === 1 || loading}
              >
                <ArrowLeft size={14} />
                Previous
              </button>
              <div className="pagination-info">
                <span className="pagination-page-label">
                  Page <strong>{currentPage}</strong>{displayedTotalPages > 1 ? ` of ${displayedTotalPages}` : ""}
                </span>
                <span className="pagination-count">{displayedCalls.length} calls on this page</span>
              </div>
              <button
                className="pagination-button"
                onClick={() => {
                  const nextPage = currentPage + 1;
                  selectedSystem === "3cx" ? loadCallLogs(accessToken, nextPage) : setCurrentPage(nextPage);
                }}
                disabled={loading || (selectedSystem === "awfar" ? currentPage >= displayedTotalPages : calls.length < pageSize)}
              >
                Next
                <ArrowRight size={14} />
              </button>
            </div>
          )}
        </div>

        {selectedCall && (
          <div className="call-preview">
            <header className="preview-header">
              <div className="preview-header-main">
                <div>
                  <span className="preview-kicker">SELECTED CALL</span>
                  <h2>Call Preview</h2>
                </div>
                <span className="preview-system-label">{selectedSystem === "3cx" ? "3CX" : "Awfar"}</span>
              </div>
              <div className="preview-call-status">
                <span className={`direction-badge ${String(selectedCallDirection || "call").toLowerCase()}`}>
                  {selectedCallDirection || "Call"}
                </span>
                <span className={`answered-badge ${selectedCallAnswered ? "answered" : "missed"}`}>
                  {selectedCallAnswered ? "Answered" : "Missed"}
                </span>
              </div>
            </header>

            <dl className="call-info preview-detail-grid" aria-label="Call details">
              {callDetailRows(selectedCall).map((row) => {
                const isLong = row.label === "Call ID" || row.label === "Reason";
                return (
                  <div
                    className={`info-item preview-detail${isLong ? " is-wide" : ""}${row.label === "Call ID" ? " is-id" : ""}`}
                    key={row.label}
                  >
                    <dt>{row.label}</dt>
                    <dd title={String(row.value)}>{row.value}</dd>
                  </div>
                );
              })}
            </dl>

            {loadingRecording && !audioUrl && (
              <div className="loading-recording">
                <RefreshCw size={28} className="spinner" />
                <p>Loading recording...</p>
              </div>
            )}

            {audioUrl && (
              <div className="audio-player preview-audio-panel">
                <div className="preview-audio-heading">
                  <span className="preview-audio-icon"><Phone size={15} /></span>
                  <span><strong>Call recording</strong><small>Listen before evaluation</small></span>
                </div>
                <NoSeekAudioPlayer
                  ref={playerRef}
                  src={audioUrl}
                  autoPlay
                  onEnded={handleAudioEnded}
                  onPlayStateChange={setIsPlaying}
                  onPlaybackError={(message) => setError(message)}
                />
                {selectedCallBelowMinimum && (
                  <p className="minimum-talk-time-notice" role="alert">
                    {selectedCallTalkSeconds === null
                      ? "Talking time could not be verified, so this call cannot be evaluated."
                      : `This call has ${formatDuration(selectedCallTalkSeconds)} of talk time. The team requires at least ${formatDuration(minimumEvaluatableTalkTimeSeconds)}.`}
                  </p>
                )}
                {selectedCallWasEvaluated ? (
                  <p className="evaluated-call-notice">This call has already been evaluated. You can listen to it, but it cannot be evaluated again.</p>
                ) : evaluationHistoryLoading ? (
                  <p className="evaluated-call-notice">Checking evaluation status...</p>
                ) : !evaluationHistoryVerified ? (
                  <p className="evaluated-call-notice">Evaluation status could not be verified. Playback is available, but evaluation is unavailable.</p>
                ) : (
                  <button
                    className="proceed-button"
                    onClick={proceedToEvaluation}
                    disabled={!audioUrl || selectedCallBelowMinimum}
                  >
                    <ArrowRight size={16} />
                    Proceed to Evaluation
                  </button>
                )}
              </div>
            )}

            {!audioUrl && !loadingRecording && (
              <div className="no-recording">
                <AlertCircle size={24} />
                <p>No recording available for this call.</p>
              </div>
            )}
          </div>
        )}
      </div>
    )}
  </div>;
}
