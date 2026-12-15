import { passwordStrength } from '../src/passwordStrength.js';
import { validateAvatarValue } from '../src/avatarCatalog.js';

export const HINT_MODES = Object.freeze(['强引导模式', '适中提示模式', '挑战模式']);
export function validateAccountSettings(payload = {}, role = 'student', options = {}) {
  const displayName = String(payload.displayName ?? '').trim();
  if (!displayName) return { ok: false, error: '姓名不能为空' };
  if (displayName.length > 64) return { ok: false, error: '姓名不能超过 64 个字符' };
  if (/[\r\n\t\u0000-\u001f]/.test(displayName) || /^[=+\-@]/.test(displayName)) return { ok: false, error: '姓名不能包含控制字符或以 = + - @ 开头' };
  if (role === 'student' && payload.mode !== undefined && !HINT_MODES.includes(payload.mode)) return { ok: false, error: '请选择有效的提示模式' };
  // 头像为可选字段：只有请求显式携带 avatar 时才更新；null/空串表示恢复默认头像。
  let avatar;
  if (Object.prototype.hasOwnProperty.call(payload, 'avatar')) {
    const avatarCheck = validateAvatarValue(payload.avatar);
    if (!avatarCheck.ok) return { ok: false, error: avatarCheck.error };
    avatar = avatarCheck.value;
  }
  const currentPassword = String(payload.currentPassword ?? '');
  const nextPassword = String(payload.nextPassword ?? '');
  const changePassword = Boolean(currentPassword || nextPassword);
  if (changePassword && !currentPassword) return { ok: false, error: '修改密码时请填写当前密码' };
  if (changePassword && !nextPassword) return { ok: false, error: '修改密码时请填写新密码' };
  if (changePassword && passwordStrength(nextPassword).score === 'weak') return { ok: false, error: '新密码至少 8 位，并包含字母和数字或特殊字符' };
  if (changePassword && nextPassword === currentPassword) return { ok: false, error: '新密码不能与当前密码相同' };
  if (changePassword && options.username && nextPassword === String(options.username)) return { ok: false, error: '新密码不能使用学号' };
  if (changePassword && payload.confirmPassword !== undefined && nextPassword !== String(payload.confirmPassword)) return { ok: false, error: '两次输入的新密码不一致' };
  if (nextPassword.length > 256) return { ok: false, error: '新密码不能超过 256 个字符' };
  return { ok: true, displayName, mode: role === 'student' ? payload.mode : undefined, avatar, changePassword, currentPassword, nextPassword };
}
