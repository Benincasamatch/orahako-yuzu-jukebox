# Orahako × Yuzu Jukebox 详细实施方案（方案 B：展示 + 点歌遥控 + 同步听歌）

> 本文档对应插件包 `community.yuzu-jukebox` `1.0.0`（`kind: "feature"`，`providerIndependent: true`），覆盖协议适配、共享状态、同步听歌、曲库与管理功能及宿主能力边界。

---

## 1. 总体架构与边界

```mermaid
flowchart LR
  subgraph YuzuServer["Yuzu Jukebox 服务端"]
    REST["/api/v1/*<br/>rooms / search / lyrics / capabilities"]
    WS["/ws/v1<br/>ping · auth · room · playback · queue · radio"]
    Stream["/stream/v1/{track_ref}?ticket=...<br/>& /api/v1/cover/{track_ref}"]
  end

  subgraph OrahakoPlugin["community.yuzu-jukebox 插件"]
    HttpApi["src/api/*<br/>ctx.http GET / REST fetch"]
    WsClient["src/protocol/*<br/>YuzuClient + ClockSync + QueueReplica"]
    Audio["src/player/*<br/>AudioRenderer + DriftCorrector + parseLrc"]
    Ctrl["src/controller.ts<br/>ObservableSource&lt;YuzuControllerState&gt;"]
    UI["Pages / Widget / Overlay / Settings"]
  end

  REST -->|"经 Orahako 代理绕过 CORS"| HttpApi
  WS <-->|"实时指令与状态广播"| WsClient
  Stream -->|"HTMLAudioElement & img"| Audio
  HttpApi --> Ctrl
  WsClient --> Ctrl
  Audio <--> Ctrl
  Ctrl -->|"hooks.state + controller actions"| UI
```

### 关键技术决策

1. **CORS 与传输分层**：
   - 实测 `https://jukebox.yuna.welain.com` 未对第三方前端域名返回 `Access-Control-Allow-Origin`，因此所有 REST `GET` 请求统一经 `ctx.http.send` 发出（Web 端走 `/api/proxy`，Capacitor 原生端走 `CapacitorHttp`）。
   - 当前 SDK 的 `ctx.http` 仅开放 `GET`/`POST`。实时房间控制走 `/ws/v1`；歌单及管理 REST 的其他方法仍走 `fetch`，需要服务端允许当前来源 CORS，不能宣称已绕过该限制。上传与搜索通过 `ctx.http.activity` 上报任务完成/失败。
2. **协议与播放器内核直迁**：
   - 从 `Youwenqwq/yuzu-jukebox-webui` 精简移植纯 TS 协议层（`types.ts`、`clock.ts`、`queue_protocol.ts`、`client.ts`）和播放器内核（`drift.ts`、`renderer.ts`、`lyrics.ts`），零第三方运行时依赖。
   - **重要兼容性点**：使用 Node 24 原生 `--experimental-strip-types` 跑单测时，源码内避免 TS 参数属性语法（`constructor(private readonly x)`），保持全仓纯擦除兼容。
3. **宿主集成点**：
   - **主页面**：`ctx.ui.registerPage({ id: 'index', route: 'yuzu-jukebox', requiresProvider: false, pullRefresh })` + `ctx.ui.registerNavigation({ group: 'extras' })`。
   - **迷你播放器**：移动端使用 `shell.overlay` 并避让底部导航和安全区；桌面端使用 `shell.sidebar.footer`。是否位于主页面由 `ctx.router.current` 驱动。
   - **首页总览卡片**：可选 `overview` 注册默认可见、带 `Disc3` 图标的卡片；所有页面、设置与播放器共享同一个 Store 实例。
   - **插件设置分类**：`ctx.settings.registerCategory({ id: 'yuzu-jukebox' })`，可配置服务器地址、昵称、本机同听开关与默认音量。
   - **可选宿主能力**：`haptics` 提供成功/失败及本地播放切换反馈；设置页通过 `appearance` 联动宿主主题，通过 `native` 提供电池优化豁免入口。管理页面以 `index` 为父级。

---

## 2. 模块清单与职责

