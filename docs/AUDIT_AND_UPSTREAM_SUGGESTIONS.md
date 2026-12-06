# Orahako × Yuzu Jukebox 现状审计与上游支持建议

> 审计范围：本仓库 `community.yuzu-jukebox`（`v0.1.2`）源码与单测，结合 `.ref/orahako-main`（`@orahako/sdk@0.2.0`、`@orahako/cli@0.2.0`）以及 `.ref/yuzu-jukebox` / `.ref/yuzu-jukebox-webui` 对照检查。

## 修复状态（v1.0.0）

下方问题定位保留为原始审计记录，不代表当前源码仍存在这些问题。本仓库的 P0–P3 修复与可在现有 SDK 下实现的功能补齐已完成：共享 Store、WebView 兼容、协议与分页、播放生命周期与切房、权限与会话安全、管理功能、播放交互及可选宿主集成。

- 验证：`typecheck`、8 个受影响测试文件（60 项）、插件打包通过。
- 浏览器验证使用真实页面组件、共享 SDK Store、宿主样式与插件打包样式，覆盖权限、分页、口令、OIDC 入口与取消、拖拽、电台模式及管理操作；接口使用隔离测试夹具，不操作真实用户数据。
- 真实服务器联调、实体播放器及 Android 原生能力未在本次浏览器验证中认证。
- 第二部分仍是上游支持建议：没有修改 `.ref` 中的上游仓库，也没有提交上游 PR 或 Issue。原生后台音频、音频焦点、Deep Link/PKCE 等宿主限制仍需上游支持。

---

## 一、本仓库（`orahako-yuzu-jukebox`）不完善项与修复清单

### P0：严重 Bug / 崩溃与数据覆盖风险

| # | 问题 | 定位 | 根因与影响 | 修复建议 |
|---|---|---|---|---|
| 1 | **持久化 Store 被重复实例化 5 次** | `src/index.tsx:36,169,192,222,238` | 传入的是 `StoreDefinition`（`store: yuzuStore`）而非已创建的实例 `store`。Orahako 在注册 page/settings/slot 时若检测到 `StoreDefinition` 会再调一次 `.create()`（见 `orahako-main/packages/runtime/ui/src/index.ts:221-231`），导致 5 个互不共享内存态的实例共用同一个 `settings` 键：页面输入草稿会用旧快照覆写 controller 新写入的 `sessionToken`/`adminPassword`，设置页切换开关也不会即时同步到浮条。 | 4 处注册均改为传共享实例 `store: store`。 |
| 2 | **总览卡片缺少 `icon` / `defaultVisible`，打开布局编辑器会崩溃** | `src/index.tsx:254-267` | Orahako 的 `OverviewWidgetSpec` 要求提供 `icon` 与 `defaultVisible`；`overview/src/editor.tsx:170,227` 无条件渲染 `<Icon className="size-4" />`，缺失将直接触发 React 渲染崩溃，且默认不可见。 | 在 `registerWidget` 中补全 `icon: Disc3` 与 `defaultVisible: true`（并同步更新 `src/types/env.d.ts`）。 |
| 3 | **ES2024 `Promise.withResolvers` 在旧版 WebView 报错** | `src/auth/oidcDevice.ts:26`、`src/protocol/room_join.ts:18` | `@orahako/cli` 打包目标为 `chrome111`，而 `Promise.withResolvers` 需 Chrome 119+。在 Android WebView 111–118 上进房或 OIDC 登录会抛 `TypeError`。 | 替换为标准 `new Promise((resolve, reject) => ...)` 封装，并将 `tsconfig.json` `lib` 谨慎对齐目标运行环境。 |
| 4 | **`radioTracks()` 传参超过后端上限** | `src/api/library.ts:247` | 无参分支请求 `limit=200`，但 `yuzu-jukebox` 后端（`internal/httpapi/httpapi.go:1075`）硬限制 `limit <= 100`，直接返回 `400 bad_request`。 | 分页步长改为 `100`（并更新 `tests/library-pagination.test.ts`）。 |
| 5 | **`syncPlaylist()` / `detachPlaylist()` 返回值解包错配** | `src/api/library.ts:257-265` | 期望 `{ playlist }` 并返回 `raw.playlist`，而后端实际返回 `{ synced: number }` 与 `{ detached: string }`，导致返回值恒为 `undefined`。 | 对齐后端真实响应结构，并在调用方按需刷新歌单详情。 |
| 6 | **房间策略编辑会静默篡改/丢失服务端配置** | `src/admin.tsx:152-156,220-233,278` | ① `DEFAULT_POLICY.member_player_volume` 设为 `true`（后端 Go 零值为 `false`），保存任意房间会悄悄开启；② `queue_limits` 编辑了 `listener` 而非 `guest`/`room_admin`/`media_admin`；③ 浅合并 `policy` 会覆盖丢弃原有其他角色限额。 | 将默认值改为 `false`，补齐角色限额表单，参考官方 WebUI `mergeRoomPolicy` 对 `queue_limits` 做深合并。 |

