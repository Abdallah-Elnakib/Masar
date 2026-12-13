import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import NoSeekAudioPlayer from "./NoSeekAudioPlayer.jsx";
import {
  ArrowLeft,
  BadgeCheck,
  CalendarDays,
  Check,
  CircleAlert,
  ClipboardCheck,
  ClipboardList,
  Clock3,
  FilePlus2,
  FileText,
  Headphones,
  Mail,
  Pencil,
  Plus,
  Save,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from "lucide-react";

function monthLabel(month) {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Date(year, monthNumber - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
}

function numberLabel(value) {
  return Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
}

function newQuestion() {
  return { id: crypto.randomUUID(), label: "", type: "single", required: true, scored: true, options: ["Choice 1", "Choice 2"], optionScores: [0, 0] };
}

function emptyForm() {
  return { name: "", questions: [newQuestion()] };
}

export function calculateFormScore(form, answers) {
  let earnedPoints = 0;
  let maximumPoints = 0;

  for (const question of form.questions) {
    if (!question.scored || !["single", "multi"].includes(question.type)) continue;
    const optionScores = question.options.map((_, index) => Number(question.optionScores?.[index] || 0));
    const selected = question.type === "multi"
      ? (Array.isArray(answers[question.id]) ? answers[question.id] : [])
      : [answers[question.id]];
    if (selected.length === 0 || (question.type === "single" && !String(selected[0] || "").trim())) continue;
    maximumPoints += question.type === "single"
      ? Math.max(...optionScores)
      : optionScores.reduce((total, points) => total + points, 0);
    earnedPoints += question.options.reduce(
      (total, option, index) => total + (selected.includes(option) ? optionScores[index] : 0),
      0,
    );
  }

  return {
    earnedPoints,
    maximumPoints,
    score: maximumPoints > 0 ? Math.round((earnedPoints / maximumPoints) * 10000) / 100 : null,
  };
}

function normalizeQuestionLabel(label) {
  return String(label || "").trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
}

function isCallDateQuestion(question) {
  const label = normalizeQuestionLabel(question.label);
  return label === "call date" || label.includes("call date");
}

function isCallReferenceQuestion(question) {
  const label = normalizeQuestionLabel(question.label);
  return label === "call reference" || label.includes("call reference");
}

function isPhoneNumberQuestion(question) {
  const label = normalizeQuestionLabel(question.label);
  return label === "phone number" || label.includes("phone number") || label === "phone" || label.includes("caller number") || label.includes("customer number");
}

function pickPhoneNumber(call, employee) {
  if (!call) return "";
  if (call.callerid) return String(call.callerid).trim();
  const agentCode = String(employee?.code3cx || "").trim();
  const source = String(call.SourceCallerId || "").trim();
  const destination = String(call.DestinationCallerId || "").trim();
  const direction = String(call.Direction || "").toLowerCase();

  if (agentCode && source && source.includes(agentCode) && destination) return destination;
  if (agentCode && destination && destination.includes(agentCode) && source) return source;
  if (direction === "outbound") return destination || source;
  if (direction === "inbound") return source || destination;
  return destination || source;
}

function toDateInputValue(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function formatCallDateTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function buildCallReference(call) {
  if (!call) return "";
  const id = String(call.CallHistoryId || call.SrcRecId || call.uniqueid || "").trim();
  if (id) return id.slice(0, 160);
  const from = call.SourceCallerId || call.SourceDisplayName || call.callerid || "Unknown";
  const to = call.DestinationDisplayName || call.DestinationCallerId || call.agent_name || "Unknown";
  const when = formatCallDateTime(call.StartTime || call.datetime);
  return `${when} · ${from} → ${to}`.slice(0, 160);
}

function callDateValue(question, call) {
  if (!call?.StartTime) return "";
  if (question.type === "date") return toDateInputValue(call.StartTime);
  return formatCallDateTime(call.StartTime);
}

function autoFillCallAnswers(form, selectedCall, current, employee) {
  if (!form?.questions?.length || !selectedCall) return current;
  let changed = false;
  const next = { ...current };
  for (const question of form.questions) {
    const existing = next[question.id];
    const filled = question.type === "multi" ? Array.isArray(existing) && existing.length > 0 : typeof existing === "string" && existing.trim().length > 0;
    if (filled) continue;
    if (isCallDateQuestion(question)) {
      const value = callDateValue(question, selectedCall);
      if (value) {
        next[question.id] = value;
        changed = true;
      }
    } else if (isCallReferenceQuestion(question)) {
      const value = buildCallReference(selectedCall);
      if (value) {
        next[question.id] = value;
        changed = true;
      }
    } else if (isPhoneNumberQuestion(question)) {
      const value = pickPhoneNumber(selectedCall, employee);
      if (value) {
        next[question.id] = value;
        changed = true;
      }
    }
  }
  return changed ? next : current;
}

function QuestionEditor({ question, index, onChange, onRemove }) {
  const usesOptions = question.type === "single" || question.type === "multi";

  function updateOption(optionIndex, value) {
    onChange({ ...question, options: question.options.map((option, currentIndex) => currentIndex === optionIndex ? value : option) });
  }

  function updateOptionScore(optionIndex, value) {
    onChange({ ...question, optionScores: question.options.map((_, currentIndex) => currentIndex === optionIndex ? Number(value) : Number(question.optionScores?.[currentIndex] || 0)) });
  }

  function changeType(type) {
    const hasOptions = type === "single" || type === "multi";
    const options = hasOptions ? (question.options?.length >= 2 ? question.options : ["Choice 1", "Choice 2"]) : [];
    onChange({
      ...question,
      type,
      scored: hasOptions,
      options,
      optionScores: hasOptions ? options.map((_, optionIndex) => Number(question.optionScores?.[optionIndex] || 0)) : [],
    });
  }

  return <article className="quality-question-editor">
    <header className="quality-question-editor-heading"><span className="quality-question-index">{String(index + 1).padStart(2, "0")}</span><strong>Question {index + 1}</strong><button className="quality-workflow-icon-button remove" type="button" onClick={onRemove} aria-label={`Remove question ${index + 1}`} title="Remove question"><X size={16} /></button></header>
    <div className="quality-question-fields">
      <label className="quality-workflow-field question-label-field"><span>Question text</span><input value={question.label} onChange={(event) => onChange({ ...question, label: event.target.value })} maxLength={500} placeholder="Enter your question" required /></label>
      <label className="quality-workflow-field"><span>Answer type</span><select value={question.type} onChange={(event) => changeType(event.target.value)}><option value="single">Single choice</option><option value="multi">Multiple choice</option><option value="date">Date</option><option value="text">Text answer</option></select></label>
    </div>
    {usesOptions && <div className="quality-form-options"><div className="quality-options-heading"><span>Answer choices</span><small>One choice per field</small></div>{question.options.map((option, optionIndex) => <div className={`quality-option-row ${question.scored ? "with-score" : ""}`} key={`${question.id}-${optionIndex}`}><span className={`quality-option-marker ${question.type}`} /> <input value={option} onChange={(event) => updateOption(optionIndex, event.target.value)} maxLength={200} aria-label={`Choice ${optionIndex + 1}`} placeholder={`Choice ${optionIndex + 1}`} required />{question.scored && <label className="quality-option-score"><span>Points</span><input type="number" min="0" max="1000000" step="any" value={question.optionScores?.[optionIndex] ?? 0} onChange={(event) => updateOptionScore(optionIndex, event.target.value)} aria-label={`Points for choice ${optionIndex + 1}`} required /></label>}<button type="button" className="quality-workflow-icon-button remove" onClick={() => onChange({ ...question, options: question.options.filter((_, currentIndex) => currentIndex !== optionIndex), optionScores: question.optionScores.filter((_, currentIndex) => currentIndex !== optionIndex) })} disabled={question.options.length <= 2} title="Remove choice" aria-label={`Remove choice ${optionIndex + 1}`}><X size={14} /></button></div>)}<button type="button" className="quality-add-choice" onClick={() => onChange({ ...question, options: [...question.options, ""], optionScores: [...(question.optionScores || []), 0] })}><Plus size={14} /> Add choice</button></div>}
    {usesOptions ? <label className="quality-question-required"><input type="checkbox" checked={question.scored !== false} onChange={(event) => onChange({ ...question, scored: event.target.checked })} /><span className="quality-required-check"><Check size={12} /></span><span>Include this question in the score</span></label> : <p className="quality-question-info">Information only; this answer is not included in the score.</p>}
    <label className="quality-question-required"><input type="checkbox" checked={question.required !== false} onChange={(event) => onChange({ ...question, required: event.target.checked })} /><span className="quality-required-check"><Check size={12} /></span><span>Answer required</span></label>
  </article>;
}

function FormBuilder({ form, teams, assignedTeams, saving, error, onBack, onSave, evaluationType = "call" }) {
  const availableTeamIds = new Set(teams.map((team) => team.id));
  const [draft, setDraft] = useState(() => form ? { ...form, teamIds: (form.teamIds || []).filter((id) => availableTeamIds.has(id)), questions: form.questions.map((question) => ({ ...question, options: question.options || [], optionScores: question.options?.map((_, index) => Number(question.optionScores?.[index] || 0)) || [], scored: question.type === "single" || question.type === "multi" ? question.scored !== false : false })) } : { ...emptyForm(), teamIds: [] });
  const maximumPoints = draft.questions.reduce((total, question) => {
    if (!question.scored || !["single", "multi"].includes(question.type)) return total;
    const points = question.options.map((_, index) => Number(question.optionScores?.[index] || 0));
    return total + (question.type === "single" ? Math.max(...points) : points.reduce((sum, value) => sum + value, 0));
  }, 0);

  function updateQuestion(id, next) {
    setDraft((current) => ({ ...current, questions: current.questions.map((question) => question.id === id ? next : question) }));
  }

  return <form className="quality-form-builder" onSubmit={(event) => { event.preventDefault(); onSave(draft); }}>
    <div className="quality-workflow-topline"><button className="quality-workflow-back" type="button" onClick={onBack}><ArrowLeft size={16} /> Forms</button><span className="quality-eyebrow">FORM BUILDER</span></div>
    <header className="quality-workflow-title"><span className="quality-workflow-title-icon"><FilePlus2 size={21} /></span><div><h2>{form ? "Edit evaluation form" : "Create evaluation form"}</h2><p>Build a reusable question set for {evaluationType} evaluations.</p></div></header>
    {error && <div className="quality-workflow-error" role="alert"><CircleAlert size={16} />{error}</div>}

    <section className="quality-workflow-section">
      <header className="quality-workflow-section-heading"><span className="quality-workflow-step">01</span><div><span className="quality-eyebrow">FORM DETAILS</span><h3>Name your form</h3></div></header>
      <label className="quality-workflow-field"><span>Form name</span><input autoFocus value={draft.name} onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))} maxLength={120} placeholder="e.g. Customer Support Call Review" required /></label>
      <fieldset className="quality-form-team-assignment"><legend>Teams using this form</legend><p>Each team can have only one active evaluation form. Evaluators will get the form assigned to the employee's team automatically.</p>{teams.length ? teams.map((team) => {
        const selected = draft.teamIds.includes(team.id);
        const assignedToOtherForm = assignedTeams.has(team.id) && !selected;
        return <label className={`quality-form-team-option ${assignedToOtherForm ? "assigned" : ""}`} key={team.id}><input type="checkbox" checked={selected} disabled={assignedToOtherForm} onChange={(event) => setDraft((current) => ({ ...current, teamIds: event.target.checked ? [...current.teamIds, team.id] : current.teamIds.filter((id) => id !== team.id) }))} /><span>{team.name}</span>{assignedToOtherForm && <small>Assigned to another form</small>}</label>;
      }) : <p>No teams are available. Create a team before assigning this form.</p>}</fieldset>
      {!draft.teamIds.length && teams.length > 0 && <p className="quality-question-info" role="alert">Select at least one team before saving. A team can be assigned to only one active form.</p>}
    </section>

    <section className="quality-workflow-section">
      <header className="quality-workflow-section-heading"><span className="quality-workflow-step">02</span><div><span className="quality-eyebrow">QUESTIONS</span><h3>Build your questions</h3><p>Add any number of questions in the order you want them answered. Single-choice questions use the selected option's points; multiple-choice questions add the selected options' points.</p></div></header>
      <div className="quality-question-list">{draft.questions.map((question, index) => <QuestionEditor key={question.id} question={question} index={index} onChange={(next) => updateQuestion(question.id, next)} onRemove={() => setDraft((current) => ({ ...current, questions: current.questions.filter((item) => item.id !== question.id) }))} />)}</div>
      <button className="quality-add-question" type="button" onClick={() => setDraft((current) => ({ ...current, questions: [...current.questions, newQuestion()] }))}><Plus size={16} /> Add question</button>
      <p className="quality-form-points-total">Maximum possible points: <strong>{numberLabel(maximumPoints)}</strong></p>
      {maximumPoints <= 0 && <p className="quality-question-info" role="alert">Assign points to at least one choice before saving this form.</p>}
    </section>

    <section className="quality-workflow-section quality-score-section">
      <header className="quality-workflow-section-heading"><span className="quality-workflow-step">03</span><div><span className="quality-eyebrow">ALWAYS INCLUDED</span><h3>Feedback & score</h3><p>Each evaluation includes written feedback. The score is calculated from scored answers and normalized to 100; date, text, and unscored questions are excluded.</p></div></header>
      <div className="quality-automatic-items"><span><FileText size={17} /><b>{evaluationType === "chat" ? "Chat feedback" : "Call feedback"}</b><small>Required written notes</small></span><span><BadgeCheck size={17} /><b>Quality score</b><small>Calculated from scored answers</small></span></div>
    </section>

    <footer className="quality-workflow-actions"><button className="quality-workflow-cancel" type="button" onClick={onBack}>Cancel</button><button className="quality-workflow-save" type="submit" disabled={saving || !draft.teamIds.length || !draft.questions.length || maximumPoints <= 0}>{saving ? "Saving..." : <><Save size={16} /> {form ? "Save changes" : "Save form"}</>}</button></footer>
  </form>;
}

