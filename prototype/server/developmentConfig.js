import { resolvePublicBaseUrl } from "./runtimeConfig.js";

const publicBaseUrl = resolvePublicBaseUrl();
if (publicBaseUrl) process.env.PUBLIC_BASE_URL = publicBaseUrl;

// 保活：Windows 本地开发环境下，app.listen 的句柄未必能独自撑住事件循环，
// 异步初始化（演示账号等）结束后进程会自然退出（exit 0）。这里放一个不执行
// 任何工作的常驻定时器，确保开发服务持续监听，不对业务逻辑产生任何影响。
const keepAlive = setInterval(() => {}, 60_000);
void keepAlive;