---

### P1：协议细节、音频同步与会话安全缺陷

1. **MediaSession 生命周期与行为错误**（`src/pages/index.tsx:109-161`）
   - 绑定在页面组件内：切到 Orahako 其他页面继续后台听歌时，`YuzuJukeboxPage` 卸载会清空 `MediaSession` 动作处理器并停止更新切歌元数据和进度。
   - `artwork` 未经 `resolveHttpUrl(state.serverUrl, track.cover_url)`，相对路径在系统通知栏 404。
   - `setPositionState` 传入的是静态 `playback.position_ms` 而非 `ctrl.getDisplayPositionMs()`。
   - `play`/`pause`/`nexttrack` 全部调用房间级控制，非控房用户按耳机/锁屏暂停会被后端 `forbidden` 拒绝。
   - **修复**：将 `MediaSession` 迁移至 `YuzuController` 生命周期统一托管；`play`/`pause` 映射为本地暂停/恢复（仅 `capabilities.controller` 时注册 `nexttrack`）；封面走 `resolveHttpUrl`；进度走 `getDisplayPositionMs()`。

2. **本地暂停状态与水合/播空不同步**
   - `YuzuController` 构造阶段在 store 尚未水合前读取 `autoListen`，`bootstrap()` 与 `ensureClient()`（`src/controller.ts:261,277-298,1097-1099`）未将水合后的 `autoListen: false` 同步至 `state.personalPaused`。
   - `AudioRenderer.render`（`src/player/renderer.ts:78-79`）在队列播空（`current === null`）时擅自将 `this.personalPaused = false` 且未回调 controller，导致暂停用户会在下一首歌开始时突然出声。
   - `getDisplayPositionMs()`（`src/controller.ts:1048-1054`）在 `personalPaused` 时未冻结为 `audio.currentTime * 1000`。

3. **切房快照竞态与未处理 WS 主动错误**
   - `performRoomJoin`（`src/controller.ts:450-463,1174-1182`）未先退出旧房间即安装 `pendingJoin`，旧房在途广播可能混入新房快照。
   - 未订阅无 `ref` 的 `error` 广播（如 `queue_snapshot_failed`），且 `queue.sync` 缺少 `queueSyncInFlight` 防重入保护（`src/controller.ts:1202-1206`）。

4. **歌单序号偏移与权限卡死**
   - 后端 `PlaylistItem.ord` 为 1-based，但 `src/pages/library.tsx:396` 渲染 `{item.ord + 1}`，列表从 `2.` 起步。
   - `src/pages/library.tsx:377-405,420,491` 把创建/封面/编辑条目/删除/解绑全部限制为 `media_admin`，应放开为：非访客可创建、创建者或 `media_admin` 可管理。

5. **动态口令房（`rotating_code`）与信任角色选房逻辑缺陷**
   - `src/pages/index.tsx:959,969` 仅判断 `static_password || has_password`（后端不返回 `has_password`），导致 `rotating_code` 房间不会弹出输入口令窗口；同时对拥有 `room_admin`/`trusted_roles` 的用户也不必要地强制弹窗。

