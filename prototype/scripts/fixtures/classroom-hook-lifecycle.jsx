import React, { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { useClassroomSession } from "/src/hooks/useClassroomSession.js";
import { useTeacherSession } from "/src/hooks/useTeacherSession.js";

let nextRequestId = 1;
const requests = [];
const pending = new Map();
let latest = null;
let root = null;

function request(type, args = []) {
  const id = nextRequestId;
  nextRequestId += 1;
  const promise = new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
  });
  requests.push({ id, type, args, settled: false });
  return promise;
}

const apiClient = {
  currentClassroom: () => request("current"),
  enterClassroom: (sessionId) => request("enter", [sessionId]),
  submitAttempt: (payload) => request("submit", [payload]),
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
    student: {
      sessionId: student.snapshot?.session?.id ?? null,
      loading: student.loading,
      pending: student.pendingSubmission?.clientSubmissionId ?? null,
    },
    teacher: {
      selectedSessionId: teacher.selectedSession?.id ?? null,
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
  mount(props = {}) {
    if (root) root.unmount();
    document.querySelector("#root").replaceChildren();
    root = createRoot(document.querySelector("#root"));
    render({
      strict: props.strict !== false,
      userId: props.userId ?? 7,
      classId: props.classId ?? 1,
      studentEnabled: props.studentEnabled !== false,
      teacherEnabled: props.teacherEnabled !== false,
    });
  },
  rerender(patch) {
    render({ ...latest.props, ...patch });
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
  reject(id, message) {
    const entry = requests.find((item) => item.id === id);
    if (entry) entry.settled = true;
    const deferred = pending.get(id);
    pending.delete(id);
    deferred?.reject(new Error(message));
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
  startReport(sessionId) {
    latest.teacher.loadReport(sessionId).catch(() => {});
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
};

window.__harnessReady = true;
