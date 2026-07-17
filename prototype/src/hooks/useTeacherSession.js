import { useCallback, useEffect, useRef, useState } from "react";

import { api } from "../apiClient.js";
import {
  createKeyedMutationQueue,
  createLatestRequestGuard,
  createScopeLifecycle,
  scopeTeacherSessionState,
  restoreEffectScope,
  stableMutationKey,
  teacherRequestScopeMatches,
} from "../classroomSessionState.js";

const POLL_INTERVAL_MS = 15_000;
const POLLED_SESSION_STATUSES = new Set(["live", "paused"]);

export function useTeacherSession({ classId, enabled, apiClient = api }) {
  const [selectedSession, setSelectedSession] = useState(null);
  const [overview, setOverview] = useState(null);
  const [report, setReport] = useState(null);
  const [filters, setFilters] = useState({ status: "all", query: "" });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);

  const mountedRef = useRef(false);
  const scopeRef = useRef(0);
  const selectedSessionRef = useRef(null);
  const currentFlightRef = useRef(null);
  const overviewFlightRef = useRef(null);
  const selectedClassIdRef = useRef(null);
  const requestGuardRef = useRef(createLatestRequestGuard());
  const reportRequestGuardRef = useRef(createLatestRequestGuard());
  const mutationFlightCountRef = useRef(0);
  const reportFlightCountRef = useRef(0);
  const operationQueueRef = useRef(createKeyedMutationQueue());
  const scopeLifecycleRef = useRef(createScopeLifecycle());
  const renderScope = scopeLifecycleRef.current.enter([classId, apiClient]);
  const stateScopeTokenRef = useRef(renderScope.token);

  if (renderScope.changed && scopeRef.current !== renderScope.token) {
    scopeRef.current = renderScope.token;
    selectedSessionRef.current = null;
    selectedClassIdRef.current = null;
    currentFlightRef.current = null;
    overviewFlightRef.current = null;
    requestGuardRef.current.invalidate();
    reportRequestGuardRef.current.invalidate();
    reportFlightCountRef.current = 0;
    mutationFlightCountRef.current = 0;
    operationQueueRef.current = createKeyedMutationQueue();
  }

  useEffect(() => {
    mountedRef.current = true;
    restoreEffectScope(scopeRef, renderScope.token, scopeLifecycleRef.current);
    return () => {
      mountedRef.current = false;
      currentFlightRef.current = null;
      overviewFlightRef.current = null;
      scopeRef.current = scopeLifecycleRef.current.invalidate();
      requestGuardRef.current.invalidate();
      reportRequestGuardRef.current.invalidate();
      reportFlightCountRef.current = 0;
    };
  }, [renderScope.token]);

  useEffect(() => {
    stateScopeTokenRef.current = renderScope.token;
    setSelectedSession(null);
    setOverview(null);
    setReport(null);
    setLoading(false);
    setError(null);
    setLastUpdatedAt(null);
  }, [renderScope.token]);

  const commitSelectedSession = useCallback((session) => {
    selectedSessionRef.current = session;
    setSelectedSession(session);
    selectedClassIdRef.current = classId;
  }, [classId]);

  const selectSession = useCallback((session) => {
    if (scopeRef.current !== renderScope.token) return;
    requestGuardRef.current.invalidate();
    reportRequestGuardRef.current.invalidate();
    reportFlightCountRef.current = 0;
    overviewFlightRef.current = null;
    commitSelectedSession(session);
    setOverview(null);
    setReport(null);
    setError(null);
    setLoading(false);
    setLastUpdatedAt(null);
  }, [commitSelectedSession, renderScope.token]);

  const refreshOverview = useCallback((sessionId = selectedSessionRef.current?.id) => {
    const version = renderScope.token;
    if (scopeRef.current !== version || !enabled || !sessionId) return Promise.resolve(null);
    if (mutationFlightCountRef.current > 0) return Promise.resolve(null);
    if (
      overviewFlightRef.current?.version === version
      && overviewFlightRef.current?.sessionId === sessionId
    ) return overviewFlightRef.current.promise;
    const requestToken = requestGuardRef.current.begin();

    if (mountedRef.current) setLoading(true);
    const promise = apiClient.classroomOverview(sessionId)
      .then((result) => {
        if (requestGuardRef.current.isCurrent(requestToken) && mountedRef.current && scopeRef.current === version) {
          setOverview(result);
          setError(null);
          setLastUpdatedAt(result?.updatedAt ?? new Date().toISOString());
          if (result?.session) commitSelectedSession(result.session);
        }
        return result;
      })
      .catch((caught) => {
        if (requestGuardRef.current.isCurrent(requestToken) && mountedRef.current && scopeRef.current === version) setError(caught);
        throw caught;
      })
      .finally(() => {
        if (overviewFlightRef.current?.promise === promise) overviewFlightRef.current = null;
        if (requestGuardRef.current.isCurrent(requestToken) && mountedRef.current && scopeRef.current === version && reportFlightCountRef.current === 0) setLoading(false);
      });
    overviewFlightRef.current = { version, sessionId, promise };
    return promise;
  }, [apiClient, commitSelectedSession, enabled, renderScope.token]);

  const loadCurrent = useCallback(() => {
    const version = renderScope.token;
    if (scopeRef.current !== version || !enabled || !classId) return Promise.resolve(null);
    if (currentFlightRef.current?.version === version) return currentFlightRef.current.promise;
    const requestToken = requestGuardRef.current.begin();
    if (mountedRef.current) setLoading(true);
    const promise = apiClient.teacherCurrentClassroom(classId)
      .then(async (result) => {
        if (!requestGuardRef.current.isCurrent(requestToken) || !mountedRef.current || scopeRef.current !== version) return result;
        const session = result?.session ?? null;
        commitSelectedSession(session);
        setOverview(null);
        setReport(null);
        setError(null);
        setLastUpdatedAt(null);
        if (session?.id) await refreshOverview(session.id);
        return result;
      })
      .catch((caught) => {
        if (requestGuardRef.current.isCurrent(requestToken) && mountedRef.current && scopeRef.current === version) setError(caught);
        throw caught;
      })
      .finally(() => {
        if (currentFlightRef.current?.promise === promise) currentFlightRef.current = null;
        if (requestGuardRef.current.isCurrent(requestToken) && mountedRef.current && scopeRef.current === version) setLoading(false);
      });
    currentFlightRef.current = { version, promise };
    return promise;
  }, [apiClient, classId, commitSelectedSession, enabled, refreshOverview, renderScope.token]);

  useEffect(() => {
    if (!enabled || !classId || selectedSessionRef.current) return undefined;
    void loadCurrent().catch(() => {});
    return undefined;
  }, [classId, enabled, loadCurrent]);

  useEffect(() => {
    const session = selectedSessionRef.current;
    if (
      !enabled
      || !session?.id
      || !POLLED_SESSION_STATUSES.has(session.status)
      || typeof document === "undefined"
      || selectedClassIdRef.current !== classId
    ) return undefined;

    let intervalId = null;
    const stopPolling = () => {
      if (intervalId != null) clearInterval(intervalId);
      intervalId = null;
    };
    const startPolling = () => {
      stopPolling();
      if (document.visibilityState !== "visible") return;
      intervalId = setInterval(() => void refreshOverview(session.id).catch(() => {}), POLL_INTERVAL_MS);
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void refreshOverview(session.id).catch(() => {});
        startPolling();
      } else {
        stopPolling();
      }
    };

    document.addEventListener("visibilitychange", handleVisibility);
    if (document.visibilityState === "visible") void refreshOverview(session.id).catch(() => {});
    startPolling();
    return () => {
      stopPolling();
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [classId, enabled, refreshOverview, selectedSession?.id, selectedSession?.status]);

  const createSessionOnce = useCallback(async (payload, version) => {
    if (!enabled || !classId) throw new Error("请先选择班级");
    if (scopeRef.current !== version) throw new Error("stale teacher class scope");
    mutationFlightCountRef.current += 1;
    const requestToken = requestGuardRef.current.begin();
    if (mountedRef.current) setLoading(true);
    try {
      const result = await apiClient.createClassroomSession(classId, payload);
      if (requestGuardRef.current.isCurrent(requestToken) && mountedRef.current && scopeRef.current === version) {
        commitSelectedSession(result.session);
        setOverview(null);
        setReport(null);
        setError(null);
      }
      return result;
    } catch (caught) {
      if (requestGuardRef.current.isCurrent(requestToken) && mountedRef.current && scopeRef.current === version) setError(caught);
      throw caught;
    } finally {
      if (requestGuardRef.current.isCurrent(requestToken) && mountedRef.current && scopeRef.current === version) setLoading(false);
      if (scopeRef.current === version) mutationFlightCountRef.current = Math.max(0, mutationFlightCountRef.current - 1);
    }
  }, [apiClient, classId, commitSelectedSession, enabled]);

  const createSession = useCallback((payload) => {
    const version = renderScope.token;
    if (scopeRef.current !== version) return Promise.reject(new Error("stale teacher class scope"));
    const key = stableMutationKey({ type: "create", classId, payload });
    return operationQueueRef.current.run(key, () => createSessionOnce(payload, version));
  }, [classId, createSessionOnce, renderScope.token]);

  const controlSessionOnce = useCallback(async (action, sessionId, version) => {
    if (!enabled || !sessionId) throw new Error("请先选择课堂场次");
    if (scopeRef.current !== version) throw new Error("stale teacher session scope");
    const method = `${action}ClassroomSession`;
    mutationFlightCountRef.current += 1;
    const requestToken = requestGuardRef.current.begin();
    if (mountedRef.current) setLoading(true);
    try {
      const result = await apiClient[method](sessionId);
      if (requestGuardRef.current.isCurrent(requestToken) && mountedRef.current && scopeRef.current === version) {
        if (result?.session) commitSelectedSession(result.session);
        if (result?.report) setReport(result.report);
        setError(null);
      }
      return result;
    } catch (caught) {
      if (requestGuardRef.current.isCurrent(requestToken) && mountedRef.current && scopeRef.current === version) setError(caught);
      throw caught;
    } finally {
      if (requestGuardRef.current.isCurrent(requestToken) && mountedRef.current && scopeRef.current === version) setLoading(false);
      if (scopeRef.current === version) mutationFlightCountRef.current = Math.max(0, mutationFlightCountRef.current - 1);
    }
  }, [apiClient, commitSelectedSession, enabled]);

  const controlSession = useCallback((action, sessionId) => {
    const targetSessionId = sessionId ?? selectedSessionRef.current?.id;
    const version = renderScope.token;
    if (scopeRef.current !== version) return Promise.reject(new Error("stale teacher session scope"));
    const key = stableMutationKey({ type: "control", action, sessionId: targetSessionId });
    return operationQueueRef.current.run(key, () => controlSessionOnce(action, targetSessionId, version));
  }, [controlSessionOnce, renderScope.token]);

  const loadReportOnce = useCallback(async (sessionId, version) => {
    const selectedSessionId = selectedSessionRef.current?.id;
    if (
      scopeRef.current !== version
      || !enabled
      || !sessionId
      || Number(sessionId) !== Number(selectedSessionId)
    ) return null;
    reportFlightCountRef.current += 1;
    const requestToken = reportRequestGuardRef.current.begin();
    const expectedScope = {
      classId,
      sessionId,
      selectedSessionId,
    };
    const isCurrent = () => reportRequestGuardRef.current.isCurrent(requestToken)
      && mountedRef.current
      && scopeRef.current === version
      && teacherRequestScopeMatches(expectedScope, {
        classId,
        sessionId,
        selectedSessionId: selectedSessionRef.current?.id ?? null,
      });
    if (mountedRef.current) setLoading(true);
    try {
      const result = await apiClient.classroomReport(sessionId);
      if (isCurrent()) {
        setReport(result.report);
        setError(null);
      }
      return result;
    } catch (caught) {
      if (isCurrent()) setError(caught);
      throw caught;
    } finally {
      if (scopeRef.current === version) reportFlightCountRef.current = Math.max(0, reportFlightCountRef.current - 1);
      if (
        isCurrent()
        && reportFlightCountRef.current === 0
        && overviewFlightRef.current == null
        && mutationFlightCountRef.current === 0
      ) setLoading(false);
    }
  }, [apiClient, classId, enabled]);

  const loadReport = useCallback((sessionId = selectedSessionRef.current?.id) => {
    const version = renderScope.token;
    if (scopeRef.current !== version || !enabled || !sessionId) return Promise.resolve(null);
    const key = stableMutationKey({ type: "report", classId, sessionId });
    return operationQueueRef.current.run(key, () => loadReportOnce(sessionId, version));
  }, [classId, enabled, loadReportOnce, renderScope.token]);

  useEffect(() => {
    if (!enabled || selectedSession?.status !== "ended" || report || !lastUpdatedAt) return;
    void loadReport(selectedSession.id).catch(() => {});
  }, [enabled, lastUpdatedAt, loadReport, report, selectedSession?.id, selectedSession?.status]);

  const scopedState = scopeTeacherSessionState({
    selectedSession, overview, report, loading, error, lastUpdatedAt,
  }, stateScopeTokenRef.current, renderScope.token);

  return {
    ...scopedState,
    selectSession,
    filters,
    setFilters,
    loadCurrent,
    refreshOverview,
    createSession,
    startSession: (sessionId) => controlSession("start", sessionId),
    pauseSession: (sessionId) => controlSession("pause", sessionId),
    resumeSession: (sessionId) => controlSession("resume", sessionId),
    endSession: (sessionId) => controlSession("end", sessionId),
    loadReport,
  };
}
