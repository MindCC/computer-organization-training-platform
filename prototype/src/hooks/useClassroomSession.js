import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { api } from "../apiClient.js";
import {
  buildClassroomViewModel,
  canRetryPendingSubmission,
  createLatestRequestGuard,
  createScopeLifecycle,
  readPendingSubmission,
  reconcilePendingSubmission,
  scopeClassroomState,
  restoreEffectScope,
  shouldAutoRetryPending,
  submissionContext,
  submitPendingSubmission,
  writePendingSubmission,
} from "../classroomSessionState.js";

const POLL_INTERVAL_MS = 15_000;

export function useClassroomSession({
  userId,
  enabled,
  apiClient = api,
  storage = globalThis.localStorage,
}) {
  const [snapshot, setSnapshot] = useState(null);
  const [loading, setLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [submissionError, setSubmissionError] = useState(null);
  const [pendingSubmission, setPendingSubmission] = useState(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);

  const mountedRef = useRef(false);
  const scopeRef = useRef(0);
  const snapshotRef = useRef(null);
  const pendingRef = useRef(null);
  const pendingKeyRef = useRef(null);
  const submissionErrorRef = useRef(null);
  const submissionErrorKeyRef = useRef(null);
  const autoRetryUsedRef = useRef(false);
  const loadFlightRef = useRef(null);
  const enterFlightRef = useRef(null);
  const requestGuardRef = useRef(createLatestRequestGuard());
  const mutationFlightCountRef = useRef(0);
  const submissionFlightRef = useRef(null);
  const scopeLifecycleRef = useRef(createScopeLifecycle());
  const renderScope = scopeLifecycleRef.current.enter([enabled, userId, apiClient, storage]);
  const stateScopeTokenRef = useRef(renderScope.token);

  if (renderScope.changed && scopeRef.current !== renderScope.token) {
    scopeRef.current = renderScope.token;
    requestGuardRef.current.invalidate();
    snapshotRef.current = null;
    pendingRef.current = null;
    pendingKeyRef.current = null;
    submissionErrorRef.current = null;
    submissionErrorKeyRef.current = null;
    loadFlightRef.current = null;
    enterFlightRef.current = null;
    mutationFlightCountRef.current = 0;
    submissionFlightRef.current = null;
    autoRetryUsedRef.current = false;
  }

  useEffect(() => {
    mountedRef.current = true;
    restoreEffectScope(scopeRef, renderScope.token, scopeLifecycleRef.current);
    return () => {
      mountedRef.current = false;
      loadFlightRef.current = null;
      enterFlightRef.current = null;
      submissionFlightRef.current = null;
      scopeRef.current = scopeLifecycleRef.current.invalidate();
      requestGuardRef.current.invalidate();
    };
  }, [renderScope.token]);

  const commitSnapshot = useCallback((nextSnapshot, version) => {
    if (!mountedRef.current || scopeRef.current !== version) return;
    stateScopeTokenRef.current = version;
    snapshotRef.current = nextSnapshot;
    setSnapshot(nextSnapshot);
    setLastUpdatedAt(new Date().toISOString());

    const pending = reconcilePendingSubmission({
      snapshot: nextSnapshot, userId, storage,
      activeKey: pendingKeyRef.current, activeRequest: pendingRef.current,
    });
    pendingKeyRef.current = pending.key;
    pendingRef.current = pending.request;
    setPendingSubmission(pending.request);
  }, [storage, userId]);

  const load = useCallback(() => {
    const version = renderScope.token;
    if (scopeRef.current !== version || !enabled || userId == null) return Promise.resolve(null);
    if (loadFlightRef.current?.version === version) return loadFlightRef.current.promise;
    if (mutationFlightCountRef.current > 0) return Promise.resolve(snapshotRef.current);
    const requestToken = requestGuardRef.current.begin();

    if (snapshotRef.current == null && mountedRef.current) setLoading(true);
    const promise = apiClient.currentClassroom()
      .then((result) => {
        if (requestGuardRef.current.isCurrent(requestToken)) {
          commitSnapshot(result, version);
          if (mountedRef.current && scopeRef.current === version) setLoadError(null);
        }
        return result;
      })
      .catch((error) => {
        if (requestGuardRef.current.isCurrent(requestToken) && mountedRef.current && scopeRef.current === version) setLoadError(error);
        throw error;
      })
      .finally(() => {
        if (loadFlightRef.current?.promise === promise) loadFlightRef.current = null;
        if (requestGuardRef.current.isCurrent(requestToken) && mountedRef.current && scopeRef.current === version) setLoading(false);
      });
    loadFlightRef.current = { version, promise };
    return promise;
  }, [apiClient, commitSnapshot, enabled, renderScope.token, userId]);

  useEffect(() => {
    const version = renderScope.token;
    stateScopeTokenRef.current = version;
    setSnapshot(null);
    setPendingSubmission(null);
    setLoadError(null);
    setSubmissionError(null);
    setLastUpdatedAt(null);
    setLoading(false);
    setIsSubmitting(false);
    if (enabled && userId != null) void load().catch(() => {});
    return () => {
      if (scopeRef.current === version) requestGuardRef.current.invalidate();
    };
  }, [enabled, load, renderScope.token, userId]);

  useEffect(() => {
    if (!enabled || userId == null || typeof document === "undefined") return undefined;
    let intervalId = null;
    const stopPolling = () => {
      if (intervalId != null) clearInterval(intervalId);
      intervalId = null;
    };
    const startPolling = () => {
      stopPolling();
      if (document.visibilityState !== "visible") return;
      intervalId = setInterval(() => void load().catch(() => {}), POLL_INTERVAL_MS);
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void load().catch(() => {});
        startPolling();
      } else {
        stopPolling();
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);
    startPolling();
    return () => {
      stopPolling();
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [enabled, load, userId]);

  const enter = useCallback((sessionId = snapshotRef.current?.session?.id) => {
    const version = renderScope.token;
    if (scopeRef.current !== version || !enabled || !sessionId) return Promise.resolve(null);
    const current = snapshotRef.current;
    if (
      Number(current?.session?.id) === Number(sessionId)
      && current?.studentState?.status !== "not_started"
    ) {
      return Promise.resolve(current);
    }
    if (enterFlightRef.current?.sessionId === sessionId) return enterFlightRef.current.promise;

    mutationFlightCountRef.current += 1;
    const requestToken = requestGuardRef.current.begin();
    const promise = apiClient.enterClassroom(sessionId)
      .then((result) => {
        if (requestGuardRef.current.isCurrent(requestToken)) commitSnapshot(result, version);
        return result;
      })
      .catch((error) => {
        if (requestGuardRef.current.isCurrent(requestToken) && mountedRef.current && scopeRef.current === version) setLoadError(error);
        throw error;
      })
      .finally(() => {
        if (enterFlightRef.current?.promise === promise) enterFlightRef.current = null;
        if (scopeRef.current === version) mutationFlightCountRef.current = Math.max(0, mutationFlightCountRef.current - 1);
      });
    enterFlightRef.current = { sessionId, promise };
    return promise;
  }, [apiClient, commitSnapshot, enabled, renderScope.token]);

  const sendPendingOnce = useCallback(async (key, request) => {
    const version = renderScope.token;
    if (scopeRef.current !== version) throw new Error("stale classroom user scope");
    mutationFlightCountRef.current += 1;
    const requestToken = requestGuardRef.current.begin();
    if (mountedRef.current && scopeRef.current === version) setIsSubmitting(true);
    pendingKeyRef.current = key;
    pendingRef.current = request;
    submissionErrorRef.current = null;
    submissionErrorKeyRef.current = null;
    if (mountedRef.current && scopeRef.current === version) {
      setPendingSubmission(request);
      setSubmissionError(null);
    }

    try {
      const result = await submitPendingSubmission({
        storage,
        key,
        request,
        submit: (pending) => apiClient.submitAttempt({
          ...pending.payload,
          clientSubmissionId: pending.clientSubmissionId,
        }),
      });
      if (scopeRef.current === version && requestGuardRef.current.isCurrent(requestToken)) {
        pendingRef.current = null;
        pendingKeyRef.current = null;
        submissionErrorRef.current = null;
        submissionErrorKeyRef.current = null;
        if (mountedRef.current) {
          setPendingSubmission(null);
          setSubmissionError(null);
        }
      }
      if (result?.classroomSession && requestGuardRef.current.isCurrent(requestToken)) commitSnapshot(result.classroomSession, version);
      return result;
    } catch (error) {
      const stored = readPendingSubmission(storage, key) ?? request;
      const retained = {
        ...stored,
        replayable: shouldAutoRetryPending(error),
      };
      writePendingSubmission(storage, key, retained);
      if (scopeRef.current === version && requestGuardRef.current.isCurrent(requestToken)) {
        pendingKeyRef.current = key;
        pendingRef.current = retained;
        submissionErrorRef.current = error;
        submissionErrorKeyRef.current = key;
        if (mountedRef.current) {
          setPendingSubmission(retained);
          setSubmissionError(error);
        }
      }
      throw error;
    } finally {
      if (mountedRef.current && scopeRef.current === version) setIsSubmitting(false);
      if (scopeRef.current === version) mutationFlightCountRef.current = Math.max(0, mutationFlightCountRef.current - 1);
    }
  }, [apiClient, commitSnapshot, renderScope.token, storage]);


  const sendPending = useCallback((key, request) => {
    const flightKey = `${key}:${request.clientSubmissionId}`;
    const active = submissionFlightRef.current;
    if (active) {
      return active.key === flightKey
        ? active.promise
        : Promise.reject(classroomSubmissionBusyError());
    }
    const promise = sendPendingOnce(key, request);
    const tracked = promise.finally(() => {
      if (submissionFlightRef.current?.promise === tracked) submissionFlightRef.current = null;
    });
    submissionFlightRef.current = { key: flightKey, promise: tracked };
    return tracked;
  }, [sendPendingOnce]);
  const submit = useCallback((payload) => {
    const current = snapshotRef.current;
    if (scopeRef.current !== renderScope.token) return Promise.reject(new Error("stale classroom user scope"));
    const context = enabled ? submissionContext(current, userId) : null;
    const key = context?.key;
    if (!key) return Promise.reject(new Error("当前没有可提交的课堂阶段"));
    if (submissionFlightRef.current) return Promise.reject(classroomSubmissionBusyError());

    const stored = readPendingSubmission(storage, key);
    if (stored?.replayable === false) {
      const failure = submissionErrorKeyRef.current === key
        ? submissionErrorRef.current
        : null;
      return Promise.reject(failure ?? classroomSubmissionReplayBlockedError());
    }

    const request = stored ?? {
      clientSubmissionId: globalThis.crypto.randomUUID(),
      payload,
      replayable: true,
    };
    if (!stored) autoRetryUsedRef.current = false;
    return sendPending(key, request);
  }, [enabled, renderScope.token, sendPending, storage, userId]);

  const retryPending = useCallback(() => {
    const key = pendingKeyRef.current;
    if (scopeRef.current !== renderScope.token) return Promise.resolve(null);
    const request = pendingRef.current;
    const flightKey = key && request ? `${key}:${request.clientSubmissionId}` : null;
    const replayAllowed = submissionFlightRef.current?.key === flightKey
      || (request && request.replayable !== false);
    if (!canRetryPendingSubmission({ enabled, snapshot: snapshotRef.current, userId, key, request }) || !replayAllowed) {
      pendingKeyRef.current = null;
      pendingRef.current = null;
      if (mountedRef.current) setPendingSubmission(null);
      return Promise.resolve(null);
    }
    return sendPending(key, request);
  }, [enabled, renderScope.token, sendPending, userId]);

  useEffect(() => {
    if (!enabled || typeof window === "undefined") return undefined;
    const handleOnline = () => {
      const error = submissionErrorRef.current;
      if (
        autoRetryUsedRef.current
        || !shouldAutoRetryPending(error)
        || !canRetryPendingSubmission({
          enabled, snapshot: snapshotRef.current, userId,
          key: pendingKeyRef.current, request: pendingRef.current,
        })
      ) return;
      autoRetryUsedRef.current = true;
      void sendPending(pendingKeyRef.current, pendingRef.current).catch(() => {});
    };
    window.addEventListener("online", handleOnline);
    return () => window.removeEventListener("online", handleOnline);
  }, [enabled, sendPending, userId]);

  const scopedState = scopeClassroomState({
    snapshot, loading, isSubmitting, loadError, lastUpdatedAt,
  }, stateScopeTokenRef.current, renderScope.token);
  const stateIsCurrent = stateScopeTokenRef.current === renderScope.token;
  const viewModel = useMemo(
    () => buildClassroomViewModel(scopedState.snapshot),
    [scopedState.snapshot],
  );

  return {
    ...viewModel,
    ...scopedState,
    error: stateIsCurrent ? submissionError ?? scopedState.loadError : null,
    submissionError: stateIsCurrent ? submissionError : null,
    pendingSubmission: stateIsCurrent ? pendingSubmission : null,
    load,
    enter,
    submit,
    retryPending,
  };
}

function classroomSubmissionBusyError() {
  const error = new Error("A classroom submission is already in progress");
  error.code = "CLASSROOM_SUBMISSION_BUSY";
  error.retryable = false;
  return error;
}

function classroomSubmissionReplayBlockedError() {
  const error = new Error("The retained classroom submission is not eligible for replay");
  error.code = "CLASSROOM_SUBMISSION_REPLAY_BLOCKED";
  error.retryable = false;
  return error;
}
