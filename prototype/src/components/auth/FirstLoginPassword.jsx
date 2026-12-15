import { useState } from "react";
import { api } from "../../apiClient.js";
import "./firstLoginPassword.css";

/**
 * 首次登录强制改密。
 *
 * 规则：
 *   - 导入账号的初始密码 = 学号，等同公开信息，必须先改成自己的密码；
 *   - 弹窗不可关闭，只能「修改密码并继续」或「退出登录」；
 *   - 新密码最少 8 位，且不能与学号/初始密码相同；
 *   - 改密成功后服务端会吊销其他会话，本页继续使用。
 */
export function FirstLoginPassword({ user, onDone, onSignOut }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // 导入/重置的初始密码不一定是学号（老师可发随机口令或自定义口令），按实际来源切换文案。
  const initialIsStudentNo = user?.profile?.initialPasswordIsStudentNo !== false;

  function validate() {
    if (!current) return initialIsStudentNo ? "请输入当前密码（导入时使用的是学号）" : "请输入当前密码";
    if (next.length < 8) return "新密码至少 8 位";
    if (!/[A-Za-z]/.test(next) || !/[0-9]/.test(next)) return "新密码需要同时包含字母和数字";
    if (next === current) return "新密码不能与当前密码相同";
    if (user?.username && next === user.username) return "新密码不能使用学号";
    if (next !== confirm) return "两次输入的新密码不一致";
    return "";
  }

  async function submit(event) {
    event.preventDefault();
    const problem = validate();
    setError(problem);
    if (problem) return;
    setBusy(true);
    try {
      // 设置接口要求带姓名：这里传当前显示名，避免因空姓名字段被拒；
      // 首次改密只改密码，不在此处允许改姓名（姓名属于隐私，单独在个人设置里改）。
      await api.updateAccountSettings({
        displayName: user?.displayName ?? user?.username,
        currentPassword: current,
        nextPassword: next,
        confirmPassword: confirm,
      });
      onDone?.();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return <div className="first-login-overlay" role="dialog" aria-modal="true" aria-label="首次登录修改密码">
    <form className="first-login-card" onSubmit={submit}>
      <h2>先设置你的密码</h2>
      <p>
        {initialIsStudentNo
          ? <>账号 <strong>{user?.displayName ?? user?.username}</strong> 的初始密码是学号，同学之间可能互相知道。为保护你的学习记录，请先改成只有你自己知道的密码。</>
          : <>账号 <strong>{user?.displayName ?? user?.username}</strong> 使用的是老师发放的初始密码，请先改成只有你自己知道的密码。</>}
      </p>
      <label>{initialIsStudentNo ? "当前密码（学号）" : "当前密码"}<input aria-label="当前密码" type="password" autoComplete="current-password" value={current} onChange={event => setCurrent(event.target.value)} /></label>
      <label>新密码<input aria-label="新密码" type="password" autoComplete="new-password" value={next} onChange={event => setNext(event.target.value)} /></label>
      <label>再输一次<input aria-label="确认新密码" type="password" autoComplete="new-password" value={confirm} onChange={event => setConfirm(event.target.value)} /></label>
      <small>至少 8 位，需同时包含字母和数字，且不能与学号或当前密码相同。</small>
      {error && <p role="alert" className="first-login-error">{error}</p>}
      <div className="first-login-actions">
        <button type="submit" className="primary-button" disabled={busy}>{busy ? "正在保存…" : "修改密码并继续"}</button>
        <button type="button" className="ghost-button" onClick={onSignOut} disabled={busy}>退出登录</button>
      </div>
    </form>
  </div>;
}