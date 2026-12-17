# Orahako × Yuzu Jukebox (`community.yuzu-jukebox`)

面向 [Orahako（酸橙盒）](https://github.com/Youwenqwq/orahako) 的 [Yuzu Jukebox](https://github.com/Youwenqwq/yuzu-jukebox) 插件（`kind: "feature"`，`providerIndependent: true`，要求 Orahako `>= 0.15.0-canary.20`），无需教务登录即可独立运行。

## 核心功能

- **同步听歌与校时**：`ClockSync`（5 轮 `ping`/`pong` 校准）+ `AudioRenderer` + `DriftCorrector`（`>150ms` 自动纠偏），支持进房自动出声、本地暂停/静音/音量调节、自动播放拦截恢复及 `MediaSession` 同步。
- **实时展示与全屏播放器**：房间封面、进度、点歌人与双语 LRC 歌词（自动居中、手动浏览暂停跟随 5 秒、控制者可点击跳转），支持 Dialog 全屏视口播放器，以及非原生音源跨平台歌词自动识别、手动搜索/预览/绑定、时间偏移微调、自定义 LRC 导入与 `lyrics.changed` 实时同步。
- **点歌、曲库与电台**：多音源分类搜歌与钻取、7 天热门与个人历史、歌单管理/导入/整单点歌、队列排序，以及按服务端 `capabilities` 渲染的播控与电台模式。
- **宿主集成与管理后台**：主页面、移动浮条/桌面底栏播放器、首页卡片、主题联动及原生电池优化入口。支持 `shell.dock` 的 Shell 会统一为底栏留出空间；移动端在点歌页外使用悬浮球。普通用户支持 OIDC 设备码登录；后台支持房间策略、音源凭据/扫码、缓存驱逐、播放器命令/遥测、集成和外部账号绑定码。
- **安全存储与边界**：预置 `jukebox.yuna.welain.com`，支持自定义服务器；已确认的会话及房间密码存放在宿主 `secure` 存储。非敏感草稿节流保存，临时管理员/房间/音源凭据不写入草稿；退出会吊销会话。原生后台音频、沉浸式系统栏及安全存储失败通知仍需宿主支持。

## 开发与架构要点

- **核心目录**：`src/index.tsx`（插件注册）、`src/controller.ts`（状态聚合）、`src/protocol/`（`/ws/v1` 状态机、`ClockSync`、`QueueReplica`）、`src/player/`（音频渲染、`DriftCorrector`、LRC 解析）、`src/api/`（统一通过 `ctx.http.send(..., { transport: "direct" })` 直连 REST，Android 端自动走 `CapacitorHttp`）、`src/pages/` & `src/admin.tsx`（UI 页面）。
- **兼容约束**：单测基于 Node 24 原生 `--experimental-strip-types` 运行，源码避免使用 TS 参数属性语法；`manifest.json` 已声明 `customHosts: true`，支持用户填写自建服务器地址及动态 OIDC issuer（`hosts` 仅预置官方实例）。

## 构建与打包

环境要求：**Node.js >= 24**

```bash
npm install
npm run check
```

- `npm run typecheck`：`tsc --noEmit`
- `npm run test`：`node --test --experimental-strip-types tests/*.test.ts`
- `npm run pack` 生成 `artifacts/community.yuzu-jukebox-1.3.0.zip`，可在 Orahako「我的 → 插件 → 安装 ZIP」直接侧载。

架构及宿主边界见 [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md)。
