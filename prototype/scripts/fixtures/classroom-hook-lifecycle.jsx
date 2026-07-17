import React, { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { useClassroomSession } from "/src/hooks/useClassroomSession.js";
import { useTeacherSession } from "/src/hooks/useTeacherSession.js";

let nextRequestId = 1;
const requests = [];
const pending = new Map();
let latest = null;
let root = null;
let nextRenderRevision = 1;

function request(type, args = []) {
  const id = nextRequestId;
  nextRequestId += 1;
  const promise = new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
  });
  requests.push({ id, type, args, settled: false });
  return promise;
}

function resetHarnessState() {
  if (root) {
    root.unmount();
    root = null;
  }
  document.querySelector("#root").replaceChildren();
  requests.length = 0;
  pending.clear();
  nextRequestId = 1;
  nextRenderRevision = 1;
  latest = null;
  window.localStorage.clear();
  window.__mutationResults = {};
  window.__studentResults = {};
  window.__teacherResults = {};
}

const apiClient = {
  currentClassroom: () => request("current"),
  enterClassroom: (sessionId) => request("enter", [sessionId]),
  submitAttempt: (payload) => request("submit", [payload]),
  teacherCurrentClassroom: (classId) => request("teacher-current", [classId]),
  classroomOverview: (sessionId) => request("overview", [sessionId]),
  classroomReport: (sessionId) => request("report", [sessionId]),
  createClassroomSession: (classId, payload) => request("create", [classId, payload]),
  startClassroomSession: (sessionId) => request("start", [sessionId]),
  pauseClassroomSession: (sessionId) => request("pause", [sessionId]),
  resumeClassroomSession: (sessionId) => request("resume", [sessionId]),
  endClassroomSession: (sessionId) => request("end", [sessionId]),
};

function Harness(props) {
  const student = useClassroomSession({
    userId: props.userId,
    enabled: props.studentEnabled,
    apiClient,
    storage: window.localStorage,
  });
  const teacher = useTeacherSession({
    classId: props.classId,
    enabled: props.teacherEnabled,
    apiClient,
  });
  latest = { student, teacher, props };
  window.__latest = latest;
  return React.createElement("output", { id: "state" }, JSON.stringify({
    revision: props.revision,
    student: {
      sessionId: student.snapshot?.session?.id ?? null,
      loading: student.loading,
      isSubmitting: student.isSubmitting,
      pending: student.pendingSubmission?.clientSubmissionId ?? null,
      submissionErrorCode: student.submissionError?.code ?? null,
    },
    teacher: {
      selectedSessionId: teacher.selectedSession?.id ?? null,
      selectedSessionStatus: teacher.selectedSession?.status ?? null,
      reportId: teacher.report?.id ?? null,
      loading: teacher.loading,
      filters: teacher.filters,
    },
  }));
}

function render(props) {
  const element = React.createElement(Harness, props);
  root.render(props.strict
    ? React.createElement(StrictMode, null, element)
    : element);
}