export function QualityFormsLibrary({ onBack, canManageForms = false, evaluationType = "call" }) {
  const [forms, setForms] = useState([]);
  const [teams, setTeams] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [mode, setMode] = useState("list");
  const [editingForm, setEditingForm] = useState(null);

  const loadForms = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = evaluationType === "chat"
        ? await window.qaDesk.chatEvaluation.formList()
        : await window.qaDesk.qualityEvaluation.formList();
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setForms(result.forms);
      setTeams(result.teams || []);
    } catch {
      setError("Forms could not be loaded. Check the database connection.");
    } finally {
      setLoading(false);
    }
  }, [evaluationType]);

  useEffect(() => { void loadForms(); }, [loadForms]);

  async function saveForm(draft) {
    setSaving(true);
    setError("");
    try {
      const result = evaluationType === "chat"
        ? await window.qaDesk.chatEvaluation.formSave(draft)
        : await window.qaDesk.qualityEvaluation.formSave(draft);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setMode("list");
      setEditingForm(null);
      await loadForms();
    } catch {
      setError("Form could not be saved. Check the database connection.");
    } finally {
      setSaving(false);
    }
  }

  async function deleteForm(form) {
    if (!window.confirm(`Delete "${form.name}" from the active form library? Existing evaluations and saved form snapshots will be retained.`)) return;
    setSaving(true);
    setError("");
    try {
      const result = evaluationType === "chat"
        ? await window.qaDesk.chatEvaluation.formDelete(form.id)
        : await window.qaDesk.qualityEvaluation.formDelete(form.id);
      if (!result.ok) { setError(result.message); return; }
      setForms((current) => current.filter((item) => item.id !== form.id));
    } catch {
      setError("Form could not be deleted. Check the database connection.");
    } finally {
      setSaving(false);
    }
  }

  if (mode === "builder" && canManageForms) {
    const assignedTeams = new Set(forms.flatMap((item) => item.id === editingForm?.id ? [] : item.teamIds || []));
    return <FormBuilder form={editingForm} teams={teams} assignedTeams={assignedTeams} saving={saving} error={error} onBack={() => { setMode("list"); setError(""); }} onSave={saveForm} evaluationType={evaluationType} />;
  }

  return <section className="quality-forms-page">
    <div className="quality-workflow-topline"><button className="quality-workflow-back" type="button" onClick={onBack}><ArrowLeft size={16} /> {evaluationType === "chat" ? "Chat evaluation" : "Quality evaluation"}</button><span className="quality-eyebrow">FORM LIBRARY</span></div>
    <header className="quality-forms-heading"><div><span className="quality-workflow-title-icon"><ClipboardList size={21} /></span><div><h2>{evaluationType === "chat" ? "Chat evaluation forms" : "Evaluation forms"}</h2><p>Forms are reused across monthly {evaluationType} evaluations. Saved answers retain a snapshot of the form.</p></div></div>{canManageForms && <button className="quality-workflow-save" type="button" onClick={() => { setEditingForm(null); setError(""); setMode("builder"); }}><Plus size={16} /> New form</button>}</header>
    {error && <div className="quality-workflow-error" role="alert"><CircleAlert size={16} />{error}</div>}
    {loading ? <div className="quality-empty-state"><span className="quality-spinner" /><p>Loading forms...</p></div> : forms.length === 0 ? <div className="quality-empty-state"><span className="quality-empty-icon"><ClipboardList size={24} /></span><h3>No evaluation forms yet</h3><p>{canManageForms ? "Create a form with scored choice questions. Date and text questions are informational only." : "No saved evaluation forms are available yet."}</p>{canManageForms && <button className="quality-workflow-save" type="button" onClick={() => { setEditingForm(null); setMode("builder"); }}><Plus size={16} /> Create first form</button>}</div> : <div className="quality-form-list">{forms.map((form) => <article className="quality-form-list-card" key={form.id}><span className="quality-form-list-icon"><ClipboardCheck size={20} /></span><div><h3>{form.name}</h3><p>{form.teamNames?.length ? `Teams: ${Array.isArray(form.teamNames) ? form.teamNames.join(", ") : ""}` : "No teams assigned"} · Score calculated from answers</p></div>{canManageForms && <div className="quality-form-list-actions"><button className="quality-form-edit" type="button" disabled={saving} onClick={() => { setEditingForm(form); setError(""); setMode("builder"); }}><Pencil size={15} /> Edit</button><button className="quality-form-delete" type="button" disabled={saving} onClick={() => void deleteForm(form)} aria-label={`Delete ${form.name}`} title={`Delete ${form.name}`}><Trash2 size={15} /> Delete</button></div>}</article>)}</div>}
  </section>;
}

