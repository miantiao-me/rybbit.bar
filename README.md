English | [简体中文](README.zh-CN.md)

# Rybbit for Metrix.Bar

Monitor live visitors, website traffic trends, and per-site breakdowns across your [Rybbit Analytics](https://rybbit.io/) Cloud or self-hosted organizations directly from [Metrix.Bar](https://metrix.bar/).

|                                                                                                                     Panel                                                                                                                      |                                                                                                                     Widget (Large)                                                                                                                      |                      Notch                       |
| :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------: | :-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------: | :----------------------------------------------: |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/overview-dark.webp" /><source media="(prefers-color-scheme: light)" srcset="docs/overview-light.webp" /><img alt="Rybbit panel" src="docs/overview-light.webp" /></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/widget-dark.webp" /><source media="(prefers-color-scheme: light)" srcset="docs/widget-light.webp" /><img alt="Rybbit large desktop widget" src="docs/widget-light.webp" /></picture> | <img alt="Rybbit notch" src="docs/notch.webp" /> |

## What You Can Do

- **Keep live visitors in your menu bar and notch**: See the live visitor count across visible websites at a glance in the menu bar (with Sparkline, Compact, or Classic styles) and screen notch (macOS/Windows; hidden on Linux), or expand the notch to check headline metrics and trends.
- **Track all websites in one overview**: Automatically discover websites across every organization your personal API key can access, view summed visitors and views across `24H`, `7D`, `30D`, and `90D` (`Cmd/Ctrl+1`–`4`), choose which websites to show, and drag to customize their order. Pop out to a wide window or fullscreen for a two-column layout.
- **Drill into any website**: Open a website for period-over-period deltas across visitors, visits, views, views per visit, bounce rate, and visit duration, plus an interactive hourly/daily bar chart, top pages, referrers, and countries, or jump straight to Rybbit.
- **Get notified on traffic spikes**: Enable silent notifications and optional Notch traffic-spike alerts (with optional auto-expand) from the toolbar settings button when total live visitors across visible websites exceed your threshold, and click an alert to jump back to the overview.
- **Pin desktop widgets**: Add small, medium, or large widgets on macOS, Windows, or Linux that reuse the panel's selected range, totals, trend, and website ranking.

## Install & Connect

1. Requires **Metrix.Bar 0.4.7+**. Download [rybbit.bar](dist/rybbit.bar?raw=1) and import it into [Metrix.Bar](https://metrix.bar/).
2. Generate a personal API key with `analytics:read` permission in your Rybbit user settings.
3. Open the dashboard settings in Metrix.Bar and enter:
   - **API Endpoint**: `https://app.rybbit.io` for Rybbit Cloud, or your self-hosted instance URL.
   - **Personal API Key**: Your Rybbit personal API key (stored securely in your OS Keychain).

## Settings

| Setting              | Default                 | What it controls                                              |
| -------------------- | ----------------------- | ------------------------------------------------------------- |
| **API Endpoint**     | `https://app.rybbit.io` | Rybbit Cloud or self-hosted instance URL                      |
| **Personal API Key** | _Required_              | Personal API key with `analytics:read`, stored in OS Keychain |

## Privacy & Permissions

- **API key stays local**: Your personal API key is kept in your OS Keychain, sent only to your configured **API Endpoint**, and never shown in error messages.
- **Network access**: Connects only to your configured **API Endpoint** and loads version-pinned runtime libraries from `https://esm.sh`.
- **Notifications & external links**: Sends optional silent notifications when live visitors exceed your threshold, and opens website URLs in your browser when you click **Open in Rybbit**.

## License

[Apache-2.0](LICENSE).
