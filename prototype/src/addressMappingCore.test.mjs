/**
 * 地址映射切片器 · 计算核心回归测试
 *
 * 这是 408 高频计算考点，算错会直接误导学生，所以位域划分、映射位置、
 * 替换行为、命中率对比、自检（三段拼回原地址）全部要有断言。
 * 核心是纯 IIFE 暴露到 globalThis，按 demo-recording.test.mjs 的方式读文件求值。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const source = fs.readFileSync(new URL("../public/demos/address-mapping-core.js", import.meta.url), "utf8");
const sandbox = {};
new Function("globalThis", `${source}\nreturn globalThis;`)(sandbox);
const core = sandbox.AddressMappingCore;

test("核心通过 globalThis 暴露，且不依赖 DOM", () => {
  assert.ok(core, "应暴露 AddressMappingCore");
  for (const name of ["normalizeConfig", "sliceAddress", "placementOf", "createCacheState", "access", "runSequence", "compareModes", "bitSegments", "quizQuestion"]) {
    assert.equal(typeof core[name], "function", `${name} 应为函数`);
  }
});

test("位域划分：16 位地址 / 8 行 / 块大小 4 字 → 标记 11 · 行号 3 · 块内 2", () => {
  const { ok, config } = core.normalizeConfig({ mode: "direct", addressBits: 16, lines: 8, blockSize: 4 });
  assert.equal(ok, true);
  assert.equal(config.offsetBits, 2);
  assert.equal(config.indexBits, 3);
  assert.equal(config.tagBits, 11);
  assert.equal(config.sets, 8);
  assert.equal(config.cacheWords, 32);
});

test("地址切分逐项正确，且三段能拼回原地址", () => {
  const { config } = core.normalizeConfig({ mode: "direct", addressBits: 16, lines: 8, blockSize: 4 });
  const slice = core.sliceAddress(0x1234, config);
  // 0x1234 = 4660 = 0b0001001000110100
  //   块内地址(低2位) = 00 = 0
  //   行号(第3~5位)   = 101 = 5
  //   标记(高11位)    = 0b00010010001 = 0x91 = 145
  assert.equal(slice.offset, 0, "低 2 位 = 0");
  assert.equal(slice.index, 5, "行号 = (4660 >> 2) & 7 = 5");
  assert.equal(slice.tag, 145, "标记 = 4660 >> 5 = 145（0x91）");
  assert.equal(slice.blockNumber, 1165, "块号 = 4660 >> 2 = 1165");
  assert.equal(slice.recomposed, 0x1234, "三段拼回必须等于原地址");
  assert.equal(slice.addressBits, "0001001000110100");
  assert.equal(slice.tagBits.length, config.tagBits);
  assert.equal(slice.indexBits.length, config.indexBits);
  assert.equal(slice.offsetBits.length, config.offsetBits);
});

test("地址越界会被夹到该位宽的最大值", () => {
  const { config } = core.normalizeConfig({ mode: "direct", addressBits: 8, lines: 4, blockSize: 2 });
  const slice = core.sliceAddress(999999, config);
  assert.equal(slice.address, 255);
  assert.equal(slice.recomposed, 255);
});

test("映射位置：直接映射落在唯一行，组相联落在整组，全相联落在全部行", () => {
  const direct = core.normalizeConfig({ mode: "direct", addressBits: 16, lines: 8, blockSize: 4 }).config;
  const set = core.normalizeConfig({ mode: "set", addressBits: 16, lines: 8, ways: 2, blockSize: 4 }).config;
  const full = core.normalizeConfig({ mode: "full", addressBits: 16, lines: 8, blockSize: 4 }).config;

  const s = core.sliceAddress(0x1234, direct);
  const directPlace = core.placementOf(s, direct);
  assert.equal(directPlace.lineStart, 5, "直接映射落在行号 = 5 的那一行");
  assert.equal(directPlace.lineEnd, 5, "直接映射只可能落在一行");

  const setSlice = core.sliceAddress(0x1234, set);
  const setPlace = core.placementOf(setSlice, set);
  assert.equal(setPlace.lineEnd - setPlace.lineStart + 1, 2, "组相联候选为整组 2 行");
  assert.equal(setPlace.lineStart, setPlace.setIndex * 2, "组内偏移 = 组号 × 相联度");

  const fullSlice = core.sliceAddress(0x1234, full);
  const fullPlace = core.placementOf(fullSlice, full);
  assert.equal(fullPlace.lineStart, 0);
  assert.equal(fullPlace.lineEnd, 7, "全相联候选为全部行");
  assert.equal(full.indexBits, 0);
  assert.equal(full.tagBits, 16 - 2, "全相联没有行号字段，标记位更多");
});

test("直接映射：同一行的两个块相互驱逐", () => {
  const { config } = core.normalizeConfig({ mode: "direct", addressBits: 16, lines: 8, blockSize: 4 });
  const state = core.createCacheState(config);
  // 块号 0 与块号 8 都映射到行 0（8 mod 8 = 0）
  const first = core.access(state, 0, config);
  assert.equal(first.hit, false);
  assert.equal(first.line, 0);
  assert.equal(first.evicted, null, "首次装入不应有驱逐");

  const second = core.access(state, 0, config);
  assert.equal(second.hit, true, "同一地址再次访问应命中");

  const conflict = core.access(state, 8 * 4, config); // 块号 8
  assert.equal(conflict.hit, false);
  assert.equal(conflict.line, 0, "冲突块只能放进同一行");
  assert.ok(conflict.evicted, "应驱逐原块");
  assert.equal(conflict.evicted.blockNumber, 0);
  assert.equal(state.hits, 1);
  assert.equal(state.misses, 2);
});

test("不变量：(标记, 行号或组号) 与主存块号一一对应 —— 这是命中判定的数学依据", () => {
  // tag 取块号高位、行号/组号取低位，两者合起来正好是块号，因此
  // 不同块不可能同时具有相同的 (tag, index)。这条不变量成立，
  // 命中判定才是可靠的；实现里仍然比较完整块号（更显式，且对畸形状态安全）。
  const configs = [
    { mode: "direct", addressBits: 16, lines: 8, blockSize: 4 },
    { mode: "set", addressBits: 16, lines: 8, ways: 2, blockSize: 4 },
    { mode: "full", addressBits: 16, lines: 8, blockSize: 4 },
  ];
  for (const input of configs) {
    const { config } = core.normalizeConfig(input);
    const seen = new Map();
    for (let blockNumber = 0; blockNumber < 4096; blockNumber += 1) {
      const slice = core.sliceAddress(blockNumber * config.blockSize, config);
      const key = slice.tag + "/" + slice.index;
      if (seen.has(key)) {
        assert.fail(`${config.modeLabel}：块 ${seen.get(key)} 与块 ${blockNumber} 出现相同 (tag,index)=${key}`);
      }
      seen.set(key, blockNumber);
      // 同时验证 (tag, index) 能还原块号
      assert.equal((slice.tag << config.indexBits) + slice.index, blockNumber, "tag/index 必须能还原块号");
    }
  }
});

test("同一块重复访问命中，不同块相互驱逐（命中/缺失的最基本语义）", () => {
  const { config } = core.normalizeConfig({ mode: "direct", addressBits: 16, lines: 8, blockSize: 4 });
  const state = core.createCacheState(config);

  // 块 0（地址 0）与块 8（地址 32）映射到同一行，必然互相驱逐
  assert.equal(core.access(state, 0, config).hit, false, "首次装入块 0 应缺失");
  assert.equal(core.access(state, 0, config).hit, true, "同一块再次访问应命中");
  const conflict = core.access(state, 32, config);
  assert.equal(conflict.hit, false, "块 8 映射到同一行，应缺失");
  assert.equal(conflict.evicted.blockNumber, 0, "应驱逐块 0");
  assert.equal(core.access(state, 0, config).hit, false, "块 0 已被驱逐，再次访问应缺失");
  assert.equal(state.hits, 1);
  assert.equal(state.misses, 3);
});

test("标记为 0 的块可以正常命中（空行判定不能用 tag === null）", () => {
  const { config } = core.normalizeConfig({ mode: "direct", addressBits: 16, lines: 8, blockSize: 4 });
  const state = core.createCacheState(config);
  core.access(state, 4, config); // 块 1 的 tag 就是 0
  const again = core.access(state, 4, config);
  assert.equal(again.hit, true, "tag = 0 的块再次访问必须命中");
  assert.equal(state.hits, 1);
});

test("标记为 0 的块可以正常命中（空行判定不能用 tag === null）", () => {
  const { config } = core.normalizeConfig({ mode: "direct", addressBits: 16, lines: 8, blockSize: 4 });
  const state = core.createCacheState(config);
  core.access(state, 4, config); // 块 1 的 tag 就是 0
  const again = core.access(state, 4, config);
  assert.equal(again.hit, true, "tag = 0 的块再次访问必须命中");
  assert.equal(state.hits, 1);
});

test("组相联：同一组内的冲突块不再互相驱逐（相联度的意义）", () => {
  const { config } = core.normalizeConfig({ mode: "set", addressBits: 16, lines: 8, ways: 2, blockSize: 4 });
  // 组数 = 4，块号 0 / 4 / 8 都落在组 0
  const state = core.createCacheState(config);
  core.access(state, 0, config);      // 块 0 → 组 0 某行
  const second = core.access(state, 16, config); // 块 4 → 组 0
  assert.equal(second.hit, false);
  assert.equal(second.evicted, null, "组内还有空行，不应驱逐");

  const third = core.access(state, 0, config);
  assert.equal(third.hit, true, "块 0 应仍在组内 —— 换成直接映射就会缺失");
  const fourth = core.access(state, 16, config);
  assert.equal(fourth.hit, true, "块 4 也应仍在组内");
});

test("组相联：组满后按 LRU 驱逐最久未使用的那一行", () => {
  const { config } = core.normalizeConfig({ mode: "set", addressBits: 16, lines: 8, ways: 2, blockSize: 4 });
  const state = core.createCacheState(config);
  core.access(state, 0, config);   // 块 0 → 组 0（用第 1 次）
  core.access(state, 16, config);  // 块 4 → 组 0（用第 2 次）
  core.access(state, 0, config);   // 再访问块 0，使块 4 成为最久未使用
  const overflow = core.access(state, 32, config); // 块 8 → 组 0，组满
  assert.equal(overflow.hit, false);
  assert.ok(overflow.evicted, "组满后必须驱逐");
  assert.equal(overflow.evicted.blockNumber, 4, "应驱逐最久未使用的块 4，而不是刚用过的块 0");
});

test("命中率统计：顺序访问不重复块时为 0 命中，重复访问时命中率正确", () => {
  const { config } = core.normalizeConfig({ mode: "direct", addressBits: 16, lines: 8, blockSize: 4 });
  const cold = core.runSequence([0, 4, 8, 12, 16], config); // 5 个不同块
  assert.equal(cold.hits, 0);
  assert.equal(cold.misses, 5);
  assert.equal(cold.hitRate, 0);

  const warm = core.runSequence([0, 4, 0, 4], config);
  assert.equal(warm.accesses, 4);
  assert.equal(warm.hits, 2, "重复访问两个块各命中一次");
  assert.equal(warm.hitRate, 0.5);
  assert.deepEqual(warm.steps.map((s) => s.hit), [false, false, true, true]);
});

test("三种映射方式对比：组相联不低于直接映射（同一地址序列）", () => {
  const { config } = core.normalizeConfig({ mode: "direct", addressBits: 16, lines: 8, blockSize: 4 });
  // 交替访问两个映射到同一行的块：直接映射每次都缺失，组相联能命中
  const sequence = [0, 32, 0, 32, 0, 32];
  const results = core.compareModes(sequence, config);
  assert.equal(results.length, 3);
  const byMode = Object.fromEntries(results.map((r) => [r.mode, r]));
  assert.equal(byMode.direct.hits, 0, "直接映射下两个冲突块反复驱逐");
  assert.ok(byMode.set.hits >= byMode.direct.hits, "组相联命中数不应低于直接映射");
  assert.equal(byMode.full.hits, 4, "全相联能同时容纳两个块");
  for (const r of results) assert.ok(r.hitRate >= 0 && r.hitRate <= 1);
});

test("位域图分段：合计位宽等于地址位数，标签随映射方式变化", () => {
  const direct = core.normalizeConfig({ mode: "direct", addressBits: 16, lines: 8, blockSize: 4 }).config;
  const full = core.normalizeConfig({ mode: "full", addressBits: 16, lines: 8, blockSize: 4 }).config;
  const dSeg = core.bitSegments(core.sliceAddress(0x1234, direct), direct);
  assert.equal(dSeg.reduce((sum, seg) => sum + seg.bits, 0), 16);
  assert.deepEqual(dSeg.map((s) => s.kind), ["tag", "index", "offset"]);
  assert.equal(dSeg.find((s) => s.kind === "index").label, "行号");

  const fSeg = core.bitSegments(core.sliceAddress(0x1234, full), full);
  assert.equal(fSeg.reduce((sum, seg) => sum + seg.bits, 0), 16);
  assert.deepEqual(fSeg.map((s) => s.kind), ["tag", "offset"], "全相联没有行号/组号段");
});

test("随堂练习：题目与答案由当前配置算出，正确答案始终在选项内且可解释", () => {
  const config = core.normalizeConfig({ mode: "set", addressBits: 16, lines: 8, ways: 2, blockSize: 4 }).config;
  for (let seed = 0; seed < 25; seed += 1) {
    const q = core.quizQuestion(seed, config);
    assert.equal(typeof q.prompt, "string");
    assert.ok(q.prompt.length > 0);
    assert.equal(q.options.length, 4, `seed ${seed} 应有 4 个选项`);
    assert.ok(q.options.includes(q.answer), `seed ${seed} 正确答案必须在选项内：${q.answer} vs ${q.options.join("/")}`);
    assert.ok(q.explain && q.explain.length > 0, `seed ${seed} 应有解析`);
    assert.equal(new Set(q.options).size, 4, `seed ${seed} 选项不应重复`);
  }
});

test("非法配置被拒绝并给出原因", () => {
  assert.equal(core.normalizeConfig({ mode: "direct", blockSize: 3, lines: 8 }).ok, false);
  assert.equal(core.normalizeConfig({ mode: "direct", blockSize: 4, lines: 6 }).ok, false);
  assert.equal(core.normalizeConfig({ mode: "set", blockSize: 4, lines: 4, ways: 8 }).ok, false);
  const small = core.normalizeConfig({ mode: "direct", addressBits: 4, lines: 32, blockSize: 4 });
  assert.equal(small.ok, false, "地址位数不足以容纳标记位时应报错");
  assert.match(small.message, /标记位/);
});

test("块大小与行数变化会实时改变位域划分", () => {
  const a = core.normalizeConfig({ mode: "direct", addressBits: 16, lines: 4, blockSize: 2 }).config;
  assert.deepEqual([a.offsetBits, a.indexBits, a.tagBits], [1, 2, 13]);
  const b = core.normalizeConfig({ mode: "direct", addressBits: 16, lines: 16, blockSize: 8 }).config;
  assert.deepEqual([b.offsetBits, b.indexBits, b.tagBits], [3, 4, 9]);
  // 两种配置下同一个地址必须在各自位宽内自洽
  for (const config of [a, b]) {
    const slice = core.sliceAddress(0x1234, config);
    assert.equal(slice.recomposed, 0x1234);
    assert.equal(slice.tagBits.length + slice.indexBits.length + slice.offsetBits.length, config.addressBits);
  }
});
