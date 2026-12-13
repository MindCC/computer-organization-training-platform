# -*- coding: utf-8 -*-
"""计算机组成原理增值评价报告生成器（芯游记 ChipQuest 实训平台）

从平台 SQLite 数据库读取学习数据，按「教学模块」与「课程目标」两条口径
计算每个学生的增值（进步幅度），输出教师可直接使用的 HTML 报告。

用法：
    python scripts/value_added_report.py [数据库路径] [输出HTML路径] [--demo]

    --demo  用确定性扰动模拟「复测」数据，演示四个课程目标增值出数后的报告形态
            （不写回数据库，仅用于验证报表链路与版式）

默认：
    数据库 = 项目根目录 preview-classroom.sqlite
    输出   = output/value-added-report.html
    打标表 = data/challenge-objective-map.csv（可用 Excel 直接编辑后重跑）

两种口径：
  1) 教学模块口径（7 个模块，与教材章节对应）—— 回答「哪一章教得没效果」
  2) 课程目标口径（4 个课程目标，与教学大纲表 3 考核权重对应）—— 回答「哪个毕业要求
     指标点的达成在进步」；权重取大纲：目标1 20% / 目标2 40% / 目标3 20% / 目标4 20%

计算口径（详见 docs/value-added-evaluation-2026-10-23.md）：
  - 基线     = 该单元内各挑战「首次尝试得分」的加权均值
  - 终点     = 该单元内各挑战「最终最佳得分」的加权均值
  - 简单增值 = 终点 - 基线（原始分，0~100）
  - 排名增值 = 基线排名 -> 终点排名的变化（正数=名次上升）
  - 残差增值 = 终点Z分 - 回归预测Z分（控制起点差异，n>=8 时计算）
  - 增值分   = 50 + 2 × 简单增值，截断到 0~100（50 分=原地踏步，用于雷达图）

数据就绪度规则：只有当某单元存在「同一挑战的多次尝试」（即复测）时，该单元才计入
增值统计；仅有一次测量的单元标记「待复测」，不产出误导性的 0 增值。
仅统计学生角色账号；学生未尝试的单元不纳入其均值。
"""
import csv
import math
import os
import sqlite3
import sys
from collections import defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ARGS = [a for a in sys.argv[1:] if not a.startswith("--")]
DEMO = "--demo" in sys.argv

DB_PATH = ARGS[0] if len(ARGS) > 0 else os.path.join(ROOT, "preview-classroom.sqlite")
OUT_PATH = ARGS[1] if len(ARGS) > 1 else os.path.join(
    ROOT, "output", "value-added-report-demo.html" if DEMO else "value-added-report.html")
MAP_PATH = os.path.join(ROOT, "data", "challenge-objective-map.csv")

# 课程目标元数据（与教学大纲表 3 一致）
OBJ_META = [
    ("obj1", "目标1", "指标点1-2", 0.20, "系统层次与作用分析",
     "作业 5% + 测验 5% + 期末 10%"),
    ("obj2", "目标2", "指标点1-3", 0.40, "定量推演与性能分析",
     "作业 15% + 测验 5% + 期末 20%"),
    ("obj3", "目标3", "指标点2-2", 0.20, "框图/时序/数据流表达",
     "专题报告 10% + 期末 10%"),
    ("obj4", "目标4", "指标点3-1", 0.20, "方案比较与设计方法",
     "专题报告 10% + 期末 10%"),
]
OBJ_KEYS = [m[0] for m in OBJ_META]
OBJ_LABEL = {m[0]: m[1] for m in OBJ_META}
OBJ_WEIGHT = {m[0]: m[3] for m in OBJ_META}

MOD_SHORT_MAP = {
    "逻辑门与组合电路": "逻辑电路",
    "加法器与运算器": "运算器",
    "数制与补码": "数制补码",
    "存储与寻址": "存储寻址",
    "指令与CPU执行": "指令CPU",
    "整机与数据流": "整机数据流",
    "装机综合应用": "装机综合",
}
for _m in OBJ_META:
    MOD_SHORT_MAP.setdefault(_m[0], _m[1])


