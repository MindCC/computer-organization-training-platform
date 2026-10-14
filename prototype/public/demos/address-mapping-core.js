/**
 * 地址映射切片器 · 计算核心（纯函数，无 DOM 依赖）
 *
 * 面向《计算机组成原理》第四章「Cache 与主存的地址映射」，也是 408 的高频计算考点：
 *   · 直接映射：主存块号 → 行号 = 块号 mod Cache 行数
 *   · 全相联映射：任意块可放任意行
 *   · 组相联映射：组号 = 块号 mod 组数，组内全相联
 *
 * 设计约束（与仓库其它演示一致）：
 *   · 页面上出现的每一个数值都必须**算出来**，不允许手写常量结论；
 *   · 独立打开（不经平台）时全部功能可用，不依赖后端；
 *   · 暴露为 globalThis.AddressMappingCore，便于 Node 单测直接引入。
 */
(function (root) {
  "use strict";

  var MODES = ["direct", "full", "set"];

  var MODE_LABELS = { direct: "直接映射", full: "全相联映射", set: "组相联映射" };

  /** 合法的块大小（字）与 Cache 行数候选，用于界面下拉/滑块。 */
  var BLOCK_SIZES = [1, 2, 4, 8, 16, 32];
  var LINE_COUNTS = [2, 4, 8, 16, 32];
  var WAY_COUNTS = [2, 4, 8];

  function isPow2(value) {
    return Number.isInteger(value) && value > 0 && (value & (value - 1)) === 0;
  }

  function log2(value) {
    // 仅用于 2 的幂；用循环而非 Math.log 避免浮点误差
    var bits = 0;
    var rest = value;
    while (rest > 1) {
      rest /= 2;
      bits += 1;
    }
    return bits;
  }

  /**
   * 归一化配置：把用户输入收敛到合法范围，并算出派生的位宽。
   * @returns {{ok:boolean, message?:string, config?:object}}
   */
  function normalizeConfig(input) {
    input = input || {};
    var mode = MODES.indexOf(input.mode) >= 0 ? input.mode : "direct";
    var blockSize = Number(input.blockSize) || 4;
    var lines = Number(input.lines) || 8;
    var ways = Number(input.ways) || 2;
    var addressBits = Number(input.addressBits) || 16;

    if (!isPow2(blockSize)) return { ok: false, message: "块大小必须是 2 的幂（字）" };
    if (!isPow2(lines)) return { ok: false, message: "Cache 行数必须是 2 的幂" };
    if (!isPow2(ways)) return { ok: false, message: "相联度必须是 2 的幂" };
    if (addressBits < 4 || addressBits > 32) return { ok: false, message: "地址位数需在 4~32 之间" };

    var offsetBits = log2(blockSize);
    var indexBits;
    var tagBits;
    var sets;

    if (mode === "full") {
      indexBits = 0;
      sets = 1;
    } else if (mode === "set") {
      if (ways > lines) return { ok: false, message: "相联度不能大于 Cache 行数" };
      sets = lines / ways;
      indexBits = log2(sets);
    } else {
      sets = lines;
      indexBits = log2(lines);
    }
    tagBits = addressBits - indexBits - offsetBits;
    if (tagBits < 1) {
      return { ok: false, message: "地址位数太小：标记位不足，请增大地址位数或减小 Cache 容量" };
    }

    return {
      ok: true,
      config: {
        mode: mode,
        modeLabel: MODE_LABELS[mode],
        blockSize: blockSize,
        lines: lines,
        ways: mode === "set" ? ways : mode === "full" ? lines : 1,
        sets: sets,
        addressBits: addressBits,
        offsetBits: offsetBits,
        indexBits: indexBits,
        tagBits: tagBits,
        blockWords: blockSize,
        cacheWords: lines * blockSize,
      },
    };
  }

  /** 地址位域切片：按 [块内地址 | 组号/行号 | 标记] 从低位到高位排列。 */
  function sliceAddress(address, config) {
    var addr = Math.floor(Number(address));
    if (!Number.isFinite(addr) || addr < 0) addr = 0;
    var limit = Math.pow(2, config.addressBits) - 1;
    if (addr > limit) addr = limit;

    var offsetMask = config.offsetBits > 0 ? Math.pow(2, config.offsetBits) - 1 : 0;
    var indexMask = config.indexBits > 0 ? Math.pow(2, config.indexBits) - 1 : 0;

    var offset = addr & offsetMask;
    var index = config.indexBits > 0 ? (addr >> config.offsetBits) & indexMask : 0;
    var tag = addr >> (config.offsetBits + config.indexBits);
    var blockNumber = addr >> config.offsetBits;

    return {
      address: addr,
      offset: offset,
      index: index,
      tag: tag,
      blockNumber: blockNumber,
      // 位域文本（供界面直接展示，宽度不足时不补零）
      addressBits: toBits(addr, config.addressBits),
      tagBits: toBits(tag, config.tagBits),
      indexBits: toBits(index, config.indexBits),
      offsetBits: toBits(offset, config.offsetBits),
      /** 三段拼接后应还原为完整地址，用于自检。 */
      recomposed: (tag << (config.offsetBits + config.indexBits)) + (index << config.offsetBits) + offset,
    };
  }

  /** 十进制 → 定宽二进制字符串（width<=0 时返回空串）。 */
  function toBits(value, width) {
    if (!width || width <= 0) return "";
    var text = Math.floor(Number(value) || 0).toString(2);
    while (text.length < width) text = "0" + text;
    return text.length > width ? text.slice(text.length - width) : text;
  }

  /**
   * 该地址映射到的候选位置。
   * @returns {{lineStart:number, lineEnd:number, setIndex:number|null, tagText:string}}
   */
  function placementOf(slice, config) {
    if (config.mode === "full") {
      return { lineStart: 0, lineEnd: config.lines - 1, setIndex: null, tag: slice.tag };
    }
    if (config.mode === "set") {
      var start = slice.index * config.ways;
      return { lineStart: start, lineEnd: start + config.ways - 1, setIndex: slice.index, tag: slice.tag };
    }
    return { lineStart: slice.index, lineEnd: slice.index, setIndex: null, tag: slice.tag };
  }

  /** 新建一份空的 Cache 状态。
   *  用显式 empty 标记表示空行：标记值 0 是合法数据（例如地址 4660 的 tag 就是 0），
   *  用 tag === null 判断空行会让「标记为 0 的块」被误判成命中。 */
  function createCacheState(config) {
    var lines = [];
    for (var i = 0; i < config.lines; i += 1) {
      lines.push({ index: i, tag: null, blockNumber: null, empty: true, lastUsed: 0 });
    }
    return { lines: lines, clock: 0, hits: 0, misses: 0, accesses: 0 };
  }

  /**
   * 访问一个地址：更新 Cache 状态，返回本次访问的完整结果。
   * 替换策略：直接映射由地址唯一确定；组相联/全相联使用 LRU（比较 lastUsed）。
   */
  function access(state, address, config) {
    var slice = sliceAddress(address, config);
    var place = placementOf(slice, config);
    state.clock += 1;
    state.accesses += 1;

    var hitLine = null;
    for (var i = place.lineStart; i <= place.lineEnd; i += 1) {
      var row = state.lines[i];
      // 必须比较**完整块号**：标记只占高位，两个不同块可能同 tag
      // （例如 8 行 / tag 11 位时，块 0 与块 8 的 tag 都是 0，只比 tag 会误判命中）
      if (!row.empty && row.blockNumber === slice.blockNumber) {
        hitLine = row;
        break;
      }
    }

    var evicted = null;
    var target = hitLine;
    if (hitLine) {
      state.hits += 1;
      hitLine.lastUsed = state.clock;
    } else {
      state.misses += 1;
      if (config.mode === "direct") {
        target = state.lines[place.lineStart];
      } else {
        // LRU：优先空行，否则选最久未使用的行
        var empty = null;
        var lru = null;
        for (var j = place.lineStart; j <= place.lineEnd; j += 1) {
          var candidate = state.lines[j];
          if (candidate.empty && !empty) empty = candidate;
          if (!lru || candidate.lastUsed < lru.lastUsed) lru = candidate;
        }
        target = empty || lru;
      }
      if (!target.empty) {
        evicted = { line: target.index, blockNumber: target.blockNumber, tag: target.tag };
      }
      target.tag = slice.tag;
      target.blockNumber = slice.blockNumber;
      target.empty = false;
      target.lastUsed = state.clock;
    }

    return {
      slice: slice,
      place: place,
      hit: Boolean(hitLine),
      line: target ? target.index : null,
      setIndex: place.setIndex,
      evicted: evicted,
      hitRate: state.accesses ? state.hits / state.accesses : 0,
    };
  }

  /** 依次访问一串地址，返回逐次结果与汇总（界面用它画访问轨迹）。 */
  function runSequence(addresses, config) {
    var state = createCacheState(config);
    var steps = [];
    for (var i = 0; i < addresses.length; i += 1) {
      var result = access(state, addresses[i], config);
      steps.push({
        address: addresses[i],
        hit: result.hit,
        line: result.line,
        setIndex: result.setIndex,
        blockNumber: result.slice.blockNumber,
        tag: result.slice.tag,
        evicted: result.evicted,
      });
    }
    return {
      steps: steps,
      hits: state.hits,
      misses: state.misses,
      accesses: state.accesses,
      hitRate: state.accesses ? state.hits / state.accesses : 0,
    };
  }

  /**
   * 同一串地址在三种映射方式下的命中率对比。
   * 组相联用 ways=2、组数 = 行数/2；若行数为 1 则退回全相联。
   */
  function compareModes(addresses, baseConfig) {
    var results = [];
    MODES.forEach(function (mode) {
      var input = { mode: mode, blockSize: baseConfig.blockSize, lines: baseConfig.lines, addressBits: baseConfig.addressBits };
      if (mode === "set") input.ways = baseConfig.lines >= 2 ? 2 : 1;
      var normalized = normalizeConfig(input);
      if (!normalized.ok) return;
      var run = runSequence(addresses, normalized.config);
      results.push({
        mode: mode,
        modeLabel: MODE_LABELS[mode],
        config: normalized.config,
        hits: run.hits,
        misses: run.misses,
        hitRate: run.hitRate,
      });
    });
    return results;
  }

  /** 把一个地址按位域分段（供「地址位域图」使用）。
   *  注意：bits 是**位宽**（数字），binary 才是定宽二进制文本——两者不要混用。 */
  function bitSegments(slice, config) {
    var segments = [];
    if (config.tagBits > 0) segments.push({ kind: "tag", label: "标记 tag", bits: config.tagBits, value: slice.tag, binary: slice.tagBits });
    if (config.indexBits > 0) {
      segments.push({
        kind: "index",
        label: config.mode === "set" ? "组号" : "行号",
        bits: config.indexBits,
        value: slice.index,
        binary: slice.indexBits,
      });
    }
    if (config.offsetBits > 0) {
      segments.push({ kind: "offset", label: "块内地址", bits: config.offsetBits, value: slice.offset, binary: slice.offsetBits });
    }
    return segments;
  }

  /**
   * 随堂练习：题目与答案全部由当前配置实时算出。
   * 返回 {prompt, options, answer, explain}
   */
  function quizQuestion(seed, config) {
    var n = Math.abs(Math.floor(Number(seed) || 0));
    var pick = n % 5;
    var sampleAddress = (Math.floor(n / 5) * 37 + 21) % Math.pow(2, config.addressBits);
    var slice = sliceAddress(sampleAddress, config);

    if (pick === 0) {
      var answerBits = config.tagBits;
      var options0 = uniqueNumbers([answerBits, answerBits + 1, answerBits - 1 < 0 ? answerBits + 2 : answerBits - 1, answerBits + 2]);
      return {
        prompt: "当前配置（" + config.modeLabel + "，Cache " + config.lines + " 行，块大小 " + config.blockSize + " 字）：地址中「标记 tag」占多少位？",
        options: options0.map(String),
        answer: String(answerBits),
        explain: "标记位 = 地址位数 " + config.addressBits + " − " + (config.indexBits ? (config.mode === "set" ? "组号位 " : "行号位 ") + config.indexBits + " − " : "") + "块内地址位 " + config.offsetBits + " = " + answerBits + " 位。",
      };
    }

    if (pick === 1) {
      var answerIndex = slice.index;
      var options1 = uniqueNumbers([answerIndex, answerIndex + 1, answerIndex === 0 ? answerIndex + 2 : answerIndex - 1, slice.offset]);
      return {
        prompt: "地址 " + sampleAddress + "（二进制 " + slice.addressBits + "）映射到" + (config.mode === "set" ? "第几组？" : config.mode === "full" ? "哪些行？" : "第几行？"),
        options: config.mode === "full" ? ["任意一行", "第 0 行", "第 " + (config.lines - 1) + " 行", "第 1 行"].sort(function () { return 0.5 - ((n % 7) / 7); }) : options1.map(String),
        answer: config.mode === "full" ? "任意一行" : String(answerIndex),
        explain: config.mode === "full"
          ? "全相联映射没有组号/行号字段，任意主存块都能放进任意 Cache 行。"
          : "（组号/行号）= 块号 mod " + (config.mode === "set" ? config.sets + "（组数）" : config.lines + "（行数）") + "，本例块号 " + slice.blockNumber + " → " + answerIndex + "。",
      };
    }

    if (pick === 2) {
      return {
        prompt: "当前配置下，Cache 总容量是多少个字？",
        options: uniqueNumbers([config.cacheWords, config.cacheWords * 2, config.cacheWords / 2, config.cacheWords + config.blockSize]).map(String),
        answer: String(config.cacheWords),
        explain: "缓存总字数 = 行数 " + config.lines + " × 每块字数 " + config.blockSize + " = " + config.cacheWords + " 字。",
      };
    }

    if (pick === 3) {
      var blockNumber = slice.blockNumber;
      return {
        prompt: "地址 " + sampleAddress + " 属于主存的第几块（块内地址占 " + config.offsetBits + " 位）？",
        options: uniqueNumbers([blockNumber, blockNumber + 1, blockNumber === 0 ? blockNumber + 2 : blockNumber - 1, blockNumber + 2]).map(String),
        answer: String(blockNumber),
        explain: "块号 = 地址 ÷ 块大小 = " + sampleAddress + " ÷ " + config.blockSize + " = " + blockNumber + "（即地址右移 " + config.offsetBits + " 位）。",
      };
    }

    // pick === 4：两种方式的对比（408 常考）
    var directLike = config.mode === "direct";
    return {
      prompt: "与直接映射相比，组相联映射的主要优点是什么？",
      options: ["组内任意行可放，冲突减少", "地址位数更少", "不需要标记位", "不需要比较器"],
      answer: "组内任意行可放，冲突减少",
      explain: "组相联在组内允许任意一行存放，冲突率低于直接映射；代价是需要相联比较和替换策略。" + (directLike ? "" : ""),
    };
  }

  /** 去重并保持稳定顺序，同时保证选项数量为 4（不够时补邻近值）。 */
  function uniqueNumbers(values) {
    var out = [];
    values.forEach(function (value) {
      var v = Number(value);
      if (!Number.isFinite(v) || v < 0) v = 0;
      v = Math.floor(v);
      if (out.indexOf(v) < 0) out.push(v);
    });
    var step = 1;
    while (out.length < 4) {
      var candidate = out[out.length - 1] + step;
      if (out.indexOf(candidate) < 0) out.push(candidate);
      step += 1;
    }
    return out.slice(0, 4).sort(function (a, b) { return a - b; });
  }

  root.AddressMappingCore = {
    MODES: MODES,
    MODE_LABELS: MODE_LABELS,
    BLOCK_SIZES: BLOCK_SIZES,
    LINE_COUNTS: LINE_COUNTS,
    WAY_COUNTS: WAY_COUNTS,
    normalizeConfig: normalizeConfig,
    sliceAddress: sliceAddress,
    placementOf: placementOf,
    createCacheState: createCacheState,
    access: access,
    runSequence: runSequence,
    compareModes: compareModes,
    bitSegments: bitSegments,
    quizQuestion: quizQuestion,
    toBits: toBits,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
