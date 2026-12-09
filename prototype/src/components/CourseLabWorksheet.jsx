export function CourseLabWorksheet({ worksheet, entries, onEdit, cpu, alu }) {
  const fillMeasured = () => {
    const measured = worksheet.rows.flatMap(row => row.slice(1)).filter(cell => typeof cell === "object" && cell.value);
    onEdit({ ...entries, ...Object.fromEntries(measured.map(cell => [cell.key, cell.value])) });
  };

  return <section className="cl-report-worksheet" aria-label={worksheet.title}>
    <div className="cl-worksheet-heading">
      <h3>{worksheet.title}</h3>
      {cpu && <button className="ghost-button" type="button" onClick={fillMeasured}>填入实测</button>}
    </div>
    <p>{alu ? "从 F7 到 F0 依次读灯，亮填 1，灭填 0。每格填 8 位，提交后由系统核对。" :
      cpu ? "跟着控存指示灯填写。可用「填入实测」抄入已观察到的控制字。" : "实测自动带入。可以提前填写，系统会与本次实测核对。"}</p>
    <div className="cl-table-wrap">
      <table aria-label={worksheet.title}>
        <thead><tr>{worksheet.columns.map(column => <th key={column} scope="col">{column}</th>)}</tr></thead>
        <tbody>{worksheet.rows.map(([label, ...cells]) => <tr key={label}>
          <th scope="row">{label}</th>
          {cells.map((cell, i) => <td key={i}>{typeof cell === "object" ? <input
            aria-label={cell.label} aria-invalid={Boolean(entries[cell.key] && cell.value && entries[cell.key] !== cell.value)}
            inputMode={cell.maxLength > 2 ? "numeric" : "text"} maxLength={cell.maxLength}
            value={entries[cell.key] ?? (cpu || alu ? "" : cell.value)}
            onChange={event => {
              const value = cell.maxLength > 2 ? event.target.value.replace(/[^01]/g, "") : event.target.value.toUpperCase().replace(/[^0-9A-F]/g, "");
              onEdit({ ...entries, [cell.key]: value });
            }} /> : cell}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
  </section>;
}