# ---------- 打标表 ----------

def load_map(path=MAP_PATH):
    """读取「关卡 -> 课程目标」打标表；返回 (chmap, mod_order)。"""
    if not os.path.isfile(path):
        raise SystemExit(f"[ERR] 缺少打标表：{path}")
    with open(path, encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))
    if not rows:
        raise SystemExit(f"[ERR] 打标表为空：{path}")
    obj_cols = [k for k in rows[0] if k.startswith("obj")]
    obj_cols.sort(key=lambda k: int(k[3]))
    chmap, mod_order = {}, []
    for r in rows:
        ch = (r.get("challenge_id") or "").strip()
        if not ch:
            continue
        w = {}
        for i, col in enumerate(obj_cols):
            key = OBJ_KEYS[i] if i < len(OBJ_KEYS) else f"obj{i + 1}"
            try:
                w[key] = float(r.get(col) or 0)
            except ValueError:
                w[key] = 0.0
        mod = (r.get("module") or "未分类").strip()
        if mod not in mod_order:
            mod_order.append(mod)
        chmap[ch] = {
            "name": (r.get("challenge_name") or ch).strip(),
            "module": mod,
            "chapter": (r.get("chapter") or "").strip(),
            "w": w,
            "basis": (r.get("标注依据") or "").strip(),
        }
    return chmap, mod_order


# ---------- 数据读取 ----------

def load_data(con, chmap):
    students = {r[0]: r[1] for r in con.execute(
        "SELECT id, display_name FROM users WHERE role='student' AND status!='disabled'")}
    first = {}                    # (sid, ch) -> (首次得分, 时间)
    best = {}                     # (sid, ch) -> 最佳得分
    n_ch_att = defaultdict(int)   # (sid, ch) -> 尝试次数
    for sid, ch, score, ts in con.execute(
            "SELECT student_id, challenge_id, score, created_at FROM challenge_attempts "
            "ORDER BY created_at"):
        if sid not in students or ch not in chmap:
            continue
        key = (sid, ch)
        n_ch_att[key] += 1
        if key not in first or ts < first[key][1]:
            first[key] = (score, ts)
        if key not in best or score > best[key]:
            best[key] = score
    # progress 表兜底（覆盖未走 attempt 通道的记录）
    for sid, ch, bs in con.execute(
            "SELECT student_id, challenge_id, best_score FROM student_progress WHERE best_score>0"):
        if sid in students and ch in chmap:
            key = (sid, ch)
            best[key] = max(best.get(key, 0), bs)
            first.setdefault(key, (bs, "1970-01-01"))
            n_ch_att.setdefault(key, 1)
    if DEMO:
        first, best, n_ch_att = _simulate_retest(first, best, n_ch_att, students)
    return students, first, best, n_ch_att


def _simulate_retest(first, best, n_ch_att, students):
    """演示用：为每个单元补一条「复测」记录，模拟数据积累后的形态。
    确定性伪随机，保证每次运行结果一致。"""
    f2, b2, n2 = dict(first), dict(best), defaultdict(int, n_ch_att)
    for (sid, ch), (bs, _) in first.items():
        seed = abs(hash((sid, ch))) % 9973
        effort = sum(ord(c) for c in str(students.get(sid, ""))) % 7   # 学生努力度伪随机
        grow = -3 + (seed % 13) + effort * 1.4                          # -3 ~ +19 分
        b2[(sid, ch)] = max(0.0, min(100.0, best.get((sid, ch), bs) + grow))
        n2[(sid, ch)] = max(2, n_ch_att.get((sid, ch), 1) + 1)
    return f2, b2, n2


# ---------- 聚合 ----------

