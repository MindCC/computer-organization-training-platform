import assert from "node:assert/strict";
import test from "node:test";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  AVATAR_PRESETS, DEFAULT_ASSIGNABLE_PRESETS, randomDefaultAvatar, resolveAvatarSrc, validateAvatarValue,
} from "./avatarCatalog.js";

const publicDir = fileURLToPath(new URL("../public/", import.meta.url));

test("默认头像池只含卡通头像，且资源文件都在", () => {
  assert.equal(DEFAULT_ASSIGNABLE_PRESETS.length, 6);
  assert.ok(DEFAULT_ASSIGNABLE_PRESETS.every(preset => preset.kind === "cartoon"));
  for (const preset of AVATAR_PRESETS) {
    const file = `${publicDir}avatars/${preset.id}.svg`;
    assert.ok(existsSync(file), `${preset.id} 头像文件缺失`);
  }
  assert.equal(AVATAR_PRESETS.length, 14, "6 个卡通 + 8 个小芯");
});

test("随机分配：同一学号稳定，不同学号分散", () => {
  const first = randomDefaultAvatar("2026001");
  const second = randomDefaultAvatar("2026001");
  assert.equal(first, second, "同学号重导必须得到同一头像");
  assert.match(first, /^preset:cartoon-0[1-6]$/);
  const sample = new Set();
  for (let index = 0; index < 60; index += 1) sample.add(randomDefaultAvatar(`2026${String(index).padStart(3, "0")}`));
  assert.ok(sample.size >= 4, `60 个学号至少覆盖 4 种头像，实际 ${sample.size}`);
  const injected = randomDefaultAvatar(undefined, () => 0.99);
  assert.equal(injected, "preset:cartoon-06");
});

test("分配到 avatar 能被正常解析成图片地址", () => {
  const avatar = randomDefaultAvatar("2026002");
  const src = resolveAvatarSrc({ avatar });
  assert.match(src, /^\/avatars\/cartoon-0[1-6]\.svg$/);
  assert.equal(validateAvatarValue(avatar).ok, true);
  assert.equal(resolveAvatarSrc({}), null, "没有头像时回退到内置默认图");
});