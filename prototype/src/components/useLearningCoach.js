// 学习教练状态容器：把 reload / act / runAction / 班级与补练选择 / 授权 / 序号防迟到
// 从 LearningCoachPanel 里抽出来，供实验侧栏与未来其它挂载点共用同一个实例。
// 约定：所有权与授权一律留在调用方作用域；本 hook 只发请求与保存服务端返回的 run。
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../apiClient.js';

export const COACH_BASE = '/api/student/learning-coach';
/** 当前请求超时（与既有面板保持一致，服务端检测 + 受限模型请求的最长链路）。 */
export const COACH_TIMEOUT_MS = 24000;

/** 只把画布草稿投影成允许发送的检测证据；坐标、标签与界面状态不带出。 */
export function evidenceOf(draft) {
  return draft
    ? { mode: draft.mode, circuitEdges: draft.edges, ...(draft.mode === 'freeform' ? { circuitNodes: draft.model.nodes } : {}) }
    : null;
}

/** 草稿指纹：用于判断「当前连线是否仍与已保存诊断一致」。 */
export function fingerprintOf(evidence) {
  return JSON.stringify(evidence
    ? {
        mode: evidence.mode,
        edges: evidence.circuitEdges.map(e => `${e.from.nodeId}.${e.from.portId}->${e.to.nodeId}.${e.to.portId}`).sort(),
        nodes: evidence.circuitNodes?.map(n => [n.id, n.type, n.ioIndex]).sort(),
      }
    : null);
}

/**
 * @param {{challengeId: string, draft: object|null}} options
 * @returns 面板所需的全部状态与动作；组件只负责渲染。
 */
export function useLearningCoach({ challengeId, draft }) {
  const recordPath = `${COACH_BASE}?challengeId=${encodeURIComponent(challengeId)}`;
  const [run, setRun] = useState(null);
  const [classes, setClasses] = useState([]);
  const [classId, setClassId] = useState('');
  const [tasks, setTasks] = useState([]);
  const [taskId, setTaskId] = useState('');
  const [aiEnabled, setAiEnabled] = useState(false);
  const [consent, setConsent] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [answers, setAnswers] = useState({});
  const sequence = useRef(0);
  const mounted = useRef(true);
  const currentDraft = useRef(draft);
  currentDraft.current = draft;

  const reload = useCallback(async () => {
    const seq = ++sequence.current;
    setLoading(true);
    setError('');
    try {
      const result = await apiRequest(recordPath);
      if (!mounted.current || seq !== sequence.current) return;
      const ownTasks = (result.tasks ?? []).filter(t => t.challengeId === challengeId);
      setRun(result.latest ?? null);
      setClasses(result.classes ?? []);
      setTasks(ownTasks);
      setAiEnabled(Boolean(result.aiEnabled));
      const selectedTask = ownTasks.find(t => String(t.id) === taskId && !t.completedRunId)
        ?? ownTasks.find(t => !t.completedRunId);
      setClassId(current => (selectedTask
        ? String(selectedTask.classId)
        : (result.classes ?? []).some(c => String(c.id) === current)
          ? current
          : (result.classes ?? []).length === 1 ? String(result.classes[0].id) : ''));
      setTaskId(String(selectedTask?.id ?? ''));
      setAnswers({});
    } catch (failure) {
      if (mounted.current && seq === sequence.current) setError(failure.message);
    } finally {
      if (mounted.current && seq === sequence.current) setLoading(false);
    }
  }, [recordPath, challengeId, taskId]);

  useEffect(() => {
    mounted.current = true;
    reload();
    return () => { mounted.current = false; sequence.current += 1; };
    // 只在挂载与实验变化时重载；taskId 变化由 reload 内部处理，不额外触发。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [challengeId]);

  const evidence = evidenceOf(draft);
  const signature = fingerprintOf(evidence);
  const changed = Boolean(run) && signature !== fingerprintOf(run.diagnosis?.evidence);
  const testing = Boolean(run?.retest && !run.retest.result);

  const act = useCallback(async (suffix, body) => {
    const seq = ++sequence.current;
    setBusy(true);
    setError('');
    try {
      const result = await apiRequest(COACH_BASE + suffix, {
        method: 'POST', body: JSON.stringify(body), timeoutMs: COACH_TIMEOUT_MS,
      });
      if (!mounted.current || seq !== sequence.current) return;
      setRun(result.run);
      if (suffix.endsWith('/retest') || suffix === '/diagnose') setAnswers({});
      if (result.run.status === 'retest_passed') {
        const data = await apiRequest(recordPath);
        if (mounted.current && seq === sequence.current) {
          setTasks((data.tasks ?? []).filter(t => t.challengeId === challengeId));
          setTaskId('');
        }
      }
    } catch (failure) {
      if (mounted.current && seq === sequence.current) setError(failure.message);
    } finally {
      if (mounted.current && seq === sequence.current) setBusy(false);
    }
  }, [recordPath, challengeId]);

  const runAction = useCallback((action, body = {}) => {
    if (!run) return undefined;
    return act(`/runs/${run.id}/${action}`, { revision: run.revision, ...body });
  }, [act, run]);

  const diagnose = useCallback(({ extraConsent = false } = {}) => act('/diagnose', {
    challengeId,
    evidence: evidenceOf(currentDraft.current),
    classId: classId ? Number(classId) : null,
    taskId: taskId ? Number(taskId) : null,
    ...((consent || extraConsent) ? { consent: 'selected-circuit-evidence' } : {}),
  }), [act, challengeId, classId, taskId, consent]);

  return {
    run, classes, classId, tasks, taskId, aiEnabled, consent, loading, busy, error, answers,
    evidence, changed, testing,
    setConsent, setAnswers,
    setClassId: value => { setClassId(value); setTaskId(''); },
    setTaskId: value => {
      setTaskId(value);
      const task = tasks.find(t => String(t.id) === value);
      if (task) setClassId(String(task.classId));
    },
    reload, act, runAction, diagnose,
    currentDraft,
  };
}