def aggregate_module(students, first, best, n_ch_att, chmap, mod_order):
    """按学生×教学模块聚合；元组 = (基线, 终点, 是否含复测)。"""
    base = defaultdict(lambda: defaultdict(list))
    end = defaultdict(lambda: defaultdict(list))
    ntry = defaultdict(lambda: defaultdict(lambda: [0, 0]))
    for (sid, ch), (bs, _) in first.items():
        mod = chmap[ch]["module"]
        base[sid][mod].append(bs)
        end[sid][mod].append(best.get((sid, ch), bs))
        cell = ntry[sid][mod]
        cell[0] += n_ch_att.get((sid, ch), 1)
        cell[1] += 1
    agg = {}
    for sid in students:
        mods = {}
        for mod in base[sid]:
            b = sum(base[sid][mod]) / len(base[sid][mod])
            e = sum(end[sid][mod]) / len(end[sid][mod])
            t, k = ntry[sid][mod]
            mods[mod] = (b, e, t > k)
        if mods:
            agg[sid] = mods
    return agg


def aggregate_objective(students, first, best, n_ch_att, chmap):
    """按学生×课程目标加权聚合；元组 = (基线, 终点, 是否有复测, 权重合计)。"""
    base = defaultdict(lambda: defaultdict(float))
    end = defaultdict(lambda: defaultdict(float))
    wsum = defaultdict(lambda: defaultdict(float))
    paired = defaultdict(lambda: defaultdict(bool))
    for (sid, ch), (bs, _) in first.items():
        for obj, w in chmap[ch]["w"].items():
            if w <= 0 or obj not in OBJ_KEYS:
                continue
            base[sid][obj] += w * bs
            end[sid][obj] += w * best.get((sid, ch), bs)
            wsum[sid][obj] += w
            if n_ch_att.get((sid, ch), 1) > 1:
                paired[sid][obj] = True
    agg = {}
    for sid in students:
        d = {}
        for obj, ws in wsum[sid].items():
            if ws <= 0:
                continue
            d[obj] = (base[sid][obj] / ws, end[sid][obj] / ws, paired[sid][obj], ws)
        if d:
            agg[sid] = d
    return agg


def coverage(chmap):
    """各课程目标的打标覆盖：主权重关卡数 / 次权重关卡数 / 权重合计。"""
    cov = {o: {"primary": 0, "secondary": 0, "w": 0.0} for o in OBJ_KEYS}
    for info in chmap.values():
        for obj in OBJ_KEYS:
            w = info["w"].get(obj, 0.0)
            if w >= 1.0:
                cov[obj]["primary"] += 1
            elif w > 0:
                cov[obj]["secondary"] += 1
            cov[obj]["w"] += w
    return cov


def zscores(vals):
    n = len(vals)
    mean = sum(vals) / n
    var = sum((v - mean) ** 2 for v in vals) / n
    sd = var ** 0.5
    if sd < 1e-9:
        return [0.0] * n, mean, sd
    return [(v - mean) / sd for v in vals], mean, sd


def residual_va(sid_list, b_list, e_list):
    """残差增值：终点Z - 回归(基线Z)预测。n<8 返回 None。"""
    n = len(sid_list)
    if n < 8:
        return None
    bz, _, _ = zscores(b_list)
    ez, _, _ = zscores(e_list)
    mb, me = sum(bz) / n, sum(ez) / n
    sxy = sum((bz[i] - mb) * (ez[i] - me) for i in range(n))
    sxx = sum((b - mb) ** 2 for b in bz)
    slope = sxy / sxx if sxx > 1e-9 else 0.0
    intercept = me - slope * mb
    return {sid_list[i]: ez[i] - (slope * bz[i] + intercept) for i in range(n)}


def rank_map(sid_list, vals):
    order = sorted(range(len(sid_list)), key=lambda i: -vals[i])
    ranks = [0] * len(sid_list)
    for pos, i in enumerate(order):
        ranks[i] = pos + 1
    return dict(zip(sid_list, ranks))


