import { useCallback, useEffect, useRef, useState } from "react";

import { api } from "../apiClient.js";
import { createLatestRequestGuard, createSingleFlight } from "../classroomSessionState.js";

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
  const overviewFlightRef = useRef(null);
  const selectedClassIdRef = useRef(null);
  const requestGuardRef = useRef(createLatestRequestGuard());
  const mutationFlightCountRef = useRef(0);
  const mutationSingleFlightRef = useRef(createSingleFlight());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      scopeRef.current += 1;
      requestGuardRef.current.invalidate();
    };
  }, []);

  useEffect(() => {
    scopeRef.current += 1;
    overviewFlightRef.current = null;
    requestGuardRef.current.invalidate();
    mutationFlightCountRef.current = 0;
    mutationSingleFlightRef.current = createSingleFlight();
  }, [apiClient, classId, enabled]);

  const selectSession = useCallback((session) => {
    selectedSessionRef.current = session;
    setSelectedSession(session);
    selectedClassIdRef.current = classId;
  }, [classId]);

  const refreshOverview = useCallback((sessionId = selectedSessionRef.current?.id) => {
    if (!enabled || !sessionId) return Promise.resolve(null);
    const version = scopeRef.current;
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
          if (result?.session) selectSession(result.session);
        }
        return result;
      })
      .catch((caught) => {
        if (requestGuardRef.current.isCurrent(requestToken) && mountedRef.current && scopeRef.current === version) setError(caught);
        throw caught;
      })
      .finally(() => {
        if (overviewFlightRef.current?.promise === promise) overviewFlightRef.current = null;
        if (requestGuardRef.current.isCurrent(requestToken) && mountedRef.current && scopeRef.current === version) setLoading(false);
      });
    overviewFlightRef.current = { version, sessionId, promise };
    return promise;
  }, [apiClient, enabled, selectSession]);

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

  const createSessionOnce = useCallback(async (payload) => {
    if (!enabled || !classId) throw new Error("请先选择班级");
    const version = scopeRef.current;
    mutationFlightCountRef.current += 1;
    const requestToken = requestGuardRef.current.begin();
    if (mountedRef.current) setLoading(true);
    try {
      const result = await apiClient.createClassroomSession(classId, payload);
      if (requestGuardRef.current.isCurrent(requestToken) && mountedRef.current && scopeRef.current === version) {
        selectSession(result.session);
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
  }, [apiClient, classId, enabled, selectSession]);

  const createSession = useCallback((payload) => (
    mutationSingleFlightRef.current.run(() => createSessionOnce(payload))
  ), [createSessionOnce]);

  const controlSessionOnce = useCallback(async (action, sessionId = selectedSessionRef.current?.id) => {
    if (!enabled || !sessionId) throw new Error("请先选择课堂场次");
    const method = `${action}ClassroomSession`;
    const version = scopeRef.current;
    mutationFlightCountRef.current += 1;
    const requestToken = requestGuardRef.current.begin();
    if (mountedRef.current) setLoading(true);
    try {
      const result = await apiClient[method](sessionId);
      if (requestGuardRef.current.isCurrent(requestToken) && mountedRef.current && scopeRef.current === version) {
        if (result?.session) selectSession(result.session);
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
  }, [apiClient, enabled, selectSession]);

  const controlSession = useCallback((action, sessionId) => (
    mutationSingleFlightRef.current.run(() => controlSessionOnce(action, sessionId))
  ), [controlSessionOnce]);

  const loadReport = useCallback(async (sessionId = selectedSessionRef.current?.id) => {
    if (!enabled || !sessionId) return null;
    const version = scopeRef.current;
    if (mountedRef.current) setLoading(true);
    try {
      const result = await apiClient.classroomReport(sessionId);
      if (mountedRef.current && scopeRef.current === version) {
        setReport(result.report);
        setError(null);
      }
      return result;
    } catch (caught) {
      if (mountedRef.current && scopeRef.current === version) setError(caught);
      throw caught;
    } finally {
      if (mountedRef.current && scopeRef.current === version) setLoading(false);
    }
  }, [apiClient, enabled]);

  return {
    selectedSession,
    selectSession,
    overview,
    report,
    filters,
    setFilters,
    loading,
    error,
    lastUpdatedAt,
    refreshOverview,
    createSession,
    startSession: (sessionId) => controlSession("start", sessionId),
    pauseSession: (sessionId) => controlSession("pause", sessionId),
    resumeSession: (sessionId) => controlSession("resume", sessionId),
    endSession: (sessionId) => controlSession("end", sessionId),
    loadReport,
  };
}
