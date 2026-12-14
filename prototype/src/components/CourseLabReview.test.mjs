import test from 'node:test';
import assert from 'node:assert/strict';
import { REVIEW_PAGE_SIZE, filterReviewStudents, paginateReviewStudents } from './courseLabReviewList.js';

const students = n => Array.from({ length: n }, (_, i) => ({ id: i + 1, name: `学生${String(i + 1).padStart(2, '0')}`, username: `stu${String(i + 1).padStart(3, '0')}` }));

test('每页固定 20 人，页数按人数向上取整', () => {
  assert.equal(REVIEW_PAGE_SIZE, 20);
  assert.equal(paginateReviewStudents(students(0), 0).pageCount, 1, '空名单也至少 1 页，避免出现 0/0');
  assert.equal(paginateReviewStudents(students(19), 0).pageCount, 1);
  assert.equal(paginateReviewStudents(students(20), 0).pageCount, 1);
  assert.equal(paginateReviewStudents(students(21), 0).pageCount, 2);
  assert.equal(paginateReviewStudents(students(105), 0).pageCount, 6);
});

test('分页切片边界：首页、中间页、末页余数', () => {
  const list = students(45);
  const first = paginateReviewStudents(list, 0);
  assert.equal(first.rows.length, 20);
  assert.equal(first.rows[0].username, 'stu001');
  assert.equal(first.current, 0);

  const second = paginateReviewStudents(list, 1);
  assert.equal(second.rows.length, 20);
  assert.equal(second.rows[0].username, 'stu021');

  const last = paginateReviewStudents(list, 2);
  assert.equal(last.rows.length, 5, '45 人第 3 页只剩 5 人');
  assert.equal(last.rows[0].username, 'stu041');
});

test('页码越界收敛到末页，负数视为首页', () => {
  const list = students(45);
  assert.equal(paginateReviewStudents(list, 99).current, 2, '超出页数回到末页');
  assert.equal(paginateReviewStudents(list, 99).rows[0].username, 'stu041');
  assert.equal(paginateReviewStudents(list, -3).current, 0, '负数归位首页');
});

test('关键字按姓名或学号过滤，大小写与空白不敏感', () => {
  const list = [
    { id: 1, name: '张晓明', username: 'zhangxm' },
    { id: 2, name: '李明', username: 'liming' },
    { id: 3, name: '欧阳晓明', username: 'ouyangxm' },
  ];
  assert.equal(filterReviewStudents(list, '晓明').length, 2, '中文按姓名子串匹配');
  assert.equal(filterReviewStudents(list, 'ZHANG').length, 1, '英文不区分大小写');
  assert.equal(filterReviewStudents(list, '  ming  ').length, 1, '首尾空白被忽略');
  assert.equal(filterReviewStudents(list, '').length, 3, '空关键字返回全部');
  assert.equal(filterReviewStudents(list, '   ').length, 3, '纯空白等同未筛选');
  assert.equal(filterReviewStudents(list, '不存在').length, 0);
});

test('过滤后再分页：结果数变化时页码同步收敛', () => {
  const list = students(45);
  const page3 = paginateReviewStudents(list, 2);
  assert.equal(page3.current, 2);

  // 筛选后只剩 3 人，原先在第 3 页的状态必须回到首页，不能停留在空页
  const filtered = filterReviewStudents(list, '学生01');
  const afterFilter = paginateReviewStudents(filtered, 2);
  assert.equal(filtered.length, 1);
  assert.equal(afterFilter.pageCount, 1);
  assert.equal(afterFilter.current, 0);
  assert.equal(afterFilter.rows.length, 1);
});

test('缺失姓名或学号的学生不会让过滤抛错', () => {
  const list = [{ id: 1 }, { id: 2, name: null, username: undefined }, { id: 3, name: '王五', username: 'wangwu' }];
  assert.doesNotThrow(() => filterReviewStudents(list, '王'));
  assert.equal(filterReviewStudents(list, '王').length, 1);
  assert.equal(filterReviewStudents(list, '').length, 3);
});