/** 实验台共用紧凑标题栏与抽屉外壳：不改变画布实例，只统一高度、开合与关闭控件。 */
export function LabCompactBar({ as: Tag = "header", className = "", label, children, ...rest }) {
  return (
    <Tag className={`lab-compact-bar ${className}`.trim()} aria-label={label} data-lab-compact-bar {...rest}>
      {children}
    </Tag>
  );
}

export function DrawerToggle({ open, controls, className = "", children, ...rest }) {
  return (
    <button type="button" className={`lab-drawer-toggle ${className}`.trim()} aria-expanded={open} aria-controls={controls} {...rest}>
      {children}
    </button>
  );
}

export function LabDrawer({ as: Tag = "aside", id, label, open, onClose, closeLabel = "收起面板", showClose = true, className = "", children, ...rest }) {
  return (
    <Tag id={id} className={`lab-drawer ${className}`.trim()} aria-label={label} data-lab-drawer="true" data-testid="lab-drawer" hidden={!open} {...rest}>
      {showClose && onClose ? (
        <button type="button" className="lab-drawer-close" aria-label={closeLabel} onClick={onClose}>×</button>
      ) : null}
      {children}
    </Tag>
  );
}
