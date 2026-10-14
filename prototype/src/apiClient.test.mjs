import test from "node:test";
import assert from "node:assert/strict";

import { api, apiRequest, ApiError } from "./apiClient.js";

test('stage validation errors preserve the failing node so the editor can select it',async()=>{
  const originalFetch=globalThis.fetch;
  try{
    globalThis.fetch=async()=>new Response(JSON.stringify({error:{code:'INVALID_TASK',message:'第7个环节：请至少选择1道题目',stageId:'step-check',stageIndex:6}}),{status:400,headers:{'content-type':'application/json'}});
    await assert.rejects(()=>apiRequest('/api/teacher/task-library',{method:'POST',body:'{}'}),error=>error instanceof ApiError&&error.stageId==='step-check'&&error.stageIndex===6&&error.status===400);
  }finally{globalThis.fetch=originalFetch;}
});

test('legacy HTTP errors retain their status so expired sessions differ from service failures',async()=>{
  const originalFetch=globalThis.fetch;
  try {
    for(const status of [401,503]) {
      globalThis.fetch=async()=>new Response(JSON.stringify({error:status===401?'请先登录':'服务暂时不可用'}),{status,headers:{'content-type':'application/json'}});
      await assert.rejects(()=>apiRequest('/api/auth/me'),error=>error instanceof ApiError && error.status===status);
    }
  } finally {globalThis.fetch=originalFetch;}
});

test("does not retry a failed POST because it may already have changed server state", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    throw new TypeError("response lost after server commit");
  };
  try {
    await assert.rejects(
      () => apiRequest("/api/student/notes", { method: "POST", body: JSON.stringify({ content: "draft" }) }),
      /response lost/,
    );
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("真题卷上传只声明卷子归类与年份，不额外发送其他头部", async () => {
  const originalFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, options) => {
    seen.push({ url: String(url), headers: options?.headers ?? {} });
    return new Response(JSON.stringify({ document: { id: 1 } }), { status: 201, headers: { "content-type": "application/json" } });
  };
  try {
    const file = new File([new Uint8Array([1, 2, 3])], "2018-408-真题卷.txt", { type: "text/plain" });
    await api.uploadKnowledgeDocument(file, { paper: { year: 2018 } });
    assert.equal(seen.length, 1);
    assert.match(seen[0].url, /knowledge\/upload$/);
    assert.equal(seen[0].headers["x-paper-collection"], "exam-paper");
    assert.equal(seen[0].headers["x-paper-year"], "2018");
    assert.equal(seen[0].headers["x-file-name"], encodeURIComponent("2018-408-真题卷.txt"));

    // 普通资料不得带上卷子头部，否则会被误归类为真题卷
    seen.length = 0;
    await api.uploadKnowledgeDocument(file);
    assert.equal(seen[0].headers["x-paper-collection"], undefined);
    assert.equal(seen[0].headers["x-paper-year"], undefined);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("真题卷提取与入库打到教师端点，入库请求只带 questions", async () => {
  const originalFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, options) => {
    seen.push({ url: String(url), method: options?.method ?? "GET", body: options?.body });
    return new Response(JSON.stringify(options?.method === "POST" ? { result: { imported: 1 } } : { candidates: [] }),
      { status: options?.method === "POST" ? 201 : 200, headers: { "content-type": "application/json" } });
  };
  try {
    await api.extractExamPaperQuestions(9);
    assert.match(seen[0].url, /\/api\/teacher\/knowledge\/documents\/9\/questions$/);
    assert.equal(seen[0].method, "GET");

    await api.commitExamPaperQuestions(9, [{ chapterId: "ch4", stem: "题干" }]);
    assert.match(seen[1].url, /\/api\/teacher\/knowledge\/documents\/9\/questions$/);
    assert.equal(seen[1].method, "POST");
    assert.deepEqual(JSON.parse(seen[1].body), { questions: [{ chapterId: "ch4", stem: "题干" }] });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