6. **退出登录、凭据草稿与 401 处理**
   - `logout()` / `logoutAdmin()` 未调用后端 `DELETE /api/v1/auth/session` 吊销服务端 session。
   - `logout()`（`src/controller.ts:387-392`）未清空 `adminPassword`，下次连接会静默以管理员密码重登。
   - `src/admin.tsx:92-103,1405` 的 `useAdminDraft` 将管理员密码与房间密码持久化在 `formDrafts` 且保存后不清理（再次打开编辑器看到的是过期草稿而非服务端最新数据），且 `JSON.parse(raw)` 无 `try/catch`。
   - 每次按键都写 `secure` 存储（Android 会触发同步 AES-GCM 加密与 `SharedPreferences.commit()`），建议仅在明确需要持久化的字段上节流落盘，敏感临时密码不写入 `formDrafts`。
   - REST 客户端缺少统一的 `401` 失效令牌清理钩子；WS 重连时 OIDC token 失效会静默降级为 Guest。

---

### P2：交互体验与官方 WebUI 功能缺口

- **进度条拖拽不跟手**：`src/pages/index.tsx:444-456`、`src/pages/fullscreen-player.tsx:57` 的 Radix `Slider` 为受控 `value` 却无 `onValueChange` 拖拽态，拖动时滑块无法实时移动。
- **布局与操作安全**：
  - `src/pages/index.tsx:922-939` 退出按钮错放在 `autoListen` 开关行内。
  - `src/pages/index.tsx:358-375` 管理后台与切换房间按钮使用了完全相同的 `Settings2` 图标。
  - `src/admin.tsx` 删除媒体/歌单/播放器/集成与轮换密钥缺少确认弹窗；一次性密钥/Token 展示缺少复制按钮。
  - 全部音源搜歌（`src/pages/index.tsx:255`）用合并后的 `items.length >= 50` 判 `hasMore`，多源场景下容易误判。
- **相比 `yuzu-jukebox-webui` 的功能缺口**：
  - **普通用户 OIDC 登录入口**：目前 OIDC 仅在管理后台可用，且非管理员登录成功后会弹出无权限错误。
  - **管理后台**：音源凭据配置（`POST /providers/{id}/credential`）与扫码登录（`qrlogin`）、缓存条目展示与单条驱逐（`evictCache` 在 `src/api/library.ts:334` 已有实现但未接入）、硬件播放器远程命令（`POST /players/{id}/command`）与遥测信息、外部账号绑定码（`POST /auth/external-binding-codes`）。
  - **播放与电台**：房间内直调实体输出音量（`roomOutput`）、电台模式切换（顺序/随机/单轮）、歌单「作为电台播放」（`playlist:<id>`）、非管理员查看房间历史/统计。
- **尚未接入的 Orahako 现有 SDK 能力**：
  - `ctx.haptics`（语义触感反馈）、`ctx.native.requestBatteryOptimizationExemption()`、`ctx.appearance`（深浅色联动）、`ctx.router.current`（替代手工 `setOnJukeboxPage`）、`admin` 页设置 `parent: 'index'`、桌面端用 `shell.sidebar.footer` 承载迷你播放器（避开浮条遮挡）、`ctx.http.activity` 上报上传/搜索进度。

---

### P3：代码规范与仓库卫生

- **TS 参数属性破坏 Node 24 原生单测约束**：`src/api/admin.ts:31-32`、`src/player/renderer.ts:24-29` 使用了 `constructor(private readonly ...)`，违反 README 记录的 `--experimental-strip-types` 兼容约定。
- **硬编码中文文案**：`src/controller.ts:572,588,1240` 与 `src/player/renderer.ts:34` 存在未国际化的中文错误字符串。
- **仓库卫生**：
  - `.gitignore` 未忽略根目录的 `.device/`、`.ref/`、`.tmp/`、`blobs/`、`.mineru-service.lock`、`*.png` 调试截图。
  - `manifest.json:11` 残留测试域名 `music.102.yuna.team`。
  - `package.json:30` 中 `vitest` 未实际使用。
  - `docs/IMPLEMENTATION_PLAN.md` 版本号与方案描述停留在早期 `0.1.0`。

