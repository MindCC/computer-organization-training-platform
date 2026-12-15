import { useMemo } from "react";
import { FirstLoginPassword } from "./FirstLoginPassword.jsx";

/**
 * 首次登录拦截器：条件满足时覆盖整页，否则什么都不渲染。
 * 单独成组件，避免主 App 的 JSX 结构被改动。
 */
export function FirstLoginGate({ user, onDone, onSignOut }) {
  const pending = useMemo(
    () => Boolean(user && user.role === "student" && user.profile?.mustChangePassword),
    [user],
  );
  if (!pending) return null;
  return <FirstLoginPassword user={user} onDone={onDone} onSignOut={onSignOut} />;
}