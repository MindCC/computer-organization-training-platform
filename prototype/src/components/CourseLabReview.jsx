import { useEffect, useMemo, useRef, useState } from "react";
import { DownloadSimple } from "@phosphor-icons/react";
import { api } from "../apiClient.js";
import { COURSE_LABS, courseLabOf } from "../labs/labCatalog.js";
import { useVisibilityInterval } from "../hooks/useVisibilityInterval.js";
import { buildReportBlocks, reportFileName } from "../labs/labReport.js";
import { buildFreeformBlocks, practiceReportName } from "../labs/freeform/report.js";
import { downloadDocx } from "../shared/docxBuilder.js";
import { filterReviewStudents, paginateReviewStudents } from "./courseLabReviewList.js";
import "./courseLabReview.css";

const stages = { wiring: "接线中", experiment: "实验进行中", writing: "撰写报告", ready: "待提交" };
const cellKey = (student, lab) => `${student}:${lab}`;
const indexRows = (rows, labId) => new Map(rows.map(row => [cellKey(row.studentId, labId(row)), row]));

export function CourseLabReview({ classId, submissions = [] }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [overview, setOverview] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [page, setPage] = useState(0);
  const [keyword, setKeyword] = useState("");
  const fetching = useRef(false);

  async function refresh() {
    if (!classId || fetching.current) return;
    fetching.current = true;
    setRefreshing(true);
    try {
      setOverview(await api.teacherCourseLabReports(classId));
      setLoadError("");
    } catch (error) {
      setLoadError(`进度刷新失败：${error.message}`);
    } finally {
      fetching.current = false;
      setRefreshing(false);
    }
  }
  useEffect(() => { refresh(); }, [classId]);
  useVisibilityInterval(refresh, 10000, Boolean(classId));
  // 换班级时回到第一页
  useEffect(() => { setPage(0); setKeyword(""); }, [classId]);

  const reports = overview?.reports ?? [];
  const students = new Map((overview?.students ?? []).map(student => [student.id, student]));
  for (const item of [...reports, ...submissions]) {
    if (!students.has(item.studentId)) students.set(item.studentId, { id: item.studentId, name: item.studentName, username: item.username });
  }
  const archiveByCell = indexRows(reports, row => row.labId);
  const attemptByCell = indexRows([...submissions].reverse(), row => row.challengeId);
  const progressByCell = indexRows(overview?.progress ?? [], row => row.labId);

  // 按姓名或学号过滤后分页，每页 20 人
  const filtered = useMemo(() => filterReviewStudents([...students.values()], keyword), [students, keyword]);
  const { pageCount, current, rows: pageRows } = paginateReviewStudents(filtered, page);

  async function download(item) {
    const lab = courseLabOf(item.challengeId);
    if (!lab || !item.snapshot) { setNote("这条记录没有保存快照，无法重建报告。"); return; }
    setBusy(true);
    try {
      const guided = Array.isArray(item.snapshot.wired);
      const blocks = guided
        ? buildReportBlocks(lab, item.snapshot, item.answers ?? {})
        : buildFreeformBlocks(lab, item.snapshot, item.answers ?? {});
      const size = await downloadDocx(blocks, guided ? reportFileName(item.snapshot) : practiceReportName(item.snapshot));
      setNote(`已生成 ${item.studentName} 的 ${item.reportTitle} 报告（${Math.round(size / 1024)} KB）。`);
    } catch (error) {
      setNote(`生成失败：${error.message}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="project-review-queue" aria-label="讲义实验提交">
      <div className="section-heading">
        <div>
          <h3>讲义实验进度与报告</h3>
          <p>查看班内每位学生四项实验的接线、操作和填报进度。页面每 10 秒刷新，报告提交后可下载。</p>
        </div>
        <button className="ghost-button" disabled={refreshing} onClick={refresh} type="button">刷新实验进度</button>
      </div>
      {loadError ? <p className="teacher-message" role="status">{loadError}</p> : null}
      {note ? <p className="teacher-message">{note}</p> : null}
      {students.size === 0 ? <p className="empty-state">{overview ? "当前班级还没有学生。" : "正在读取班级实验进度。"}</p> : <>
        <div className="cl-review-toolbar">
          <label className="cl-review-search">
            <span className="sr-only">按姓名或学号筛选</span>
            <input value={keyword} onChange={event => { setKeyword(event.target.value); setPage(0); }}
              placeholder="筛选姓名或学号" type="search" />
          </label>
          <span className="cl-review-count">
            共 {filtered.length} 人{keyword.trim() ? `（已筛选）` : ""} · 第 {current + 1}/{pageCount} 页
          </span>
        </div>
        <div className="cl-review-table">
          <table>
            <thead>
              <tr><th>学生</th>{COURSE_LABS.map(lab => <th key={lab.id}>{lab.shortTitle}</th>)}</tr>
            </thead>
            <tbody>
              {pageRows.map(student => (
                <tr key={student.id}>
                  <th scope="row">{student.name}{student.username && <small>{student.username}</small>}</th>
                  {COURSE_LABS.map(({ id }) => {
                    const key = cellKey(student.id, id);
                    const item = attemptByCell.get(key);
                    const archive = archiveByCell.get(key);
                    const progress = progressByCell.get(key);
                    if (archive) return <td key={id}>
                      <strong>已提交</strong>
                      {archive.scoreDetails && <>
                        <small>{archive.score}/100 · 接线 {archive.scoreDetails.wiring}/10 · 讲义 {archive.scoreDetails.example}/60 · 独立 {archive.scoreDetails.independent}/30</small>
                        {archive.scoreDetails.activeMs != null && <small>可见活动用时 {(archive.scoreDetails.activeMs / 60000).toFixed(1)} 分钟</small>}
                      </>}
                      <a className="cl-review-ok" href={api.courseLabReportFileUrl(archive.id)} download>
                        <DownloadSimple size={14} />下载报告
                      </a>
                    </td>;
                    if (progress) return <td key={id}>
                      <strong>{stages[progress.stage]}</strong>
                      <small>接线 {progress.wired}/{progress.wireTotal} · 报告 {progress.filled}/{progress.fieldTotal} 项</small>
                    </td>;
                    if (!item) return <td key={id} className="cl-review-empty">未开始</td>;
                    return (
                      <td key={id}>
                        <button className={item.passed ? "cl-review-ok" : "cl-review-fail"} disabled={busy} onClick={() => download(item)} title="从旧实验快照导出" type="button">
                          <DownloadSimple size={14} />
                          {item.passed ? "通过" : `${item.score} 分`}
                          <small>{item.elapsedMinutes ?? 0} 分钟</small>
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
              {pageRows.length === 0 ? <tr><td colSpan={COURSE_LABS.length + 1} className="cl-review-empty">没有匹配的学生。</td></tr> : null}
            </tbody>
          </table>
        </div>
        {pageCount > 1 ? <nav className="cl-review-pager" aria-label="学生分页">
          <button type="button" className="ghost-button" disabled={current === 0} onClick={() => setPage(current - 1)}>上一页</button>
          <span>第 {current + 1} / {pageCount} 页</span>
          <button type="button" className="ghost-button" disabled={current >= pageCount - 1} onClick={() => setPage(current + 1)}>下一页</button>
        </nav> : null}
      </>}
    </section>
  );
}