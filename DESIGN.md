# Rybbit Dashboard Design

Use the Linear Precision layout in a 380 DIP solid flyout. The 50 DIP toolbar pairs the product mark with four keyboard-accessible period segments and 30 DIP actions. A 16 DIP inset frames the primary count, comparison and live status. Plot the actual hourly or daily buckets against a time axis and dashed grid. Reserve the chart and headline slots during loading.

Use [Rybbit’s emerald interface](https://www.rybbit.io/) for the chart and product mark (light `#059669`, dark `#34d399`). Keep the canvas neutral, with a one-pixel divider and 6 DIP corners on interactive rows. Re-evaluate colors when the system appearance changes.

Show website names, live counts, area trends, visitors and changes in aligned 38 DIP rows. Keep the selected website by ID when sorting. Enter or the footer opens its details. Suppress incomplete totals and preserve successful sites, their details and the retry action.

Use the product accent for keyboard focus, input carets, selections and enabled switches. A 34 × 20 DIP switch moves its 14 DIP thumb between two fixed positions. Settings use 26 DIP segments and 30 DIP fields and actions. Keep native keyboard handling, accessible names and error associations. Hover, press and disabled states preserve control geometry. Use a checked option in the website order popup and mirror it in Settings.

Square widgets stack the headline, trend and live count. Wide widgets place the trend beside the headline. Windows uses the wide layout for small cards and the square layout for medium cards. Large cards add metric comparisons and up to three ranked rows. Keep the original time buckets across all families.

Rybbit monitors website traffic and live visitors across your [Rybbit Analytics](https://rybbit.io/) Cloud or self-hosted organizations directly from Metrix.Bar.

## Capabilities

- **Menu bar / tray**: Shows the live visitor total across visible websites beside the monochrome Rybbit mark, with optional rich `tray.content` styles (`Sparkline` with a 24-hour trend chart, `Compact`, or `Classic`) and quick actions to open the panel or refresh.
- **Notch / Dynamic Island**: Uses fixed dark-surface high-contrast colors on macOS and Windows (omitted on Linux); displays the Rybbit mark and live visitor count in compact mode, surfaces traffic-spike activity pills with optional auto-expand (`notch.setState`) and a dismissible banner, and expands to show headline totals (`Visitors`, `Visits`, `Views`) and the visitor trend chart.
- **Panel overview & detail**: Switch across `24H`, `7D`, `30D`, and `90D` (`Cmd/Ctrl+1`–`4`, `Cmd/Ctrl+R` to refresh, `Esc` to go back; toolbar settings icon opens dashboard settings while `Cmd/Ctrl+,` stays reserved for host dashboard inputs) with two-column wide window / fullscreen layouts. View summed visitors, views, live counts, and per-site sparklines; reorder websites by drag-and-drop or sort by visitor count; hide or show individual websites; click any website to inspect its 6 metrics, interactive bar chart, and top pages, referrers, and countries, or open it directly in Rybbit.
- **Live visitor alerts**: Polls live counts every minute and triggers a silent notification and/or Notch spike alert once when the visible websites' live total exceeds the configured threshold, re-arming only after a complete, valid batch drops to or below the threshold. Clicking the notification opens the overview page.
- **System widgets**: Small, medium, and large widgets summarize the visible websites for the selected range without inventing missing totals when any visible site lacks stats.
- **Localization**: Follows `app.locale` (with `navigator.languages` fallback) in English, Simplified Chinese, Traditional Chinese, Japanese, and Korean.