function displayAnswer(question, answer) {
  if (Array.isArray(answer)) return answer.join(", ") || "—";
  return String(answer || "—");
}

function SavedEvaluationReview({ evaluation, employee, month, onBack, onResendEmail, resendingEmail, error, emailNotice }) {
  const snapshot = evaluation.formSnapshot;
  return <section className="quality-review-page">
    <div className="quality-workflow-topline"><button className="quality-workflow-back" type="button" onClick={onBack}><ArrowLeft size={16} /> Call evaluations</button><span className="quality-eyebrow">SAVED CALL REVIEW</span></div>
    <header className="quality-review-heading"><span className="quality-review-icon"><ShieldCheck size={22} /></span><div><h2>{employee.fullName}</h2><p>{employee.teamName} · Call {evaluation.callIndex} · {monthLabel(month)}</p></div><button className="quality-workflow-save" type="button" onClick={onResendEmail} disabled={resendingEmail}><Mail size={15} /> {resendingEmail ? "Sending..." : "Resend email"}</button></header>
    {error && <div className="quality-workflow-error" role="alert"><CircleAlert size={16} />{error}</div>}
    {emailNotice && <div className={`quality-email-status ${emailNotice.state}`} role="status"><Mail size={16} /><span>{emailNotice.message}</span></div>}
    <section className="quality-review-result"><div><span>Quality score</span><strong>{numberLabel(evaluation.score)}<small> / 100</small></strong></div><div><span>Call reference</span><strong>{evaluation.callReference || `Call ${evaluation.callIndex}`}</strong></div><div><span>Evaluation type</span><strong>{evaluation.isCritical ? `Critical call · ${evaluation.criticalType}` : snapshot?.name || "Direct evaluation"}</strong></div>{evaluation.callNumber && <div><span>Phone number</span><strong>{evaluation.callNumber}</strong></div>}</section>
    {!evaluation.isCritical && snapshot?.questions?.length > 0 && <section className="quality-review-form"><h3>{snapshot.name}</h3>{snapshot.questions.map((question, index) => <article className="quality-answer-row" key={question.id}><span>Question {index + 1}</span><strong>{question.label}</strong><p>{displayAnswer(question, evaluation.answers?.[question.id])}</p></article>)}</section>}
    <section className="quality-review-form direct-review-feedback"><h3>{evaluation.isCritical ? `Critical feedback · ${evaluation.criticalType}` : "Call feedback"}</h3><p>{evaluation.feedback}</p></section>
  </section>;
}