window.classroomHarness = {
  reset() {
    resetHarnessState();
  },
  mount(props = {}) {
    if (root) root.unmount();
    document.querySelector("#root").replaceChildren();
    root = createRoot(document.querySelector("#root"));
    const revision = nextRenderRevision;
    nextRenderRevision += 1;
    window.__mutationResults = {};
    window.__studentResults = {};
    window.__teacherResults = {};
    render({
      strict: props.strict !== false,
      userId: props.userId ?? 7,
      classId: props.classId ?? 1,
      revision,
      studentEnabled: props.studentEnabled !== false,
      teacherEnabled: props.teacherEnabled !== false,
    });
    return revision;
  },
  rerender(patch) {
    const revision = nextRenderRevision;
    nextRenderRevision += 1;
    render({ ...latest.props, ...patch, revision });
    return revision;
  },
  requests(type) {
    return requests.filter((entry) => (!type || entry.type === type) && !entry.settled);
  },
  resolve(id, value) {
    const entry = requests.find((item) => item.id === id);
    if (entry) entry.settled = true;
    const deferred = pending.get(id);
    pending.delete(id);
    deferred?.resolve(value);
  },
  reject(id, details) {
    const entry = requests.find((item) => item.id === id);
    if (entry) entry.settled = true;
    const deferred = pending.get(id);
    pending.delete(id);
    const error = new Error(typeof details === "string" ? details : details.message);
    if (typeof details === "object") {
      if (details.name) error.name = details.name;
      if (details.code) error.code = details.code;
      if (details.retryable !== undefined) error.retryable = details.retryable;
      if (details.status !== undefined) error.status = details.status;
    }
    deferred?.reject(error);
  },
  state() {
    return JSON.parse(document.querySelector("#state")?.textContent ?? "{}");
  },
  selectTeacher(session) {
    latest.teacher.selectSession(session);
  },
  setFilters(filters) {
    latest.teacher.setFilters(filters);
  },
  startReport(sessionId, label = "report") {
    const promise = latest.teacher.loadReport(sessionId);
    promise.then(
      (value) => { window.__teacherResults[label] = { ok: true, reportId: value?.report?.id ?? null }; },
      (error) => { window.__teacherResults[label] = { ok: false, code: error.code ?? null }; },
    );
    return promise;
  },
  startTeacherRefresh(sessionId, label = "overview") {
    const promise = latest.teacher.refreshOverview(sessionId);
    promise.then(
      (value) => { window.__teacherResults[label] = { ok: true, sessionId: value?.session?.id ?? null }; },
      (error) => { window.__teacherResults[label] = { ok: false, code: error.code ?? null }; },
    );
    return promise;
  },
  startStudentLoad() {
    latest.student.load().catch(() => {});
  },
  startCreate(payload, label) {
    const promise = latest.teacher.createSession(payload);
    window.__mutationResults ??= {};
    promise.then(
      (value) => { window.__mutationResults[label] = { ok: true, sessionId: value.session.id }; },
      (error) => { window.__mutationResults[label] = { ok: false, message: error.message }; },
    );
    return promise;
  },
  compareCreates(firstPayload, secondPayload) {
    const first = this.startCreate(firstPayload, "first");
    const identical = this.startCreate(firstPayload, "identical");
    const distinct = this.startCreate(secondPayload, "distinct");
    window.__mutationPromiseIdentity = first === identical;
    window.__mutationDistinctIdentity = first !== distinct;
  },
  startControl(action, sessionId, label) {
    const method = `${action}Session`;
    const promise = latest.teacher[method](sessionId);
    promise.then(
      (value) => { window.__teacherResults[label] = { ok: true, sessionId: value?.session?.id ?? null }; },
      (error) => { window.__teacherResults[label] = { ok: false, code: error.code ?? null }; },
    );
    return promise;
  },
  startStudentSubmit(payload, label) {
    const promise = latest.student.submit(payload);
    promise.then(
      (value) => { window.__studentResults[label] = { ok: true, marker: value?.marker ?? null }; },
      (error) => {
        window.__studentResults[label] = {
          ok: false,
          code: error.code ?? null,
          retryable: error.retryable ?? null,
        };
      },
    );
    return promise;
  },
  startStudentRetry(label) {
    const promise = latest.student.retryPending();
    promise.then(
      (value) => { window.__studentResults[label] = { ok: true, marker: value?.marker ?? null }; },
      (error) => {
        window.__studentResults[label] = {
          ok: false,
          code: error.code ?? null,
          retryable: error.retryable ?? null,
        };
      },
    );
    return promise;
  },
  compareStudentSubmissions(firstPayload, secondPayload) {
    const first = this.startStudentSubmit(firstPayload, "first");
    const retry = latest.student.retryPending();
    retry.then(
      (value) => { window.__studentResults.retry = { ok: true, marker: value?.marker ?? null }; },
      (error) => { window.__studentResults.retry = { ok: false, code: error.code ?? null }; },
    );
    const distinct = this.startStudentSubmit(secondPayload, "distinct");
    window.__studentRetryPromiseIdentity = first === retry;
    window.__studentDistinctPromiseIdentity = first !== distinct;
  },
};

window.__harnessReady = true;
