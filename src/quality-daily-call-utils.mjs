function durationInSeconds(value) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const numeric = Number(text);
  if (Number.isFinite(numeric)) return numeric >= 0 ? numeric : null;
  const clock = text.match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2})$/);
  if (clock) {
    const [, hours = "0", minutes, seconds] = clock;
    return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
  }
  const iso = text.match(/^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i);
  if (!iso) return null;
  const [, days = "0", hours = "0", minutes = "0", seconds = "0"] = iso;
  return Number(days) * 86400 + Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
}

export function getCallDurationSeconds(system, call) {
  const values = system === "3cx"
    ? [
      call.TalkingDuration, call.talking_duration, call.CallTime, call.callTime,
      call.TalkTime, call.talkTime, call.TalkingTime, call.talkingTime, call.talkingtime,
      call.TalkDuration, call.talkDuration, call.CallDuration, call.callDuration,
      call.DurationSeconds, call.durationSeconds, call.DurationInSeconds, call.durationInSeconds,
      call.CallDurationSeconds, call.callDurationSeconds,
      call.Duration, call.duration, call.BillSec, call.billsec,
    ]
    : [
      call.call_time, call.callTime, call.talk_time, call.talkTime, call.billsec,
      call.talkingtime, call.talking_time, call.duration, call.duration_seconds, call.durationSeconds,
      call.durationinseconds, call.duration_in_seconds, call.call_duration, call.callDuration,
      call.calldurationseconds, call.call_duration_seconds, call.callDurationSeconds,
      call.talkingDuration, call.talkDuration,
      call.duration_in_seconds, call.durationInSeconds,
    ];
  const parsed = values
    .filter((value) => value !== null && value !== undefined && value !== "")
    .map(durationInSeconds)
    .filter((value) => value !== null);
  return parsed.find((seconds) => seconds > 0) ?? parsed[0] ?? null;
}

export function formatCallDuration(seconds) {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "Duration unavailable";
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainingSeconds = total % 60;
  if (hours) return `${hours}h ${minutes}m ${remainingSeconds}s`;
  if (minutes) return `${minutes}m ${remainingSeconds}s`;
  return `${remainingSeconds}s`;
}

const CALL_SEARCH_FIELDS = {
  "3cx": {
    id: ["CallHistoryId", "MainCallHistoryId", "SegmentId", "CallId", "SrcRecId", "DstRecId", "uniqueid", "call_id"],
    agent: [
      "SourceDisplayName", "SrcDisplayName", "SrcExtendedDisplayName",
      "DestinationDisplayName", "DstDisplayName", "DstExtendedDisplayName",
      "SourceExtension", "SrcExtension", "DestinationExtension", "DstExtension", "SourceDn", "DestinationDn",
      "SrcDn", "DstDn", "Agent", "AgentCode", "AgentNumber", "Extension", "SrcNumber", "DstNumber",
    ],
    phone: [
      "SourceCallerId", "DestinationCallerId", "SrcCallerNumber", "DstCallerNumber",
      "DidNumber", "actionDnDn", "callerid", "caller_id", "src", "dst", "phone",
    ],
  },
  awfar: {
    id: ["uniqueid", "unique_id", "callid", "call_id", "linkedid", "id"],
    agent: [
      "agent", "agent_name", "agent_id", "agentid", "agent_code", "agentcode",
      "employee_code", "employeecode", "extension", "agent_number", "agentnumber",
      "user", "user_id", "username",
    ],
    phone: [
      "callerid", "caller_id", "clid", "src", "src_caller_number",
      "dst", "destination", "destination_number", "phone", "customer_phone",
    ],
  },
};

function searchPhoneVariants(value) {
  const digits = String(value ?? "").replace(/\D/g, "");
  const variants = new Set();
  if (!digits) return variants;
  variants.add(digits);
  if (digits.startsWith("00")) variants.add(digits.slice(2));
  if (digits.startsWith("20") && digits.length > 10) {
    variants.add(`0${digits.slice(2)}`);
    variants.add(digits.slice(2));
  }
  if (digits.startsWith("0") && digits.length > 10) {
    variants.add(`20${digits.slice(1)}`);
    variants.add(digits.slice(1));
  }
  return variants;
}

function normalizeAgentSearchValue(value) {
  return String(value ?? "").trim().toLocaleLowerCase().replace(/[\s._-]+/g, "");
}

function getCallFieldValue(call, key) {
  if (call?.[key] !== null && call?.[key] !== undefined) return call[key];
  const normalizedKey = key.toLocaleLowerCase().replace(/[\s_-]+/g, "");
  const entry = Object.entries(call || {}).find(([candidate]) => (
    candidate.toLocaleLowerCase().replace(/[\s_-]+/g, "") === normalizedKey
  ));
  return entry?.[1];
}

