// 课程实验复核表（教师端）的名单过滤与分页——纯函数，便于单测。
// 组件只负责渲染，避免把字符串比较和页码收敛散落在 JSX 里。

/** 每页人数。 */
export const REVIEW_PAGE_SIZE = 20;

/** 按姓名或学号过滤学生（大小写不敏感，首尾空白忽略）。 */
export function filterReviewStudents(list, keyword) {
  const query = String(keyword ?? '').trim().toLowerCase();
  if (!query) return list;
  return list.filter(student =>
    String(student?.name ?? '').toLowerCase().includes(query) ||
    String(student?.username ?? '').toLowerCase().includes(query));
}

/**
 * 分页切片。页数至少为 1（空名单也显示 1/1，不出现 0/0）；
 * 页码越界时收敛到末页，负数归位首页——筛选后人数变少时不会停在空页。
 */
export function paginateReviewStudents(list, page, pageSize = REVIEW_PAGE_SIZE) {
  const size = Math.max(1, pageSize);
  const pageCount = Math.max(1, Math.ceil(list.length / size));
  const current = Math.min(Math.max(0, page), pageCount - 1);
  return {
    pageCount,
    current,
    rows: list.slice(current * size, current * size + size),
  };
}