# ---------- 可视化 ----------

def cell_color(d):
    if d is None:
        return "#F1EFE8", "#888780"
    if d >= 20:
        return "#FCEBEB", "#A32D2D"     # 进步大 -> 红（中式：红=好）
    if d >= 5:
        return "#FAEEDA", "#854F0B"
    if d > -5:
        return "#F1EFE8", "#444441"
    if d > -20:
        return "#EAF3DE", "#3B6D11"
    return "#E1F5EE", "#0F6E56"


def va_score(d):
    """原始分差 -> 0~100 的增值分（50=原地踏步，便于雷达图与家长沟通）。"""
    return max(0.0, min(100.0, 50 + 2 * d))


def radar_svg(values, labels, max_r=100):
    n = len(labels)
    cx = cy = 110
    R = 72
    pts, grid = [], []
    for i in range(n):
        ang = -math.pi / 2 + i * 2 * math.pi / n
        pts.append((cx + R * values[i] / max_r * math.cos(ang),
                    cy + R * values[i] / max_r * math.sin(ang)))
    for ring in (0.25, 0.5, 0.75, 1.0):
        g = " ".join(f"{cx + R*ring*math.cos(-math.pi/2 + i*2*math.pi/n):.1f},"
                     f"{cy + R*ring*math.sin(-math.pi/2 + i*2*math.pi/n):.1f}" for i in range(n))
        grid.append(f'<polygon points="{g}" fill="none" stroke="#B4B2A9" stroke-width="0.5"/>')
    axis = "".join(
        f'<line x1="{cx}" y1="{cy}" x2="{cx + R*math.cos(-math.pi/2 + i*2*math.pi/n):.1f}" '
        f'y2="{cy + R*math.sin(-math.pi/2 + i*2*math.pi/n):.1f}" stroke="#B4B2A9" stroke-width="0.5"/>'
        for i in range(n))
    lab = []
    for i in range(n):
        ang = -math.pi / 2 + i * 2 * math.pi / n
        lx, ly = cx + (R + 10) * math.cos(ang), cy + (R + 10) * math.sin(ang)
        c = math.cos(ang)
        anchor = "start" if c > 0.7 else ("end" if c < -0.7 else "middle")
        lab.append(
            f'<text x="{lx:.1f}" y="{ly:.1f}" font-size="11" fill="#444441" '
            f'text-anchor="{anchor}" dominant-baseline="central">{labels[i]}</text>')
    poly = " ".join(f"{x:.1f},{y:.1f}" for x, y in pts)
    return (f'<svg viewBox="0 0 220 180" width="220" height="180" role="img">{"".join(grid)}{axis}'
            f'<polygon points="{poly}" fill="#F5C4B3" fill-opacity="0.55" stroke="#993C1D" stroke-width="1"/>'
            f'{"".join(lab)}</svg>')


def mark(w):
    if w >= 1.0:
        return '<span style="color:#993C1D;font-weight:500">●</span>'
    if w > 0:
        return '<span style="color:#C08A2E">○</span>'
    return '<span style="color:#D3D1C7">·</span>'


# ---------- HTML ----------

