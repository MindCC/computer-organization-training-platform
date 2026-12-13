import assert from "node:assert/strict";
import test from "node:test";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DATASHEET_FILES, DATASHEET_GROUPS, DATASHEET_NOTE, LAB_HELP_FILE, datasheetCatalog, datasheetTypes,
} from "./datasheetCatalog.js";

const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "public");

test("每个手册条目在 public 下都真有文件", () => {
  for (const [type, file] of Object.entries(DATASHEET_FILES)) {
    assert.ok(existsSync(path.join(publicDir, file)), `${type} 缺手册 ${file}`);
  }
  assert.ok(existsSync(path.join(publicDir, LAB_HELP_FILE)), "缺实验台操作手册");
});

test("手册覆盖的器件都在实验台器件表里，没有凭空造条目", () => {
  const types = datasheetTypes();
  for (const type of types) {
    assert.ok(Object.values(DATASHEET_GROUPS).flat().includes(type), `${type} 不在手册分组里`);
    assert.ok(type in DATASHEET_FILES);
  }
  // 2716 的两种控存共用一份手册，但不该被列成两条不同文件
  assert.equal(DATASHEET_FILES.EPROM2716C3, DATASHEET_FILES.EPROM2716C4);
});

test("目录按画布器件优先排序，且只列有手册的器件", () => {
  const catalog = datasheetCatalog(["74LS181", "RAM6116", "74LS175"]);
  assert.equal(catalog[0].items[0].type, "74LS181");
  assert.equal(catalog[0].items[0].onBoard, true);
  assert.equal(catalog[1].items[0].type, "RAM6116");
  const all = catalog.flatMap(group => group.items.map(item => item.type));
  assert.ok(!all.includes("74LS175"), "74LS175 没有随包手册，不应出现在目录里");
  assert.deepEqual(all, datasheetTypes());
});

test("空画布也有完整手册目录，不打乱分组顺序", () => {
  const catalog = datasheetCatalog([]);
  assert.ok(catalog.length >= 2);
  assert.ok(catalog.every(group => group.items.every(item => item.onBoard === false)));
  assert.ok(catalog.every(group => group.items.length > 0), "不应出现空分组");
});

test("说明文案交代了手册来源", () => {
  assert.match(DATASHEET_NOTE, /公开资料/);
});