export function EvaluationRunner({ employee, month, callIndex, forms, savedCc, criticalTypes = [], canManageCriticalTypes = false, onSaveCriticalTypes, loading, saving, error, onBack, onSave, evaluation, readOnly = false, selectedCall, audioUrl }) {
  const [answers, setAnswers] = useState(() => autoFillCallAnswers(forms[0], selectedCall, evaluation?.answers || {}, employee));
  const [feedback, setFeedback] = useState(evaluation?.feedback || "");
  const [callReference, setCallReference] = useState(evaluation?.callReference || buildCallReference(selectedCall));
  const [cc, setCc] = useState(Array.isArray(savedCc) ? savedCc.join(", ") : "");
  const [rememberCc, setRememberCc] = useState(Array.isArray(savedCc) && savedCc.length > 0);
  const [hasPlayedFully, setHasPlayedFully] = useState(!audioUrl);
  const [criticalDialogOpen, setCriticalDialogOpen] = useState(false);
  const [criticalType, setCriticalType] = useState("");
  const [criticalFeedback, setCriticalFeedback] = useState("");
  const [criticalError, setCriticalError] = useState("");
  const [managingCriticalTypes, setManagingCriticalTypes] = useState(false);
  const [criticalTypesDraft, setCriticalTypesDraft] = useState([]);
  const [savingCriticalTypes, setSavingCriticalTypes] = useState(false);
  const form = forms[0];
  const scoreResult = form ? calculateFormScore(form, answers) : { earnedPoints: 0, maximumPoints: 0, score: null };
  const answersComplete = Boolean(form) && form.questions.every((question) => {
    if (!question.required) return true;
    const answer = answers[question.id];
    return question.type === "multi"
      ? Array.isArray(answer) && answer.length > 0
      : typeof answer === "string" && answer.trim().length > 0;
  });
  const validScore = scoreResult.score !== null;
  const mustFinishCall = Boolean(audioUrl) && !evaluation && !readOnly;
  const canSubmit = !saving && !loading && Boolean(form) && answersComplete && Boolean(feedback.trim()) && validScore && (!mustFinishCall || hasPlayedFully);

  useEffect(() => {
    setHasPlayedFully(!audioUrl);
  }, [audioUrl]);

  useEffect(() => {
    setAnswers((current) => autoFillCallAnswers(form, selectedCall, current, employee));
    setCallReference((current) => current || buildCallReference(selectedCall));
  }, [form, selectedCall, employee]);

  function updateAnswer(questionId, answer) {
    setAnswers((current) => ({ ...current, [questionId]: answer }));
  }

  function handleSubmit(event) {
    event.preventDefault();
    if (!canSubmit) return;
    onSave({ employeeId: employee.id, month, callIndex, answers, feedback, score: scoreResult.score, callReference, talkingDurationSeconds: selectedCall?.talkingDurationSeconds ?? null, cc, rememberCc });
  }

  function handleCriticalSubmit() {
    const selectedType = criticalTypes.find((type) => type.id === criticalType);
    if (!selectedType) {
      setCriticalError("Choose a critical call type.");
      return;
    }
    if (!criticalFeedback.trim()) {
      setCriticalError("Enter feedback for this critical call.");
      return;
    }
    if (mustFinishCall && !hasPlayedFully) {
      setCriticalError("Listen to the full call before saving the critical evaluation.");
      return;
    }
    setCriticalError("");
    onSave({
      employeeId: employee.id,
      month,
      callIndex,
      answers: {},
      feedback: criticalFeedback.trim(),
      score: 0,
      callReference,
      callNumber: pickPhoneNumber(selectedCall, employee),
      talkingDurationSeconds: selectedCall?.talkingDurationSeconds ?? null,
      isCritical: true,
      criticalCategory: criticalType,
      criticalType: selectedType.label,
      cc,
      rememberCc,
    });
  }

  async function saveCriticalTypes() {
    setSavingCriticalTypes(true);
    setCriticalError("");
    try {
      const result = await onSaveCriticalTypes(criticalTypesDraft);
      if (!result?.ok) {
        setCriticalError(result?.message || "Critical call types could not be saved.");
        return;
      }
      setCriticalType("");
      setManagingCriticalTypes(false);
    } catch (saveError) {
      setCriticalError(saveError.message || "Critical call types could not be saved.");
    } finally {
      setSavingCriticalTypes(false);
    }
  }

  return <form className="quality-runner" onSubmit={handleSubmit}>
    <div className="quality-workflow-topline"><button className="quality-workflow-back" type="button" onClick={onBack}><ArrowLeft size={16} /> Call evaluations</button><span className="quality-eyebrow">CALL {callIndex} OF MONTHLY TARGET{readOnly && " (Read Only)"}</span></div>
    <header className="quality-runner-heading"><span className="quality-workflow-title-icon"><Headphones size={21} /></span><div><h2>{readOnly ? "View evaluation" : "Evaluate call"} {callIndex}</h2><p>{employee.fullName} · {employee.teamName} · {monthLabel(month)}</p><div className="quality-queue-identifiers"><span><b>AWFAR</b> {employee.awfarCode || "Not assigned"}</span><span><b>3CX</b> {employee.code3cx || "Not assigned"}</span></div></div></header>
    {error && <div className="quality-workflow-error" role="alert"><CircleAlert size={16} />{error}</div>}

    {selectedCall && audioUrl && (
      <div className="quality-audio-player-section">
        <div className="audio-player-container">
          <NoSeekAudioPlayer src={audioUrl} onEnded={() => setHasPlayedFully(true)} />
          {mustFinishCall && (
            <div className={`audio-status ${hasPlayedFully ? "success" : "warning"}`}>
              {hasPlayedFully ? "Full call listened. You can save the evaluation." : "Listen to the full call before saving the evaluation and sending the email."}
            </div>
          )}
          <div className="audio-info-display">
            <div className="audio-info-item">
              <span className="audio-label">From:</span>
              <span className="audio-value">{selectedCall.callerid || selectedCall.SourceCallerId || "Unknown"}</span>
            </div>
            <div className="audio-info-item">
              <span className="audio-label">To:</span>
              <span className="audio-value">{selectedCall.agent_name || selectedCall.agent || selectedCall.DestinationDisplayName || "Unknown"}</span>
            </div>
          </div>
        </div>
      </div>
    )}
    {!forms.length ? <div className="quality-empty-state"><span className="quality-empty-icon"><ClipboardList size={24} /></span><h3>No forms available</h3><p>Create a Quality Evaluation form before evaluating a call.</p><button className="quality-workflow-back" type="button" onClick={onBack}>Back to calls</button></div> : <>
      <section className="quality-runner-section"><div className="quality-assigned-form"><span>Assigned evaluation form</span><strong>{form?.name || "No form assigned"}</strong><small>Selected automatically for {employee.teamName}</small></div><label className="quality-workflow-field"><span>Call reference <small>Filled from the selected call</small></span><input value={callReference} onChange={(event) => setCallReference(event.target.value)} maxLength={160} placeholder="Call ID or reference" disabled={readOnly} /></label><div className="quality-workflow-field quality-cc-field"><label htmlFor="quality-cc-recipients"><span><Mail size={14} /> CC recipients <small>Optional · separate with commas</small></span></label><input id="quality-cc-recipients" value={cc} onChange={(event) => setCc(event.target.value)} maxLength={1000} placeholder="quality@company.com, manager@company.com" disabled={readOnly} /><label className="quality-cc-remember"><input type="checkbox" checked={rememberCc} onChange={(event) => setRememberCc(event.target.checked)} disabled={readOnly} /><span>Remember this CC for my account only</span></label></div>{!readOnly && <button className="quality-critical-trigger" type="button" onClick={() => { setCriticalError(""); setCriticalDialogOpen(true); }} disabled={saving || loading || (mustFinishCall && !hasPlayedFully)}><CircleAlert size={16} /> Critical Call</button>}</section>
      {form && <section className="quality-runner-section"><header className="quality-runner-section-heading"><div><span className="quality-eyebrow">{form.name}</span><h3>Call questions</h3></div><span>{form.questions.length} questions</span></header><div className="quality-runner-questions">{form.questions.map((question, index) => <article className="quality-runner-question" key={question.id}><label className="quality-runner-question-title">{index + 1}. {question.label}{question.required && <b> *</b>}</label>{question.type === "single" ? <div className="quality-answer-options">{question.options.map((option) => <label className="quality-answer-option" key={option}><input type="radio" name={question.id} checked={answers[question.id] === option} onChange={() => updateAnswer(question.id, option)} required={question.required} /><span>{option}</span>{question.scored && <small>{numberLabel(question.optionScores?.[question.options.indexOf(option)] || 0)} pts</small>}</label>)}</div> : question.type === "multi" ? <div className="quality-answer-options">{question.options.map((option, optionIndex) => { const selected = Array.isArray(answers[question.id]) ? answers[question.id] : []; return <label className="quality-answer-option" key={option}><input type="checkbox" checked={selected.includes(option)} onChange={(event) => updateAnswer(question.id, event.target.checked ? [...selected, option] : selected.filter((item) => item !== option))} /><span>{option}</span>{question.scored && <small>{numberLabel(question.optionScores?.[optionIndex] || 0)} pts</small>}</label>; })}</div> : question.type === "date" ? <input className="quality-answer-input" type="date" value={answers[question.id] || ""} onChange={(event) => updateAnswer(question.id, event.target.value)} required={question.required} /> : <textarea className="quality-answer-input quality-answer-text" value={answers[question.id] || ""} onChange={(event) => updateAnswer(question.id, event.target.value)} maxLength={5000} rows={3} required={question.required} placeholder="Type the answer" />}</article>)}</div></section>}
      <section className="quality-runner-section quality-final-section"><header className="quality-runner-section-heading"><span className="quality-workflow-title-icon"><BadgeCheck size={19} /></span><div><span className="quality-eyebrow">AUTOMATIC FORM ENDING</span><h3>Feedback & score</h3><p>Required for every saved call evaluation. Text and date answers are informational only.</p></div></header><label className="quality-workflow-field"><span>Call feedback</span><textarea className="quality-answer-input quality-answer-text" value={feedback} onChange={(event) => setFeedback(event.target.value)} maxLength={10000} rows={4} placeholder="Write clear, constructive feedback for this call" required disabled={readOnly} /></label><div className="quality-calculated-score"><span>Calculated quality score</span><strong>{validScore ? `${numberLabel(scoreResult.score)} / 100` : "No scored choices configured"}</strong><small>{validScore ? `${numberLabel(scoreResult.earnedPoints)} of ${numberLabel(scoreResult.maximumPoints)} available points` : "Ask an administrator to configure scoring for this form."}</small></div></section>
      <footer className="quality-workflow-actions">{mustFinishCall && !hasPlayedFully && <span className="quality-email-edit-note"><Headphones size={14} /> Finish listening to the call before saving and sending the email.</span>}{evaluation && <span className="quality-email-edit-note"><Mail size={14} /> Saving changes will resend the evaluation email.</span>}<button className="quality-workflow-cancel" type="button" onClick={onBack}>Cancel</button><button className="quality-workflow-save" type="submit" disabled={!canSubmit}>{saving ? "Saving..." : <><Save size={16} /> {evaluation ? "Save changes & resend email" : "Save evaluation"}</>}</button></footer>
    </>}
    {criticalDialogOpen && createPortal(<div className="quality-critical-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setCriticalDialogOpen(false); }}>
      <section className="quality-critical-dialog" role="dialog" aria-modal="true" aria-labelledby="quality-critical-title" onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }}>
        <header><span><CircleAlert size={20} /></span><div><h2 id="quality-critical-title">Critical call</h2><p>This call will be saved with a 0% score and sent as a critical alert.</p></div><button type="button" aria-label="Close critical call dialog" onClick={() => setCriticalDialogOpen(false)} disabled={saving}><X size={18} /></button></header>
        <div className="quality-critical-type-heading"><label className="quality-workflow-field"><span>Critical call type</span><select value={criticalType} onChange={(event) => { setCriticalType(event.target.value); setCriticalError(""); }} disabled={saving || managingCriticalTypes}><option value="">Choose a type</option>{criticalTypes.map((type) => <option key={type.id} value={type.id}>{type.label}</option>)}</select></label>{canManageCriticalTypes && !managingCriticalTypes && <button className="quality-critical-manage" type="button" onClick={() => { setCriticalTypesDraft(criticalTypes.map((type) => ({ ...type }))); setManagingCriticalTypes(true); setCriticalError(""); }} disabled={saving}>Manage types</button>}</div>
        {managingCriticalTypes && <section className="quality-critical-types-editor" aria-label="Manage critical call types"><header><strong>Manage critical call types</strong><button className="quality-critical-add-type" type="button" onClick={() => setCriticalTypesDraft((current) => [...current, { id: crypto.randomUUID(), label: "" }])} disabled={savingCriticalTypes}><Plus size={14} /> Add type</button></header>{criticalTypesDraft.map((type) => <div className="quality-critical-type-row" key={type.id}><input aria-label="Critical call type name" value={type.label} onChange={(event) => setCriticalTypesDraft((current) => current.map((item) => item.id === type.id ? { ...item, label: event.target.value } : item))} maxLength={120} placeholder="Enter type name" disabled={savingCriticalTypes} /><button type="button" aria-label={`Delete ${type.label || "critical call type"}`} title="Delete type" onClick={() => setCriticalTypesDraft((current) => current.filter((item) => item.id !== type.id))} disabled={savingCriticalTypes}><Trash2 size={15} /></button></div>)}{criticalTypesDraft.length === 0 && <p>No types yet. Add at least one type to continue.</p>}<footer><button className="quality-workflow-cancel" type="button" onClick={() => setManagingCriticalTypes(false)} disabled={savingCriticalTypes}>Cancel</button><button className="quality-workflow-save" type="button" onClick={() => void saveCriticalTypes()} disabled={savingCriticalTypes || !criticalTypesDraft.length}>{savingCriticalTypes ? "Saving..." : <><Save size={15} /> Save types</>}</button></footer></section>}
        <label className="quality-workflow-field"><span>Feedback</span><textarea value={criticalFeedback} onChange={(event) => { setCriticalFeedback(event.target.value); setCriticalError(""); }} maxLength={10000} rows={4} placeholder="Describe the critical issue" disabled={saving} /></label>
        <label className="quality-workflow-field"><span><Mail size={14} /> CC recipients <small>HR will be added automatically</small></span><input value={cc} onChange={(event) => setCc(event.target.value)} maxLength={1000} placeholder="name@company.com, manager@company.com" disabled={saving} /></label>
        <label className="quality-cc-remember"><input type="checkbox" checked={rememberCc} onChange={(event) => setRememberCc(event.target.checked)} disabled={saving} /><span>Remember this CC for my account only</span></label>
        {criticalError && <div className="quality-workflow-error" role="alert"><CircleAlert size={16} />{criticalError}</div>}
        <footer><button className="quality-workflow-cancel" type="button" onClick={() => setCriticalDialogOpen(false)} disabled={saving}>Cancel</button><button className="quality-critical-submit" type="button" onClick={handleCriticalSubmit} disabled={saving}>{saving ? "Saving..." : "Save critical call · 0%"}</button></footer>
      </section>
    </div>, document.body)}
  </form>;
}