def build_html(students, agg_mod, agg_obj, chmap, mod_order):
    n_students = len(agg_obj)
    n_mods = len(mod_order)

    def obj_va(sid, obj):
        v = agg_obj.get(sid, {}).get(obj)
        if not v or not v[2]:
            return None
        return v[1] - v[0]

    def total_va(sid):
        """按大纲成绩占比加权（只统计有复测的目标，权重重归一）。"""
        num = den = 0.0
        for obj in OBJ_KEYS:
            d = obj_va(sid, obj)
            if d is None:
                continue
            w = OBJ_WEIGHT[obj]
            num += w * d
            den += w
        return num / den if den > 0 else None

    sids = sorted(agg_obj, key=lambda s: (total_va(s) is None, -(total_va(s) or 0)))
    va_of = {s: total_va(s) for s in sids}

    # —— 课程目标指标行 ——
    cov = coverage(chmap)
    cov_rows = []
    for key, label, point, weight, desc, exam in OBJ_META:
        c = cov[key]
        if c["primary"] >= 3:
            conf, color = "高", "#3B6D11"
        elif c["primary"] >= 1:
            conf, color = "中", "#854F0B"
        else:
            conf = "低（仅过程徽标）"
            color = "#A32D2D"
        cov_rows.append(
            f'<tr><td style="font-weight:500">{label}</td><td>{point}</td>'
            f'<td>{desc}</td><td>{weight:.0%}</td>'
            f'<td>{c["primary"]}</td><td>{c["secondary"]}</td>'
            f'<td style="color:{color};font-weight:500">{conf}</td><td>{exam}</td></tr>')

    # —— 关卡对照表 ——
    map_rows = []
    # 按模块 -> 关卡顺序输出
    for mod in mod_order:
        items = [(ch, info) for ch, info in chmap.items() if info["module"] == mod]
        for ch, info in items:
            cells = "".join(f"<td>{mark(info['w'].get(o, 0))}</td>" for o in OBJ_KEYS)
            map_rows.append(
                f'<tr><td style="font-family:ui-monospace,monospace;font-size:12px">{ch}</td>'
                f'<td style="text-align:left">{info["name"]}</td>'
                f'<td>{MOD_SHORT_MAP.get(mod, mod)}</td><td>{info["chapter"]}</td>'
                f'{cells}<td style="text-align:left;color:#5F5E5A">{info["basis"]}</td></tr>')

    # —— 课程目标增值表 ——
    obj_head = "".join(f"<th>{OBJ_LABEL[o]}<br><span style='font-weight:400;color:#888780'>"
                       f"{OBJ_WEIGHT[o]:.0%}</span></th>" for o in OBJ_KEYS)
    obj_rows = []
    for sid in sids:
        cells = []
        for obj in OBJ_KEYS:
            d = obj_va(sid, obj)
            if d is None:
                cells.append('<td style="color:#888780">待复测</td>')
            else:
                bg, fg = cell_color(d)
                cells.append(f'<td style="background:{bg};color:{fg};font-weight:500">{d:+.1f}</td>')
        tv = va_of[sid]
        if tv is None:
            total_cell = '<td style="color:#888780">待复测</td>'
        else:
            bg, fg = cell_color(tv)
            total_cell = f'<td style="background:{bg};color:{fg};font-weight:500">{tv:+.1f}</td>'
        obj_rows.append(f'<tr><td style="font-weight:500">{students[sid]}</td>'
                        f'{"".join(cells)}{total_cell}</tr>')

    # —— 模块热力表（保留原口径）——
    def mod_total_va(sid):
        ds = [e - b for b, e, p in agg_mod[sid].values() if p]
        return sum(ds) / len(ds) if ds else None

    mod_sids = sorted(agg_mod, key=lambda s: (mod_total_va(s) is None, -(mod_total_va(s) or 0)))
    b_avg = {s: sum(v[0] for v in agg_mod[s].values()) / len(agg_mod[s]) for s in mod_sids}
    e_avg = {s: sum(v[1] for v in agg_mod[s].values()) / len(agg_mod[s]) for s in mod_sids}
    rank_b = rank_e = None
    if any(mod_total_va(s) is not None for s in mod_sids):
        rank_b = rank_map(mod_sids, [b_avg[s] for s in mod_sids])
        rank_e = rank_map(mod_sids, [e_avg[s] for s in mod_sids])
    base_l = [b_avg[s] for s in mod_sids]
    end_l = [e_avg[s] for s in mod_sids]
    resid = residual_va(mod_sids, base_l, end_l)
    mod_va_list = []
    for mod in mod_order:
        ds = [agg_mod[s][mod][1] - agg_mod[s][mod][0]
              for s in mod_sids if mod in agg_mod[s] and agg_mod[s][mod][2]]
        mod_va_list.append(f"{sum(ds)/len(ds):+.1f}" if ds else "待复测")

    heat_rows = []
    for sid in mod_sids:
        mods = agg_mod[sid]
        cells = []
        for mod in mod_order:
            if mod in mods:
                b, e, paired = mods[mod]
                if paired:
                    d = e - b
                    bg, fg = cell_color(d)
                    cells.append(f'<td style="background:{bg};color:{fg}" '
                                 f'title="{mod} 基线{b:.0f} → 终点{e:.0f}">{d:+.0f}</td>')
                else:
                    cells.append(f'<td style="color:#888780" title="{mod} 仅一次测量，待复测">待</td>')
            else:
                cells.append('<td style="color:#B4B2A9">·</td>')
        if rank_b:
            rk = rank_e[sid] - rank_b[sid]
            rk_txt = f"▲{rk}" if rk > 0 else (f"▼{-rk}" if rk < 0 else "—")
            rk_color = "#A32D2D" if rk > 0 else ("#3B6D11" if rk < 0 else "#888780")
        else:
            rk_txt, rk_color = "—", "#888780"
        resid_txt = f"{resid[sid]:+.2f}" if resid and sid in resid else "—"
        mv = mod_total_va(sid)
        if mv is not None:
            bg, fg = cell_color(mv)
            va_cell = f'<td style="background:{bg};color:{fg};font-weight:500">{mv:+.1f}</td>'
        else:
            va_cell = '<td style="color:#888780">待复测</td>'
        heat_rows.append(
            f'<tr><td style="font-weight:500">{students[sid]}</td>'
            f'<td>{b_avg[sid]:.1f}</td><td>{e_avg[sid]:.1f}</td>{va_cell}'
            f'<td style="color:{rk_color}">{rk_txt}</td><td>{resid_txt}</td>'
            f'<td>{len(mods)}/{n_mods}</td>{"".join(cells)}</tr>')

    # —— 四目标雷达图 ——
    radars = []
    for sid in sids:
        vals, foot = [], []
        for obj in OBJ_KEYS:
            d = obj_va(sid, obj)
            if d is None:
                vals.append(50.0)
                foot.append(f"{OBJ_LABEL[obj]} 待复测")
            else:
                vals.append(va_score(d))
                foot.append(f"{OBJ_LABEL[obj]} {d:+.1f} 分")
        tv = va_of[sid]
        tv_txt = f"{tv:+.1f}" if tv is not None else "待复测"
        radars.append(
            f'<details><summary>{students[sid]}　'
            f'<span style="color:#888780">加权增值 {tv_txt}</span></summary>'
            f'<div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap">'
            f'{radar_svg(vals, [OBJ_LABEL[o] for o in OBJ_KEYS])}'
            f'<div style="font-size:13px;line-height:1.95">'
            f'{" · ".join(foot)}<br>'
            f'<span style="color:#888780">雷达图为增值分（50=原地踏步，100=进步 25 分）；'
            f'待复测目标以 50 占位</span></div></div></details>')

    # —— 班级层面汇总 ——
    class_obj = {}
    for obj in OBJ_KEYS:
        ds = [obj_va(s, obj) for s in sids]
        ds = [d for d in ds if d is not None]
        class_obj[obj] = (sum(ds) / len(ds), len(ds)) if ds else (None, 0)
    valid_tv = [v for v in va_of.values() if v is not None]
    class_va = f"{sum(valid_tv)/len(valid_tv):+.1f}" if valid_tv else "待复测"
    improved = f"{sum(1 for v in valid_tv if v > 0)}/{len(valid_tv)}" if valid_tv else "—"
    n_pairs_obj = sum(1 for s in sids for v in agg_obj[s].values() if v[2])
    n_units_obj = sum(len(agg_obj[s]) for s in sids)
    n_pairs_mod = sum(1 for s in mod_sids for (_, _, p) in agg_mod[s].values() if p)
    n_units_mod = sum(len(agg_mod[s]) for s in mod_sids)

    # —— 建议 ——
    advice = []
    for key, label, point, weight, desc, exam in OBJ_META:
        m, k = class_obj[key]
        if m is None:
            advice.append(f'<li><b>{label}（{desc}，占总评 {weight:.0%}）</b>：暂无复测数据，'
                          f'增值待出；该目标主责考核为 {exam}，可先用作业/报告评分补一条测量。</li>')
        else:
            verdict = "整体进步" if m > 3 else ("基本持平" if m > -3 else "整体退步，需复盘教学")
            advice.append(f'<li><b>{label}（{desc}，占总评 {weight:.0%}）</b>：'
                          f'覆盖 {k} 名学生，平均增值 {m:+.1f} 分 —— {verdict}。</li>')
    if not any(class_obj[o][0] is not None for o in OBJ_KEYS):
        advice.append('<li>当前所有课程目标均<b>只有一次测量</b>，未形成「前测—后测」对。'
                      '补齐路径：任务链「诊断」节点做前测、「检验/反思」节点做后测；'
                      '对未过关学生发布补练 + 不同题号复测；或用题库出 A/B 平行卷。'
                      '复测积累后重跑本脚本即自动出数。</li>')

    demo_banner = ('<p style="background:#FAEEDA;border-left:3px solid #C08A2E;padding:8px 12px;margin:12px 0">'
                   '<b>演示模式</b>：为使报表链路可见，本报告用确定性扰动<b>模拟</b>了复测数据，'
                   '数值不代表真实学情。去掉 <code>--demo</code> 参数即为真实数据报告。</p>') if DEMO else ""

    return f"""<!DOCTYPE html>
<html lang="zh"><head><meta charset="utf-8">
<title>计算机组成原理增值评价报告{'（演示）' if DEMO else ''}</title>
<style>
body{{font-family:system-ui,sans-serif;margin:24px auto;max-width:1180px;color:#2C2C2A;font-size:13px}}
h1{{font-size:16px;font-weight:500}} h2{{font-size:14px;font-weight:500;margin-top:30px}}
table{{border-collapse:collapse;width:100%}}
th,td{{border:0.5px solid #D3D1C7;padding:4px 8px;text-align:center}}
th{{background:#F1EFE8;font-weight:500}}
summary{{cursor:pointer;padding:5px 0;font-weight:500}}
.cards{{display:flex;gap:12px;flex-wrap:wrap;margin:12px 0}}
.card{{border:0.5px solid #D3D1C7;border-radius:12px;padding:10px 16px}}
.card b{{display:block;font-size:20px;font-weight:500}}
.mut{{color:#888780}}
code{{background:#F1EFE8;padding:1px 4px;border-radius:3px}}
</style></head><body>
<h1>计算机组成原理增值评价报告（芯游记实训平台数据）{'·演示模式' if DEMO else ''}</h1>
<p class="mut">口径：基线=单元内各关卡首次尝试得分（目标口径按打标权重加权）· 终点=最终最佳得分 · 红色=进步、绿色=退步（中式用色）·「待」=仅一次测量、待复测</p>
{demo_banner}
<div class="cards">
<div class="card"><b>{n_students}</b>参与学生</div>
<div class="card"><b>{len(OBJ_KEYS)}</b>课程目标</div>
<div class="card"><b>{n_mods}</b>教学模块</div>
<div class="card"><b>{n_pairs_obj}/{n_units_obj}</b>目标口径测量对</div>
<div class="card"><b>{class_va}</b>全班加权增值</div>
<div class="card"><b>{improved}</b>人总体进步</div>
</div>

<h2>一、关卡—课程目标对照表（打标结果）</h2>
<p class="mut">打标表可用 Excel 直接编辑 <code>data/challenge-objective-map.csv</code> 后重跑脚本，无需改代码。
●=主权重 1.0　○=次权重 0.5　·=不涉及。多标关卡在每个目标中各计一次权重。</p>
<table><thead><tr><th>关卡 ID</th><th>关卡名称</th><th>模块</th><th>章节</th>
<th>目标1</th><th>目标2</th><th>目标3</th><th>目标4</th><th>标注依据</th></tr></thead>
<tbody>{''.join(map_rows)}</tbody></table>

<h2>二、四个课程目标的打标覆盖与数据置信度</h2>
<p class="mut">置信度按「主权重关卡数」判定：≥3 为高、1—2 为中、0 为低（该目标平台证据薄弱，须靠作业/报告补测量）。</p>
<table><thead><tr><th>课程目标</th><th>指标点</th><th>能力内涵</th><th>占总评</th>
<th>主权重关卡</th><th>次权重关卡</th><th>数据置信度</th><th>主责考核环节</th></tr></thead>
<tbody>{''.join(cov_rows)}</tbody></table>

<h2>三、课程目标增值表（每生四目标）</h2>
<p class="mut">单元格=终点−基线（原始分，正=进步）。加权增值按大纲成绩占比（20/40/20/20）对已出数的目标重新归一。</p>
<table><thead><tr><th>学生</th>{obj_head}<th>加权增值</th></tr></thead>
<tbody>{''.join(obj_rows)}</tbody></table>

<h2>四、分模块增值热力表（终点−基线）</h2>
<p class="mut">模块口径回答「哪一章教得没效果」；与目标口径共用同一数据链，不重复采集。</p>
<table><thead><tr><th>学生</th><th>基线</th><th>终点</th><th>总体增值</th><th>排名变化</th>
<th>残差增值</th><th>覆盖</th>{''.join(f'<th>{MOD_SHORT_MAP.get(m, m)}</th>' for m in mod_order)}</tr>
<tr style="background:#FAEEDA"><td colspan="7" style="text-align:right;font-weight:500">全班模块均值增值</td>
{''.join(f'<td style="font-weight:500">{v}</td>' for v in mod_va_list)}</tr>
</thead><tbody>{''.join(heat_rows)}</tbody></table>

<h2>五、学生四目标增值雷达图</h2>
<p class="mut">点开逐人查看。雷达图为增值分（50=原地踏步），可与其他学生横向比较「强在哪一环、弱在哪一环」。</p>
{''.join(radars)}

<h2>六、教学决策建议（自动生成）</h2>
<ul>{''.join(advice)}</ul>
</body></html>"""


def main():
    chmap, mod_order = load_map()
    con = sqlite3.connect(DB_PATH)
    students, first, best, n_ch_att = load_data(con, chmap)
    agg_mod = aggregate_module(students, first, best, n_ch_att, chmap, mod_order)
    agg_obj = aggregate_objective(students, first, best, n_ch_att, chmap)
    html = build_html(students, agg_mod, agg_obj, chmap, mod_order)
    os.makedirs(os.path.dirname(OUT_PATH), exist_ok=True)
    with open(OUT_PATH, "w", encoding="utf-8") as f:
        f.write(html)
    n_pairs_obj = sum(1 for s in agg_obj for v in agg_obj[s].values() if v[2])
    n_units_obj = sum(len(v) for v in agg_obj.values())
    print(f"[OK] 打标表：{len(chmap)} 个关卡 / {len(mod_order)} 个模块")
    print(f"[OK] {len(agg_obj)} 名学生，输出 -> {OUT_PATH}")
    print(f"[OK] 目标口径前后测量对: {n_pairs_obj} / {n_units_obj}")
    if DEMO:
        print("[OK] 演示模式：数值为模拟复测结果，非真实学情")


if __name__ == "__main__":
    main()
