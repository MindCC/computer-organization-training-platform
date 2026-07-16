import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { api } from "../apiClient.js";
import {
  buildClassroomViewModel,
  createLatestRequestGuard,
  pendingSubmissionKey,
  createSingleFlight,
  readPendingSubmission,
  shouldAutoRetryPending,
  submitPendingSubmission,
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
  const autoRetryUsedRef = useRef(false);
  const loadFlightRef = useRef(null);
  const enterFlightRef = useRef(null);
  const requestGuardRef = useRef(createLatestRequestGuard());
  const mutationFlightCountRef = useRef(0);
  const submissionSingleFlightRef = useRef(createSingleFlight());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      scopeRef.current += 1;
      requestGuardRef.current.invalidate();
    };
  }, []);

  const commitSnapshot = useCallback((nextSnapshot, version) => {
    if (!mountedRef.current || scopeRef.current !== version) return;
    snapshotRef.current = nextSnapshot;
    setSnapshot(nextSnapshot);
    setLastUpdatedAt(new Date().toISOString());

    const key = submissionKeyFor(nextSnapshot, userId);
    if (!key || !storage) {
      if (!nextSnapshot?.session) {
        pendingRef.current = null;
        pendingKeyRef.current = null;
        setPendingSubmission(null);
      }
      return;
    }
    pendingKeyRef.current = key;
    const stored = readPendingSubmission(storage, key);
    pendingRef.current = stored;
    setPendingSubmission(stored);
  }, [storage, userId]);

  const load = useCallback(() => {
    if (!enabled || userId == null) return Promise.resolve(null);
    const version = scopeRef.current;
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
  }, [apiClient, commitSnapshot, enabled, userId]);

  useEffect(() => {
    scopeRef.current += 1;
    const version = scopeRef.current;
    loadFlightRef.current = null;
    enterFlightRef.current = null;
    requestGuardRef.current.invalidate();
    mutationFlightCountRef.current = 0;
    submissionSingleFlightRef.current = createSingleFlight();
    pendingRef.current = null;
    pendingKeyRef.current = null;
    submissionErrorRef.current = null;
    autoRetryUsedRef.current = false;
    setPendingSubmission(null);
    setSubmissionError(null);
    if (!enabled || userId == null) {
      snapshotRef.current = null;
      pendingRef.current = null;
      pendingKeyRef.current = null;
      submissionErrorRef.current = null;
      autoRetryUsedRef.current = false;
      setSnapshot(null);
      setPendingSubmission(null);
      setLoadError(null);
      setSubmissionError(null);
      setLoading(false);
      setIsSubmitting(false);
      return () => {
        if (scopeRef.current === version) scopeRef.current += 1;
      };
    }
    void load().catch(() => {});
    return () => {
      if (scopeRef.current === version) scopeRef.current += 1;
    };
  }, [enabled, load, userId]);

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
    if (!enabled || !sessionId) return Promise.resolve(null);
    const current = snapshotRef.current;
    if (
      Number(current?.session?.id) === Number(sessionId)
      && current?.studentState?.status !== "not_started"
    ) {
      return Promise.resolve(current);
    }
    if (enterFlightRef.current?.sessionId === sessionId) return enterFlightRef.current.promise;

    const version = scopeRef.current;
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
  }, [apiClient, commitSnapshot, enabled]);

  const sendPendingOnce = useCallback(async (key, request) => {
    const version = scopeRef.current;
    mutationFlightCountRef.current += 1;
    const requestToken = requestGuardRef.current.begin();
    if (mountedRef.current && scopeRef.current === version) setIsSubmitting(true);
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
        submissionErrorRef.current = null;
        if (mountedRef.current) {
          setPendingSubmission(null);
          setSubmissionError(null);
        }
      }
      if (result?.classroomSession && requestGuardRef.current.isCurrent(requestToken)) commitSnapshot(result.classroomSession, version);
      return result;
    } catch (error) {
      const stored = readPendingSubmission(storage, key) ?? request;
      if (scopeRef.current === version && requestGuardRef.current.isCurrent(requestToken)) {
        pendingKeyRef.current = key;
        pendingRef.current = stored;
        submissionErrorRef.current = error;
        if (mountedRef.current) {
          setPendingSubmission(stored);
          setSubmissionError(error);
        }
      }
      throw error;
    } finally {
      if (mountedRef.current && scopeRef.current === version) setIsSubmitting(false);
      if (scopeRef.current === version) mutationFlightCountRef.current = Math.max(0, mutationFlightCountRef.current - 1);
    }
  }, [apiClient, commitSnapshot, storage]);


  const sendPending = useCallback((key, request) => (
    submissionSingleFlightRef.current.run(() => sendPendingOnce(key, request))
  ), [sendPendingOnce]);
  const submit = useCallback((payload) => {
    const current = snapshotRef.current;
    const key = submissionKeyFor(current, userId);
    if (!key) return Promise.reject(new Error("当前没有可提交的课堂阶段"));

    const stored = readPendingSubmission(storage, key);
    const request = stored ?? {
      clientSubmissionId: globalThis.crypto.randomUUID(),
      payload,
    };
    if (!stored) autoRetryUsedRef.current = false;
    pendingKeyRef.current = key;
    pendingRef.current = request;
    if (mountedRef.current) setPendingSubmission(request);
    return sendPending(key, request);
  }, [sendPending, storage, userId]);

  const retryPending = useCallback(() => {
    const key = pendingKeyRef.current ?? submissionKeyFor(snapshotRef.current, userId);
    const request = pendingRef.current ?? (key ? readPendingSubmission(storage, key) : null);
    if (!key || !request) return Promise.resolve(null);
    return sendPending(key, request);
  }, [sendPending, storage, userId]);

  useEffect(() => {
    if (!enabled || typeof window === "undefined") return undefined;
    const handleOnline = () => {
      const error = submissionErrorRef.current;
      const status = snapshotRef.current?.session?.status;
      if (
        autoRetryUsedRef.current
        || !pendingRef.current
        || !pendingKeyRef.current
        || !shouldAutoRetryPending(error)
        || status === "paused" || status === "ended"
      ) return;
      autoRetryUsedRef.current = true;
      void sendPending(pendingKeyRef.current, pendingRef.current).catch(() => {});
    };
    window.addEventListener("online", handleOnline);
    return () => window.removeEventListener("online", handleOnline);
  }, [enabled, sendPending]);

  const viewModel = useMemo(() => buildClassroomViewModel(snapshot), [snapshot]);

  return {
    ...viewModel,
    snapshot,
    loading,
    isSubmitting,
    error: submissionError ?? loadError,
    loadError,
    submissionError,
    pendingSubmission,
    lastUpdatedAt,
    load,
    enter,
    submit,
    retryPending,
  };
}

function submissionKeyFor(snapshot, userId) {
  const sessionId = snapshot?.session?.id;
  const stageIndex = Number(snapshot?.studentState?.current_stage_index ?? 0);
  const stageId = snapshot?.mission?.stages?.[stageIndex]?.id;
  if (userId == null || sessionId == null || !stageId) return null;
  return pendingSubmissionKey({ userId, sessionId, stageId });
}
