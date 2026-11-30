[English](README.md) | 简体中文

# Rybbit 看板（Metrix.Bar）

在 [Metrix.Bar](https://metrix.bar/) 菜单栏、刘海屏与桌面小组件中随时监控 [Rybbit Analytics](https://rybbit.io/)（云端或自托管）下全部组织与网站的实时在线访客和流量趋势。

|                                                                                                                          看板                                                                                                                          |                                                                                                                         大号小组件                                                                                                                         |                        刘海                        |
| :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------: | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------: | :------------------------------------------------: |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/overview-zh-dark.webp" /><source media="(prefers-color-scheme: light)" srcset="docs/overview-zh-light.webp" /><img alt="Rybbit 看板" src="docs/overview-zh-light.webp" /></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/widget-zh-dark.webp" /><source media="(prefers-color-scheme: light)" srcset="docs/widget-zh-light.webp" /><img alt="Rybbit 大号桌面小组件" src="docs/widget-zh-light.webp" /></picture> | <img alt="Rybbit 刘海" src="docs/notch-zh.webp" /> |

## 可以帮你做什么

- **菜单栏与刘海屏常驻实时在线人数**：一眼查看所有可见网站的实时访客总和，悬停展开刘海屏即可预览核心指标与趋势图。
- **一站汇总多个网站**：使用个人 API 密钥自动发现你有权访问的全部组织与网站，在 `24H`、`7D`、`30D`、`90D` 之间快速切换（`Cmd/Ctrl+1`–`4`），自由隐藏或显示网站，并支持拖拽自定义排序。
- **深入查看单站详情**：点击任意网站即可对比访客、访问、浏览量、每次访问浏览量、跳出率与访问时长的环比变化，查看按小时/按天交互式柱状图，以及热门页面、引荐来源与国家/地区，并一键在 Rybbit 中打开。
- **实时访客阈值提醒**：开启静默通知后，当可见网站的实时总人数超过设定阈值时自动提醒一次，回落至阈值及以下后下次超过再触发；点击通知可直接打开总览页。
- **桌面小组件**：在 macOS、Windows 与 Linux 上添加小、中、大尺寸系统小组件，同步展示当前周期的汇总指标、趋势图与网站排行。

## 安装与连接

1. 需要 **Metrix.Bar 0.3.0+**。下载 [rybbit.bar](dist/rybbit.bar?raw=1) 并导入 [Metrix.Bar](https://metrix.bar/)。
2. 在 Rybbit 用户设置中生成具有 `analytics:read` 权限的个人 API 密钥。
3. 打开 Metrix.Bar 中的看板设置并填写：
   - **API 端点**（`baseURL`）：Rybbit Cloud 填 `https://app.rybbit.io`，自托管填写实例源地址（会自动追加 `/api`）。
   - **个人 API 密钥**（`apiKey`）：Rybbit 个人 API 密钥（安全保存在系统钥匙串中）。

## 设置项

| 设置项            | 默认值                  | 说明                                                    |
| ----------------- | ----------------------- | ------------------------------------------------------- |
| **API 端点**      | `https://app.rybbit.io` | Rybbit Cloud 或自托管实例的源地址                       |
| **个人 API 密钥** | _必填_                  | 具备 `analytics:read` 权限的个人 API 密钥，存系统钥匙串 |

## 隐私与权限

- **密钥仅存本地**：个人 API 密钥保存在系统钥匙串中，仅通过 `Authorization: Bearer` 发送给你配置的 API 端点，展示错误时不会泄露原始响应或密钥内容。
- **网络范围**：仅连接你配置的 `API 端点`、`https://app.rybbit.io` 与 `https://esm.sh`（供 Metrix.Bar 缓存运行时依赖）。
- **通知与外部链接**：仅在开启提醒且实时访客超过阈值时发送静默通知，仅在点击“在 Rybbit 中打开”时于浏览器打开对应网站页面。

## 开发

```sh
pnpm install
pnpm check
pnpm test
pnpm build
```

构建产物输出至 `dist/rybbit.bar`。

## 许可证

[Apache-2.0](LICENSE)。
