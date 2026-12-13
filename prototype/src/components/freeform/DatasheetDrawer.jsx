import { useMemo } from "react";
import { DATASHEET_FILES, DATASHEET_NOTE, LAB_HELP_FILE, datasheetCatalog } from "./datasheetCatalog.js";

const TITLE = {
  "74LS181": "74LS181 四位算术逻辑单元",
  "74LS245": "74LS245 八路总线收发器",
  "74LS273": "74LS273 八 D 触发器",
  "74LS374": "74LS374 八 D 触发器（三态）",
  "74LS163": "74LS163 同步四位计数器",
  "74LS139": "74LS139 双 2-4 译码器",
  RAM6116: "6116 2K×8 静态 RAM",
  EPROM2716C3: "2716 2K×8 EPROM（控存 24 位）",
  EPROM2716C4: "2716 2K×8 EPROM（控存 32 位）",
};

/**
 * 器件手册抽屉：画布上正在用的芯片排在最前，点开即在实验台内查看。
 *
 * 以前学生要查 74LS181 的 M/Cn 语义，只能退出实验台翻讲义 PDF；
 * 现在手册跟着画布走，且不打断接线。
 */
export function DatasheetDrawer({ presentTypes = [], onClose, open }) {
  const groups = useMemo(() => datasheetCatalog(presentTypes), [presentTypes]);
  if (!open) return null;
  return (
    <div className="ff-dialog-backdrop" onClick={onClose} role="presentation">
      <div
        aria-label="器件手册"
        aria-modal="true"
        className="ff-dialog ff-datasheet"
        onClick={event => event.stopPropagation()}
        role="dialog"
      >
        <div className="ff-dialog-head">
          <strong>器件手册</strong>
          <button aria-label="关闭器件手册" onClick={onClose} type="button">×</button>
        </div>
        <div className="ff-dialog-body">
          <p className="ff-dialog-row">{DATASHEET_NOTE}</p>
          {groups.map(group => (
            <section className="ff-datasheet-group" key={group.group}>
              <h4>{group.group}</h4>
              <ul>
                {group.items.map(item => (
                  <li className={item.onBoard ? "is-on-board" : ""} key={item.type}>
                    <a href={`/${DATASHEET_FILES[item.type]}`} rel="noreferrer" target="_blank">
                      {TITLE[item.type] ?? item.type}
                    </a>
                    {item.onBoard ? <em>画布上有</em> : null}
                    <code>{item.type}</code>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <section className="ff-datasheet-group">
            <h4>实验台操作</h4>
            <ul>
              <li><a href={`/${LAB_HELP_FILE}`} rel="noreferrer" target="_blank">虚拟实验台操作手册</a></li>
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}

export default DatasheetDrawer;
