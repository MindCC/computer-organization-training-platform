import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { copyFile, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";

const captionHeight = 84;
const assTime = milliseconds => {
  const total = Math.max(0, Math.round(milliseconds / 10));
  const unit = number => String(number).padStart(2, "0");
  return `${Math.floor(total / 360000)}:${unit(Math.floor(total / 6000) % 60)}:${unit(Math.floor(total / 100) % 60)}.${unit(total % 100)}`;
};

function captionTrack(width, captions, segments) {
  const events = [];
  let offset = 0;
  for (const [start, end] of segments) {
    const active = captions.findLast(caption => caption.time <= start);
    const entries = [...(active ? [{ ...active, time: start }] : []),
      ...captions.filter(caption => caption.time > start && caption.time < end)];
    for (const [index, entry] of entries.entries()) {
      const next = entries[index + 1]?.time ?? end;
      const text = entry.text.replace(/[{}\\]/g, "").replace(/[\r\n]+/g, " ");
      events.push(`Dialogue: 0,${assTime(offset + entry.time - start)},${assTime(offset + next - start)},Caption,,0,0,0,,${text}`);
    }
    offset += end - start;
  }
  return `[Script Info]
ScriptType: v4.00+
PlayResX: ${width}
PlayResY: ${captionHeight}
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Caption,Microsoft YaHei,25,&H00FFFFFF,&H00FFFFFF,&H00101E31,&H00101E31,0,0,0,0,100,100,0,0,1,0,0,5,40,40,12,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${events.join("\n")}
`;
}

export async function createCourseLabRecording(page, directory, name, enabled) {
  const ffmpeg = enabled && process.env.QA_VIDEO_FFMPEG;
  const frames = [];
  const framesDir = ffmpeg && await mkdtemp(path.join(directory, "frames-"));
  const capture = ffmpeg && await page.context().newCDPSession(page);
  const start = Date.now();
  const chapters = [];
  const captions = [];
  const { width, height } = page.viewportSize();
  if (capture) {
    capture.on("Page.screencastFrame", ({ sessionId, data, metadata }) => {
      void capture.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
      const time = metadata.timestamp ? (metadata.timestamp * 1000 - start) : Date.now() - start;
      if (frames.length && time - frames.at(-1).time < 55) return;
      const filename = `${String(frames.length).padStart(6, "0")}.jpg`;
      frames.push({ time: Math.max(0, time), filename, written: writeFile(path.join(framesDir, filename), data, "base64") });
    });
    await capture.send("Page.startScreencast", { format: "jpeg", quality: 84, maxWidth: width, maxHeight: height });
  }
  return {
    async mark(message, focus, { chapter = false, pause = 950 } = {}) {
      if (!capture) return;
      if (focus) await focus.scrollIntoViewIfNeeded();
      const time = Date.now() - start;
      captions.push({ time, text: message });
      if (chapter) chapters.push({ start: time, title: message });
      await page.waitForTimeout(pause);
    },
    async showReport(filename, notes, image) {
      if (!capture) return;
      await page.evaluate(({ filename, notes, image }) => {
        const frame = document.createElement("div");
        frame.id = "course-lab-video-report";
        Object.assign(frame.style, { position: "fixed", inset: "0", zIndex: "2147483645", display: "grid", justifyItems: "center", padding: "3%", background: "white" });
        const heading = document.createElement("h2");
        heading.textContent = "Word 报告内容摘录 · " + filename;
        const board = document.createElement("img");
        board.src = image;
        board.alt = "实验报告电路截图";
        board.style.maxHeight = "60vh";
        frame.append(heading, board);
        for (const note of notes) {
          const p = document.createElement("p");
          p.textContent = note;
          frame.append(p);
        }
        document.body.append(frame);
      }, { filename, notes, image });
      await page.waitForTimeout(3200);
      await page.locator("#course-lab-video-report").evaluate(element => element.remove());
    },
    async save() {
      if (!capture) return;
      const end = Date.now() - start;
      await capture.send("Page.stopScreencast");
      await page.context().close();
      if (!frames.length) throw new Error("浏览器录制没有产生画面。");
      await writeFile(path.join(directory, name + ".json"), JSON.stringify(chapters, null, 2));
      await Promise.all(frames.map(frame => frame.written));
      const segments = name.startsWith("02-")
        ? chapters.map(({ start }, index) => [start, index === chapters.length - 1 ? end : start + 2500])
        : [[0, end]];
      const timeline = ["ffconcat version 1.0"];
      for (const [first, last] of segments) {
        const held = frames.findLast(frame => frame.time <= first) ?? frames[0];
        const selected = [{ ...held, time: first }, ...frames.filter(frame => frame.time > first && frame.time < last)];
        for (const [index, frame] of selected.entries()) {
          const duration = (selected[index + 1]?.time ?? last) - frame.time;
          timeline.push(`file '${frame.filename}'`, `duration ${(Math.max(1, duration) / 1000).toFixed(3)}`);
        }
      }
      timeline.push(timeline.at(-2));
      const input = path.join(framesDir, "timeline.ffconcat");
      await writeFile(input, timeline.join("\n") + "\n");
      const fonts = path.join(framesDir, "fonts");
      await mkdir(fonts);
      await copyFile(path.join(process.env.WINDIR ?? "C:\\Windows", "Fonts", "msyh.ttc"), path.join(fonts, "msyh.ttc"));
      await writeFile(path.join(framesDir, "captions.ass"), captionTrack(width, captions, segments));
      const videoFilter = `[0:v]fps=20,scale=${width}:${height}:flags=bicubic,setsar=1,format=yuv420p[ui];`
        + `color=c=0x101e31:s=${width}x${captionHeight}:r=20,ass=captions.ass:fontsdir=fonts,setsar=1,format=yuv420p[caption];`
        + "[ui][caption]vstack=inputs=2:shortest=1[out]";
      const encoder = spawn(ffmpeg, [
        "-hide_banner", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", input,
        "-filter_complex", videoFilter, "-map", "[out]", "-c:v", "libx264", "-threads", "4",
        "-preset", "veryfast", "-crf", "18", "-movflags", "+empty_moov+default_base_moof+frag_keyframe",
        "-f", "mp4", "pipe:1",
      ], { cwd: framesDir, windowsHide: true, stdio: ["ignore", "pipe", "inherit"] });
      const encoding = new Promise((resolve, reject) => {
        encoder.once("error", reject);
        encoder.once("close", code => code === 0 ? resolve() : reject(new Error(`视频编码失败（${code}）`)));
      });
      await Promise.all([encoding, pipeline(encoder.stdout, createWriteStream(path.join(directory, name + ".mp4")))]);
    },
  };
}