| 文件 | 职责 |
|---|---|
| [`manifest.json`](../manifest.json) | `community.yuzu-jukebox` `1.0.0`、API v1、默认服务域名以及可选 `overview` / `native` / `appearance` / `haptics` |
| [`src/config.ts`](../src/config.ts) | 服务器 URL 规范化（`normalizeHttpBase` / `toWsUrl`）、相对流/封面地址拼接、毫秒时长格式化 |
| [`src/store.ts`](../src/store.ts) | 唯一 `secure` Store：连接与会话、本地播放设置、已确认房间密码、非敏感草稿；迁移清除旧草稿中的临时凭据 |
| [`src/i18n.ts`](../src/i18n.ts) | `defineDictionary` 中英文双语词典 |
| [`src/protocol/types.ts`](../src/protocol/types.ts) | Yuzu v1 协议数据结构、`Envelope`、`YuzuError` |
| [`src/protocol/clock.ts`](../src/protocol/clock.ts) | 5 轮 `ping`/`pong` 选最小 RTT 校准时钟偏差，每 60s 自动重校准 |
| [`src/protocol/queue_protocol.ts`](../src/protocol/queue_protocol.ts) | `QueueReplica` 分块快照重组、`revision` 连续性校验与 `patch` 应用 |
| [`src/protocol/client.ts`](../src/protocol/client.ts) | WebSocket 连接状态机、15s 心跳、指数退避重连、`ref` 请求-响应匹配 |
| [`src/player/drift.ts`](../src/player/drift.ts) | `shouldBePositionMs` 计算与 `DriftCorrector`（基线偏置学习 + `>150ms` 纠偏） |
| [`src/player/renderer.ts`](../src/player/renderer.ts) | `AudioRenderer` 驱动 `HTMLAudioElement`、处理 `start_lead_ms` 负窗口与浏览器自动播放限制恢复 |
| [`src/player/lyrics.ts`](../src/player/lyrics.ts) | LRC/双语翻译解析与二分查找当前高亮行 |
| [`src/api/http.ts`](../src/api/http.ts) | 封装 `/api/v1/rooms`、`/capabilities`、`/search`、`/providers`、`/lyrics`、`/radio/catalog` |
| [`src/controller.ts`](../src/controller.ts) | 聚合 WS/HTTP/AudioRenderer，向 UI 暴露只读 `ObservableSource<YuzuControllerState>` |
| [`src/pages/index.tsx`](../src/pages/index.tsx) | 主页面（Now Playing、实时进度、队列、搜歌点歌、歌词、听众/电台、房间切换弹窗） |
| [`src/overlay.tsx`](../src/overlay.tsx) | 移动浮条与桌面侧栏迷你播放器 |
| [`src/widget.tsx`](../src/widget.tsx) | `overview` 首页总览只读卡片 |
| [`src/settings.tsx`](../src/settings.tsx) | `settings` 插件配置页 |
| [`src/admin.tsx`](../src/admin.tsx) | 房间策略/授权、媒体/缓存、歌单、音源凭据/扫码、播放器命令/遥测、集成与外部绑定码 |
| [`src/index.tsx`](../src/index.tsx) | `definePlugin` 入口，统一绑定 `ctx.effect` 生命周期 |

---

## 3. 核心交互流程

### 3.1 入房与同步起播流程

1. 用户在主页面或设置页点击连接（默认 `https://jukebox.yuna.welain.com`，昵称默认为 `Orahako Listener`）。
2. `YuzuController.connectAndJoin()` 建立 `/ws/v1` 连接，执行 `ClockSync.sync(5)` 校时。
3. 已有 Token 优先认证；失效则清理凭据并要求重新登录，不静默降级为访客。无 Token 时可显式连接访客；普通用户和管理员均可使用 OIDC Device Flow。
4. 调用 `room.join`，收到 `room.joined` 后并行拉取 `GET /api/v1/rooms/{id}/capabilities`、`/providers`、`/radio/catalog`；`controller`/`radio` 按钮严格按服务端返回的权限渲染。
5. 水合后同步 `autoListen` 到本地暂停状态。暂停在播空后仍保留；锁屏播放/暂停只控制本机，切歌动作只对房间控制者开放。`MediaSession` 随控制器运行，离开插件页面不卸载。

### 3.2 版本与发布约定

- **本地侧载**：运行 `npm run pack` 生成 `artifacts/community.yuzu-jukebox-1.0.0.zip`，在 Orahako App 的「我的 → 插件 → 安装 ZIP」中导入。
- **自定义服务器提醒**：若后续允许用户在界面中自由输入非 `jukebox.yuna.welain.com` 的自建域名，注意 Orahako 的 `ctx.http` 代理在 Web 端会校验 `manifest.hosts` 声明，需按目标实例补充 `hosts` 或引导使用原生 App / 同源代理。
- **宿主边界**：OIDC 当前采用 Device Flow；原生后台音频服务、音频焦点、Deep Link / PKCE 回调及系统栏沉浸能力仍依赖上游，不能用 Web `MediaSession` 等同替代。上游建议见 [AUDIT_AND_UPSTREAM_SUGGESTIONS.md](AUDIT_AND_UPSTREAM_SUGGESTIONS.md)。

---

## 4. 验证命令

```bash
npm install
npm run check   # 依次执行 tsc --noEmit、node --test 单元测试、orahako pack 打包
```