export function EmployeeCallEvaluationFlow({ employee, month, evaluatorId, user, onBack, onBackToCallSelection, onSelectCallSlot, onOpenForms, onEvaluationSaved, readOnly = false, selectedCall, audioUrl, callIndex = 1 }) {
  const [queue, setQueue] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [emailNotice, setEmailNotice] = useState(null);
  const [resendingEmail, setResendingEmail] = useState(false);
  const [mode, setMode] = useState(selectedCall ? "loading-queue" : "list");
  const [activeCallIndex, setActiveCallIndex] = useState(selectedCall ? callIndex : 0);
  const [review, setReview] = useState(null);
  const [editingEvaluation, setEditingEvaluation] = useState(null);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [result, typesResult] = await Promise.all([
        window.qaDesk.qualityEvaluation.callList(employee.id, month),
        window.qaDesk.qualityEvaluation.criticalTypesList(),
      ]);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      if (!typesResult.ok) {
        setError(typesResult.message);
        return;
      }
      setQueue({ ...result, criticalTypes: typesResult.criticalTypes });
    } catch {
      setError("Call evaluation slots could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [employee.id, month]);

  useEffect(() => { void loadQueue(); }, [loadQueue]);

  // When queue is loaded and we have a selected call, switch to evaluate mode immediately
  useEffect(() => {
    if (queue && selectedCall && mode === "loading-queue") {
      setMode("evaluate");
    }
  }, [queue, selectedCall, mode]);

  const evaluations = queue?.evaluations || [];
  const evaluationsByIndex = new Map(evaluations.map((evaluation) => [evaluation.callIndex, evaluation]));
  const pendingCount = Math.max((queue?.targetCount || 0) - evaluations.length, 0);

  async function saveCall(input) {
    setSaving(true);
    setError("");
    try {
      const result = await window.qaDesk.qualityEvaluation.callSave({ ...input, evaluatorId });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      onEvaluationSaved?.({
        employeeId: employee.id,
        evaluatedCalls: result.evaluatedCalls,
        qualityScore: result.qualityScore,
        updatedAt: result.updatedAt,
      });
      setEmailNotice(result.emailStatus || null);
      setMode("list");
      setActiveCallIndex(0);
      setEditingEvaluation(null);
      await loadQueue();
    } catch {
      setError("Call evaluation could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  async function saveCriticalTypes(types) {
    const result = await window.qaDesk.qualityEvaluation.criticalTypesSave(types);
    if (result.ok) {
      setQueue((current) => current ? { ...current, criticalTypes: result.criticalTypes } : current);
    }
    return result;
  }

  function startFormEvaluation(number, evaluation = null) {
    setActiveCallIndex(number);
    setEditingEvaluation(evaluation);
    setError("");
    setMode("evaluate");
  }

  async function resendEvaluationEmail(evaluation) {
    setResendingEmail(true);
    setError("");
    setEmailNotice(null);
    try {
      const result = await window.qaDesk.qualityEvaluation.resendEmail({
        employeeId: employee.id,
        month,
        callIndex: evaluation.callIndex,
      });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setEmailNotice(result.emailStatus || { state: "sent", message: "Evaluation email resent." });
    } catch (sendError) {
      setError(sendError.message || "Evaluation email could not be resent.");
    } finally {
      setResendingEmail(false);
    }
  }

  if (mode === "loading-queue") return <div className="quality-empty-state"><span className="quality-spinner" /><p>Loading evaluation forms...</p></div>;
  if (mode === "evaluate") return <EvaluationRunner employee={employee} month={month} callIndex={activeCallIndex} forms={queue?.forms || []} savedCc={queue?.savedCc || []} criticalTypes={queue?.criticalTypes || []} canManageCriticalTypes={user?.role === "Admin"} onSaveCriticalTypes={saveCriticalTypes} loading={loading} saving={saving} error={error} evaluation={editingEvaluation} readOnly={readOnly} selectedCall={selectedCall} audioUrl={audioUrl} onBack={() => {
    setEditingEvaluation(null);
    setError("");
    if (selectedCall && onBackToCallSelection) onBackToCallSelection();
    else setMode("list");
  }} onSave={saveCall} />;
  if (mode === "review" && review) return <SavedEvaluationReview employee={employee} month={month} evaluation={review} resendingEmail={resendingEmail} error={error} emailNotice={emailNotice} onResendEmail={() => void resendEvaluationEmail(review)} onBack={() => { setMode("list"); setError(""); }} />;

  return <section className="quality-call-queue">
    <div className="quality-workflow-topline"><button className="quality-workflow-back" type="button" onClick={onBack}><ArrowLeft size={16} /> Back to employees</button><span className="quality-eyebrow">MONTHLY CALL QUEUE</span></div>
    <header className="quality-call-queue-heading"><span className="quality-review-icon"><Headphones size={22} /></span><div><h2>{employee.fullName}</h2><p>{employee.teamName} · {employee.employeeType} · {monthLabel(month)}</p><div className="quality-queue-identifiers"><span><b>AWFAR</b> {queue?.employee?.awfarCode || employee.awfarCode || "Not assigned"}</span><span><b>3CX</b> {queue?.employee?.code3cx || employee.code3cx || "Not assigned"}</span></div></div></header>
    {error && <div className="quality-workflow-error" role="alert"><CircleAlert size={16} />{error}</div>}
    {emailNotice && <div className={`quality-email-status ${emailNotice.state}`} role="status"><Mail size={16} /><span>{emailNotice.message}</span></div>}

    {loading ? <div className="quality-empty-state"><span className="quality-spinner" /><p>Loading call evaluation slots...</p></div> : queue && <>
      <div className="quality-queue-stats"><article><span>Required calls</span><strong>{queue.targetCount}</strong></article><article><span>Evaluated</span><strong>{evaluations.length}</strong></article><article><span>Remaining</span><strong>{pendingCount}</strong></article></div>
      {!queue.forms.length && <div className="quality-direct-mode-note"><CircleAlert size={16} /><span>No scored evaluation forms are available. {onOpenForms ? <>Ask an administrator to <button type="button" onClick={onOpenForms}>create or configure a form</button>.</> : "Ask an administrator to create or configure a form."}</span></div>}
      <div className="quality-call-slot-list">{Array.from({ length: queue.targetCount }, (_, index) => {
        const number = index + 1;
        const saved = evaluationsByIndex.get(number);
        return <article className={`quality-call-slot ${saved ? "complete" : "pending"}`} key={number}>
          <span className={`quality-call-slot-icon ${saved ? "complete" : "pending"}`}>{saved ? <Check size={17} /> : <Headphones size={17} />}</span>
          <div className="quality-call-slot-content"><div><h3>Call {String(number).padStart(2, "0")}</h3><span>{saved ? saved.isCritical ? `Critical · ${saved.criticalType}` : saved.formName : "Pending evaluation"}</span></div>{saved && <><p className="quality-slot-feedback">{saved.feedback}</p><div className="quality-slot-meta"><span className="quality-slot-score"><BadgeCheck size={14} />{numberLabel(saved.score)} / 100</span><span>{saved.callReference || "No reference"}</span></div></>}</div>
          <div className="quality-call-slot-actions">{saved ? <button type="button" className="quality-view-evaluation" onClick={() => { setReview(saved); setMode("review"); }}>View evaluation</button> : queue.forms.length > 0 && !readOnly && <button type="button" className="quality-call-start" onClick={() => {
            if (onSelectCallSlot) onSelectCallSlot(number);
            else startFormEvaluation(number);
          }}><Headphones size={14} /> Start evaluation</button>}</div>
        </article>;
      })}</div>
    </>}
  </section>;
}
