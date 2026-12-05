# Orahako × Yuzu Jukebox (`community.yuzu-jukebox`)

面向 [Orahako（酸橙盒）](https://github.com/Youwenqwq/orahako) 的 [Yuzu Jukebox](https://github.com/Youwenqwq/yuzu-jukebox) 插件（方案 B：实时展示 + 点歌遥控 + 同步听歌）。

## 功能特性

- **实时播放展示**：房间曲目封面、歌名/歌手、点歌人、基于时钟同步（`ClockSync`）的本地平滑进度推算与双语 LRC 歌词高亮。
- **协同点歌与遥控**：浏览各音乐 Provider 搜索点歌、查看/删除队列、按服务端 `capabilities` 动态展示暂停/切歌/清空队列/电台控制。
- **同步听歌与全局浮条**：内建 `AudioRenderer` + `DriftCorrector`（`>150ms` 自动纠偏），支持在 `shell.overlay` 全局迷你播放条中随时暂停/恢复本机收听或跳转回房间。
- **总览与设置集成**：提供 `overview` 首页总览只读卡片与 `settings` 独立配置页（可选 `overview`，无教务登录也可独立运行）。

## 开发与打包

要求：Node.js 24+

```bash
npm install
npm run check
```

`npm run check` 会依次执行：
1. `npm run typecheck`（`tsc --noEmit`）
2. `npm run test`（`node --test --experimental-strip-types tests/*.test.ts`）
3. `npm run pack`（`orahako pack . artifacts/community.yuzu-jukebox-0.1.0.zip`）

打包产物位于 `artifacts/community.yuzu-jukebox-0.1.0.zip`，可在 Orahako App 的「我的 → 插件 → 安装 ZIP」中直接侧载。

详见 [详细实施方案](docs/IMPLEMENTATION_PLAN.md)。
