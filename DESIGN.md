# Rybbit Dashboard Design

Rybbit monitors website traffic and live visitors across your [Rybbit Analytics](https://rybbit.io/) Cloud or self-hosted organizations directly from Metrix.Bar.

## Capabilities

- **Menu bar / tray**: Shows the live visitor total across visible websites beside the monochrome Rybbit mark, with quick actions to open the panel or refresh.
- **Notch / Dynamic Island**: Displays the Rybbit mark and live visitor count in compact mode, and expands to show headline totals (`Visitors`, `Visits`, `Views`) and the visitor trend chart.
- **Panel overview & detail**: Switch across `24H`, `7D`, `30D`, and `90D` (`Cmd/Ctrl+1`–`4`, `Cmd/Ctrl+R` to refresh, `Cmd/Ctrl+,` for Settings, `Esc` to go back). View summed visitors, views, live counts, and per-site sparklines; reorder websites by drag-and-drop or sort by visitor count; hide or show individual websites; click any website to inspect its 6 metrics, interactive bar chart, and top pages, referrers, and countries, or open it directly in Rybbit.
- **Live visitor alerts**: Polls live counts every minute and fires a silent notification once when the visible websites' live total exceeds the configured threshold, re-arming only after a complete, valid batch drops to or below the threshold. Clicking the notification opens the overview page.
- **System widgets**: Small, medium, and large widgets summarize the visible websites for the selected range without inventing missing totals when any visible site lacks stats.
- **Localization**: Follows `app.locale` (with `navigator.languages` fallback) in English, Simplified Chinese, Traditional Chinese, Japanese, and Korean.