function matchesEmployeeCode(system, call, query, listeningTeams) {
  const searchFields = CALL_SEARCH_FIELDS[system] || CALL_SEARCH_FIELDS.awfar;
  const codeKey = system === "3cx" ? "code3cx" : "awfarCode";
  const normalizedQuery = normalizeAgentSearchValue(query);
  if (!normalizedQuery) return false;
  const callReferences = (searchFields.agent || [])
    .map((key) => String(getCallFieldValue(call, key) ?? "").trim())
    .filter(Boolean);
  return (Array.isArray(listeningTeams) ? listeningTeams : []).some((team) =>
    (Array.isArray(team.employees) ? team.employees : []).some((employee) => {
      const code = normalizeAgentSearchValue(employee[codeKey]);
      if (!code || !code.includes(normalizedQuery)) return false;
      const identifiers = [employee.name, employee.awfarUser]
        .map(normalizeAgentSearchValue)
        .filter((value) => value.length >= 3);
      return callReferences.some((reference) => {
        const normalizedReference = normalizeAgentSearchValue(reference);
        return normalizedReference === code
          || identifiers.some((identifier) => normalizedReference.includes(identifier));
      });
    }));
}

export function matchesCallSearch(system, call, query, field = "all", listeningTeams = []) {
  const needle = String(query || "").trim().toLocaleLowerCase();
  if (!needle) return true;
  const searchFields = CALL_SEARCH_FIELDS[system] || CALL_SEARCH_FIELDS.awfar;
  const selectedFields = field === "all"
    ? Object.values(call || {}).filter((value) => ["string", "number", "boolean"].includes(typeof value))
    : (searchFields[field] || []);
  const values = field === "all"
    ? selectedFields.map(String)
    : selectedFields.map((key) => getCallFieldValue(call, key)).filter((value) => value !== null && value !== undefined).map(String);
  if (values.some((value) => value.toLocaleLowerCase().includes(needle))) return true;
  if ((field === "all" || field === "agent")
    && matchesEmployeeCode(system, call, needle, listeningTeams)) return true;

  const queryDigits = needle.replace(/\D/g, "");
  if (!queryDigits) return false;
  if (field === "phone") {
    const queryVariants = searchPhoneVariants(queryDigits);
    return (searchFields.phone || []).some((key) => {
      const callVariants = searchPhoneVariants(call?.[key]);
      return [...queryVariants].some((queryVariant) => [...callVariants].some((callVariant) => (
        callVariant.includes(queryVariant)
      )));
    });
  }

  if (field === "all") {
    const phoneFields = searchFields.phone || [];
    const queryVariants = searchPhoneVariants(queryDigits);
    const phoneMatch = phoneFields.some((key) => {
      const callVariants = searchPhoneVariants(call?.[key]);
      return [...queryVariants].some((queryVariant) => [...callVariants].some((callVariant) => (
        callVariant.includes(queryVariant)
      )));
    });
    if (phoneMatch) return true;
  }
  return values.some((value) => value.replace(/\D/g, "").includes(queryDigits));
}

function normalizedReference(value) {
  const text = String(value || "").trim().toLocaleLowerCase();
  return {
    text,
    digits: text.replace(/\D/g, ""),
  };
}

export function getCallListeningRule(system, call, listeningTeams = []) {
  const teams = Array.isArray(listeningTeams) ? listeningTeams : [];
  const callReferences = (system === "3cx"
    ? [
      call.SourceExtension, call.DestinationExtension, call.SourceDn, call.DestinationDn,
      call.SourceDisplayName, call.DestinationDisplayName,
    ]
    : [call.agent, call.agent_name, call.agent_id, call.agentid, call.extension])
    .map(normalizedReference)
    .filter((reference) => reference.text || reference.digits);
  const matches = teams.filter((team) => (Array.isArray(team.employees) ? team.employees : []).some((employee) => {
    const teamReference = system === "3cx" ? employee.code3cx : employee.awfarCode;
    const employeeReferences = [teamReference, employee.name]
      .map(normalizedReference)
      .filter((reference) => reference.text || reference.digits);
    return employeeReferences.some((employeeReference) => callReferences.some((callReference) => (
      employeeReference.text === callReference.text
      || (employeeReference.digits.length > 0 && employeeReference.digits === callReference.digits)
    )));
  }));
  const candidates = matches.length ? matches : teams;
  const selected = candidates.reduce((highest, team) => (
    !highest || Number(team.minimumListeningTalkTimeSeconds) > Number(highest.minimumListeningTalkTimeSeconds || 0)
      ? team
      : highest
  ), null);
  const minimumSeconds = Math.max(0, Number(selected?.minimumListeningTalkTimeSeconds) || 0);
  return {
    teamId: matches.length && selected ? String(selected.id || "") : "",
    minimumSeconds,
  };
}

export function isCallBelowListeningMinimum(system, call, listeningTeams = []) {
  const rule = getCallListeningRule(system, call, listeningTeams);
  const durationSeconds = getCallDurationSeconds(system, call);
  return {
    ...rule,
    durationSeconds,
    belowMinimum: rule.minimumSeconds > 0
      && (durationSeconds === null || durationSeconds < rule.minimumSeconds),
  };
}