---

## 二、建议向上游 `Youwenqwq/orahako` 提出的 Issue / PR 规划

| 优先级 | 形式 | 主题 | 涉及宿主文件 | 对本插件的价值 |
|---|---|---|---|---|
| **高** | **PR #1** | `ctx.http` 支持 `PUT`/`PATCH`/`DELETE`/`HEAD`、修复代理预检 `Authorization` 头与 Capacitor `AbortSignal` | `packages/core/sdk/src/http.ts`<br>`packages/core/sdk/src/cookie.ts`<br>`packages/runtime/http/src/activity.ts`<br>`packages/runtime/http/src/transport.ts`<br>`website/edge-functions/api/proxy.js` | 消除 `YuzuAdminApi` / `YuzuLibraryApi` 绕过 `ctx.http` 直连 `fetch()` 的历史包袱，兼容默认关 CORS 的 Yuzu 服务 |
| **高** | **PR #2** | 修复 `overview` 忽略 `providerIndependent` 卡片及缺少 `icon` 崩溃问题 | `packages/plugins/overview/src/page.tsx`<br>`packages/plugins/overview/src/editor.tsx` | 保证 `providerIndependent` 第三方卡片在各教务源白名单下正常显示且不致布局编辑器崩溃 |
| **高** | **Issue #1** | Android 后台音频播放原生能力 `native.media-playback@1` | `android/native-platform/...`<br>`android/app/src/main/assets/native-companion.json`<br>`packages/core/sdk/src/native.ts` | 提供 `FOREGROUND_SERVICE_MEDIA_PLAYBACK`、原生 `MediaSession` 锁屏/通知栏控制、音频焦点与拔耳机事件，解决锁屏/后台断流 |
| **中** | **Issue #2** | 第三方自建服务端域名支持（Web 代理策略 + Android 局域网明文与大文件流式上传） | `website/edge-functions/api/proxy.js`<br>`packages/core/sdk/src/manifest.ts`<br>`android/app/src/main/res/xml/network_security_config.xml`<br>`packages/runtime/http/src/transport.ts` | 允许用户连接自建域名/非标端口/局域网实例，并避免大音频上传在 Capacitor 端整包转 base64 导致 OOM |
| **中** | **Issue #3** | 外置浏览器（Custom Tabs）与通用插件 Deep Link 回调 | `android/native-academic/src/main/AndroidManifest.xml`<br>`packages/core/sdk/src/deep-link.ts`<br>`packages/runtime/native/src/lifecycle.ts` | 支持标准 OIDC Authorization Code + PKCE 回调（不局限于 Device Flow）及房间分享直达链接 |
| **中** | **Issue #4** | `shell.overlay` 底部避让协调 + 沉浸式全屏系统栏控制 + SDK 公共 Slot/Overview 类型导出 | `packages/client/ui-shell/src/default-shell.tsx`<br>`android/native-platform/.../WebViewCapability.kt`<br>`packages/core/sdk/src/slots.ts` | 避免全局迷你播放条遮挡其他页面底部内容、支持真沉浸式全屏播放器、消除第三方手写 `declare module` 漂移 |
| **中** | **PR / Issue #5** | `defineStore` 持久化错误通知 / `partialize` / `flush`，以及 `storage.mediaFs` 插件命名空间隔离 | `packages/core/sdk/src/store.ts`<br>`packages/runtime/storage/src/index.ts` | 让安全存储失败可提示用户、减少频繁全量加密写入，并防止插件间 `mediaFs` 文件名冲突 |
| **低** | **Issue #6** | 原生剪贴板 / 分享 / 密码管理器桥接，及 `@orahako/cli` 开发体验与音频 MIME 补全 | `packages/core/cli/src/*`<br>`packages/core/kernel/src/external-loader.ts` | 改善 WebView 下复制邀请码/链接体验，补全本地开发与音频资产打包支持 |

> 对应的上游 PR 草稿与 Issue 模板已整理在 [docs/ORAHAKO_PR_DRAFT.md](./ORAHAKO_PR_DRAFT.md)。
