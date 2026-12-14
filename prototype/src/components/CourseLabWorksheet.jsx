import { Fragment } from "react";

export function CourseLabWorksheet({ worksheet, entries, onEdit, cpu, alu }) {
  const fillMeasured = () => {
    const measured = worksheet.rows.flatMap(row => row.slice(1)).filter(cell => typeof cell === "object" && cell.value);
    onEdit({ ...entries, ...Object.fromEntries(measured.map(cell => [cell.key, cell.value])) });
  };

  return <section className="cl-report-worksheet" aria-label={worksheet.title}>
    <div className="cl-worksheet-heading">
      <h3>{worksheet.title}</h3>
      {cpu && <button className="ghost-button" type="button" onClick={fillMeasured}
        disabled={!worksheet.rows.some(row => row[1]?.value)}>填入实测</button>}
    </div>
    <p>{alu ? "每行 S3～S0 后面就是这组码的算式（算术写在 M=0，逻辑写在 M=1）。先对算式，再拨开关，最后从 F7 到 F0 读灯，亮填 1、灭填 0，每格 8 位。表里不给理论值：理论结果要自己按 A=65H、B=A7H 算出来再和灯态对。" :
      cpu ? "按 Q23 到 Q0 读灯。可用「填入实测」补入已有时钟记录的控制字。没有记录的地址需要先在画布走到该地址，再点一次 Start。" : "实测自动带入。可提前填写，清空后离开该格可恢复实测值。"}</p>
    {worksheet.notes?.length ? <details className="cl-worksheet-notes" open>
      <summary>运算器原理（先懂再读灯）</summary>
      <dl>{worksheet.notes.map(([term, text]) => <Fragment key={term}><dt>{term}</dt><dd>{text}</dd></Fragment>)}</dl>
    </details> : null}
    <div className="cl-table-wrap">
      <table aria-label={worksheet.title} className={worksheet.rowHints ? "cl-worksheet-with-hints" : undefined}>
        <thead><tr>{worksheet.columns.map(column => <th key={column} scope="col">{column}</th>)}</tr></thead>
        <tbody>{worksheet.rows.map(([label, ...cells]) => <tr key={label}>
          <th scope="row">{label}{worksheet.rowHints?.[label] ? <em>{worksheet.rowHints[label]}</em> : null}</th>
          {cells.map((cell, i) => <td key={i}>{typeof cell === "object" ? <><input
            aria-label={cell.label} aria-invalid={Boolean(entries[cell.key] && cell.value && entries[cell.key] !== cell.value)}
            inputMode={cell.maxLength > 2 ? "numeric" : "text"} maxLength={cell.maxLength}
            value={entries[cell.key] ?? (cpu || alu ? "" : cell.value)}
            onBlur={() => {
              if (cpu || alu || entries[cell.key] !== "") return;
              const next = { ...entries };
              delete next[cell.key];
              onEdit(next);
            }}
            onChange={event => {
              const value = cell.maxLength > 2 ? event.target.value.replace(/[^01]/g, "") : event.target.value.toUpperCase().replace(/[^0-9A-F]/g, "");
              onEdit({ ...entries, [cell.key]: value });
            }} />
            {entries[cell.key] && cell.value && entries[cell.key] !== cell.value &&
              <small className="cl-cell-mismatch">实测 {cell.value}</small>}
          </> : cell}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
  </section>;
}
