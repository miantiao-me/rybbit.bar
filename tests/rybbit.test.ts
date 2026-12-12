import { count, percent } from "../src/format.ts";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test, vi } from "vite-plus/test";
import type { TreeNode } from "../src/bridge.ts";

type DashboardModule = typeof import("../src/index.ts");

function collectText(node: TreeNode | string | null | undefined): string {
  if (!node) return "";
  if (typeof node === "string") return node;
  return node.children.map((child) => collectText(child)).join(" ");
}

function findNode(
  node: TreeNode | string | null | undefined,
  predicate: (n: TreeNode) => boolean,
): TreeNode | null {
  if (!node || typeof node === "string") return null;
  if (predicate(node)) return node;
  for (const child of node.children) {
    const found = findNode(child, predicate);
    if (found) return found;
  }
  return null;
}

function findAllNodes(
  node: TreeNode | string | null | undefined,
  predicate: (n: TreeNode) => boolean,
  out: TreeNode[] = [],
): TreeNode[] {
  if (!node || typeof node === "string") return out;
  if (predicate(node)) out.push(node);
  for (const child of node.children) {
    findAllNodes(child, predicate, out);
  }
  return out;
}

interface HostOptions {
  secret?: string;
  locale?: string;
  notchMode?: string;
  storage?: Map<string, string>;
}

interface NoticeRecord {
  title: string;
  options?: NotificationOptions;
}

const activeIntervals: ReturnType<typeof setInterval>[] = [];
const realSetInterval = globalThis.setInterval;

function setupHost(options: HostOptions = {}) {
  const storage = options.storage ?? new Map<string, string>();
  let secret = options.secret ?? "";
  let notchMode = options.notchMode ?? "compact";
  const notices: NoticeRecord[] = [];

  vi.stubGlobal("setInterval", (...args: Parameters<typeof setInterval>) => {
    const id = realSetInterval(...args);
    activeIntervals.push(id);
    return id;
  });

  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storage.set(key, value);
    },
    removeItem: (key: string) => {
      storage.delete(key);
    },
  });

  vi.stubGlobal("navigator", {
    languages: ["en-US"],
    language: "en-US",
  });

  class FakeNotification {
    constructor(title: string, opts?: NotificationOptions) {
      notices.push({ title, options: opts });
    }
  }
  vi.stubGlobal("Notification", FakeNotification);

  const invalidate = vi.fn();
  const openURL = vi.fn();
  const togglePanel = vi.fn();
  const openPanel = vi.fn(async () => {});
  const system = vi.fn(async () => options.locale ?? "en-US");

  vi.stubGlobal("$metrix", {
    platform: "darwin",
    timeZone: "UTC",
    secret: (name: string) => (name === "apiKey" ? secret : ""),
    invalidate,
    openURL,
    togglePanel,
    outputs: () => ({ notch: notchMode }),
    panel: { open: openPanel },
    caniuse: async (cap: string) => cap === "app.locale",
    system,
  });

  return {
    storage,
    notices,
    system,
    openURL,
    openPanel,
    setSecret: (next: string) => {
      secret = next;
    },
    setNotchMode: (mode: string) => {
      notchMode = mode;
    },
  };
}

async function loadDashboard(): Promise<DashboardModule> {
  vi.resetModules();
  return await import("../src/index.ts");
}

interface MockServerState {
  liveCounts: Record<string, unknown>;
  failOverview: Set<string>;
  failActive: Set<string>;
  orgErrorStatus: number | null;
  orgErrorBody: string;
}

function createRybbitFetch(overrides: Partial<MockServerState> = {}) {
  const state: MockServerState = {
    liveCounts: { "101": 7, "202": 5 },
    failOverview: new Set(),
    failActive: new Set(),
    orgErrorStatus: null,
    orgErrorBody: '{"message":"private-key secret-token"}',
    ...overrides,
  };

  const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const auth = new Headers(init?.headers).get("Authorization");
    assert.ok(auth?.startsWith("Bearer "), `expected Bearer header, got ${auth}`);

    if (url.pathname === "/api/organizations") {
      if (state.orgErrorStatus !== null) {
        return new Response(state.orgErrorBody, { status: state.orgErrorStatus });
      }
      return new Response(
        JSON.stringify([
          { id: "org-a", sites: [{ id: "101", name: "Blog", domain: "blog.example.com" }] },
          {
            id: "org-b",
            sites: [
              { id: "202", name: "Docs", domain: "docs.example.com" },
              { id: "101", name: "Blog", domain: "blog.example.com" },
            ],
          },
        ]),
        { status: 200 },
      );
    }

    const match = url.pathname.match(/^\/api\/sites\/([^/]+)\/(.+)$/);
    assert.ok(match, `unexpected URL: ${url.toString()}`);
    const [, siteId, endpoint] = match;

    if (endpoint === "overview") {
      if (state.failOverview.has(siteId)) {
        return new Response('{"message":"leaked-secret-value"}', { status: 500 });
      }
      const end = Number(url.searchParams.get("past_minutes_end") ?? "0");
      const baseUsers = siteId === "101" ? 300 : 120;
      const data =
        end > 1
          ? {
              users: baseUsers - 50,
              pageviews: baseUsers * 3,
              sessions: baseUsers,
              bounce_rate: 25,
              session_duration: 150,
            }
          : {
              users: baseUsers,
              pageviews: baseUsers * 4,
              sessions: baseUsers + 100,
              bounce_rate: 30,
              session_duration: 200,
            };
      return new Response(JSON.stringify({ data }), { status: 200 });
    }

    if (endpoint === "live-user-count") {
      if (state.failActive.has(siteId)) {
        return new Response('{"error":"failed"}', { status: 500 });
      }
      const raw = state.liveCounts[siteId];
      if (raw === undefined) return new Response("{}", { status: 200 });
      return new Response(JSON.stringify({ count: raw }), { status: 200 });
    }

    if (endpoint === "overview/time-series") {
      const now = new Date();
      const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")} ${String(now.getHours()).padStart(2, "0")}:00:00`;
      return new Response(
        JSON.stringify({ data: [{ time: stamp, users: 6, pageviews: 20, sessions: 9 }] }),
        { status: 200 },
      );
    }

    if (endpoint === "metric") {
      const param = url.searchParams.get("parameter");
      if (param === "pathname") {
        return new Response(
          JSON.stringify({
            data: { data: [{ value: "/welcome", count: 8, pageviews: 42 }], totalCount: 1 },
          }),
          { status: 200 },
        );
      }
      if (param === "referrer") {
        return new Response(
          JSON.stringify({
            data: { data: [{ value: "search.example", count: 12, pageviews: 80 }], totalCount: 1 },
          }),
          { status: 200 },
        );
      }
      if (param === "country") {
        return new Response(
          JSON.stringify({
            data: { data: [{ value: "US", count: 15, pageviews: 90 }], totalCount: 1 },
          }),
          { status: 200 },
        );
      }
    }

    throw new Error(`unhandled URL: ${url.toString()}`);
  });

  vi.stubGlobal("fetch", fetchMock);
  return { state, fetchMock };
}

beforeEach(() => {
  activeIntervals.length = 0;
});

afterEach(() => {
  for (const id of activeIntervals) clearInterval(id);
  activeIntervals.length = 0;
  vi.unstubAllGlobals();
});

test("renders connect state and switches dynamically via app.locale", async () => {
  const host = setupHost({ locale: "zh-Hans" });
  const { event, render } = await loadDashboard();

  await event("lifecycle", { type: "start" });
  const zhView = render({ inputs: { baseURL: "https://app.rybbit.io" } });
  assert.match(collectText(zhView.panel), /连接 Rybbit/);
  assert.match(collectText(zhView.widget.small), /打开 Rybbit 看板以配置网站/);

  host.system.mockResolvedValue("en-US");
  await event("lifecycle", { type: "start" });
  const enView = render({ inputs: { baseURL: "https://app.rybbit.io" } });
  assert.match(collectText(enView.panel), /Connect to Rybbit/);
  assert.match(collectText(enView.widget.small), /Open Rybbit to configure your websites/);

  // Brand mark stays inline SVG on the connect view.
  const brandIcon = findNode(
    enView.panel,
    (n) => n.type === "Icon" && typeof n.props.svg === "string",
  );
  assert.ok(brandIcon, "expected inline SVG brand mark on connect page");
});

test("loads multiple websites, opens site detail, uses Iconify icons, and opens external URL", async () => {
  const host = setupHost({ secret: "rybbit-key" });
  const media = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal("matchMedia", () => media);
  createRybbitFetch();
  const { event, render, scheduled } = await loadDashboard();
  await event("lifecycle", { type: "start" });

  const env = { inputs: { baseURL: "https://analytics.example" } };
  await scheduled(env);
  let view = render(env);

  // Deduplicated 2 sites: Blog (7 online) + Docs (5 online) = 12 online.
  assert.equal(view.tray.title, "12");
  assert.equal(view.tray.iconTemplate, true);
  assert.match(collectText(view.panel), /Blog/);
  assert.match(collectText(view.panel), /Docs/);
  assert.match(collectText(view.panel), /420/);

  const firstRow = findNode(view.panel, (n) => n.type === "Row" && n.props.label === "Blog");
  assert.match(collectText(firstRow), /300/);
  assert.match(collectText(firstRow), /20%/);
  const colors = new Set<string>();
  for (const dark of [true, false]) {
    media.matches = dark;
    media.dispatchEvent(new Event("change"));
    await Promise.resolve();
    const themed = render(env);
    const chart = findNode(themed.panel, (n) => n.type === "Chart");
    assert.equal(themed.panel.props.theme, dark ? "vantablack" : "white");
    assert.ok(chart);
    const accent = (chart.props.series as { color: string }[]).at(-1)!.color;
    colors.add(accent);
    assert.match(accent ?? "", /^#[0-9a-f]{6}$/i);
    const mark = findNode(themed.panel, (n) => n.type === "Icon" && !!n.props.svg);
    assert.equal(mark?.props.textColor, accent);
    for (const widget of Object.values(themed.widget)) {
      const trend = findNode(widget, (n) => n.type === "Chart");
      assert.ok(trend);
      assert.equal(trend.props.type, "area");
      const series = (trend.props.series as { points: number[]; color: string }[])[0];
      assert.equal(series.points.length, 24);
      if (series.points.some((value) => value > 0)) assert.equal(series.color, accent);
    }
  }
  assert.equal(colors.size, 2);
  const overview = findNode(view.panel, (n) => n.type === "Chart");
  assert.equal(overview?.props.xKind, "time");
  assert.equal(overview?.props.hover, true);
  assert.deepEqual(overview?.props.axes, { x: true, y: false });
  const websiteList = findNode(
    view.panel,
    (n) => n.type === "List" && n.props.label === "Websites",
  );
  assert.ok(websiteList && typeof websiteList.props.onChange === "function");
  (websiteList.props.onChange as (index: number) => void)(1);
  await Promise.resolve();
  const updated = render(env).panel;
  assert.equal(findNode(updated, (n) => n.type === "List")?.props.value, 1);
  assert.ok(findNode(updated, (n) => n.props.label === "View details"));
  assert.match(collectText(updated), /docs\./i);

  // Header icons use Iconify ri:* names instead of inline SVG.
  assert.ok(
    findNode(view.panel, (n) => n.type === "Icon" && n.props.name === "ri:refresh-line"),
    "expected ri:refresh-line",
  );
  assert.ok(
    findNode(view.panel, (n) => n.type === "Icon" && n.props.name === "ri:settings-3-line"),
    "expected ri:settings-3-line",
  );

  // Enter opens the keyboard-selected site.
  (websiteList.props.onChange as (index: number) => void)(0);
  await Promise.resolve();
  const selectedList = findNode(render(env).panel, (n) => n.type === "List");
  assert.ok(selectedList && typeof selectedList.props.onSubmit === "function");
  (selectedList.props.onSubmit as (index: number) => void)(0);

  await vi.waitFor(() => {
    const detail = render(env);
    const text = collectText(detail.panel);
    assert.match(text, /Bounce rate/);
    assert.match(text, /\/welcome/);
    assert.match(text, /search\.example/);
    assert.match(text, /United States/);
  });

  view = render(env);
  assert.ok(
    findNode(view.panel, (n) => n.type === "Icon" && n.props.name === "ri:arrow-left-s-line"),
    "expected ri:arrow-left-s-line",
  );
  assert.ok(
    findNode(view.panel, (n) => n.type === "Icon" && n.props.name === "ri:arrow-right-up-line"),
    "expected ri:arrow-right-up-line",
  );

  const openBtn = findNode(view.panel, (n) => n.props.label === "Open in Rybbit");
  assert.ok(openBtn && typeof openBtn.props.onClick === "function");
  (openBtn.props.onClick as () => void)();
  assert.deepEqual(host.openURL.mock.calls, [["https://analytics.example/101/main"]]);

  // Escape shortcut returns to list page.
  const shortcuts = view.panel.props.shortcuts as Record<string, () => void>;
  shortcuts.Escape();
  await Promise.resolve();
  view = render(env);
  assert.match(collectText(view.panel), /Websites/);
  assert.doesNotMatch(collectText(view.panel), /Bounce rate/);

  // Switching app.locale dynamically translates span labels without stale top-level tr().
  host.system.mockResolvedValue("zh-Hans");
  await event("lifecycle", { type: "start" });
  await Promise.resolve();
  const zhView = render(env);
  const summaryChart = findNode(
    zhView.panel,
    (n) => n.type === "Chart" && n.props.label === "访客 · 过去 24 小时",
  );
  assert.ok(summaryChart, "expected dynamically localized span label on summary sparkline");
});

test("supports website visibility toggles and drag-to-reorder persistence", async () => {
  const host = setupHost({ secret: "rybbit-key" });
  createRybbitFetch();
  const { event, render, scheduled } = await loadDashboard();
  await event("lifecycle", { type: "start" });

  const env = { inputs: { baseURL: "https://analytics.example" } };
  await scheduled(env);
  let view = render(env);

  const list = findNode(view.panel, (n) => n.type === "List" && n.props.label === "Websites");
  assert.ok(list && typeof list.props.onReorder === "function");
  assert.deepEqual(
    list.children.map((c) => (typeof c === "string" ? "" : c.key)),
    ["101", "202"],
  );

  // Drag Blog (index 0) after Docs (index 2).
  (list.props.onReorder as (rows: number[], to: number) => void)([0], 2);
  await Promise.resolve();
  view = render(env);
  const reorderedList = findNode(
    view.panel,
    (n) => n.type === "List" && n.props.label === "Websites",
  );
  assert.deepEqual(
    reorderedList?.children.map((c) => (typeof c === "string" ? "" : c.key)),
    ["202", "101"],
  );

  // Open Settings, check grip Iconify icon, and hide Blog.
  const shortcuts = view.panel.props.shortcuts as Record<string, () => void>;
  shortcuts["CmdOrCtrl+,"]();
  await Promise.resolve();
  view = render(env);
  assert.ok(
    findNode(view.panel, (n) => n.type === "Icon" && n.props.name === "ri:draggable"),
    "expected ri:draggable grip icon",
  );

  const blogSwitch = findNode(
    view.panel,
    (n) => n.type === "SwitchBase" && n.props.label === "Show Blog",
  );
  assert.ok(blogSwitch && typeof blogSwitch.props.onChange === "function");
  (blogSwitch.props.onChange as (v: boolean) => void)(false);
  await Promise.resolve();

  view = render(env);
  // Only Docs (5 online) remains visible.
  assert.equal(view.tray.title, "5");
  const saved = JSON.parse(host.storage.get("rybbit.cfg") ?? "{}") as {
    hidden?: string[];
    order?: string[];
    customOrder?: boolean;
  };
  assert.deepEqual(saved.hidden, ["101"]);
  assert.deepEqual(saved.order, ["202", "101"]);
  assert.equal(saved.customOrder, true);

  shortcuts.Escape();
  await Promise.resolve();
  view = render(env);
  assert.match(collectText(view.panel), /Docs/);
  assert.doesNotMatch(collectText(view.panel), /Blog/);
  const order = findNode(view.panel, (n) => n.key === "order");
  assert.equal(order?.props.value, "custom");
  (order.props.onChange as (value: string) => void)("visitors");
  (view.panel.props.shortcuts as Record<string, () => void>)["CmdOrCtrl+,"]();
  const mode = findNode(render(env).panel, (n) => n.key === "order-mode");
  assert.equal(mode?.props.value, 0);
  (mode.props.onChange as (index: number) => void)(1);
  (view.panel.props.shortcuts as Record<string, () => void>).Escape();
  assert.equal(findNode(render(env).panel, (n) => n.key === "order")?.props.value, "custom");
});

test("builds multi-site widget summary and refuses to fabricate missing totals", async () => {
  setupHost({ secret: "rybbit-key" });
  const { state } = createRybbitFetch();
  const { event, render, scheduled } = await loadDashboard();
  await event("lifecycle", { type: "start" });

  const env = { inputs: { baseURL: "https://analytics.example" } };
  await scheduled(env);
  let view = render(env);

  // Both visible sites have totals: 300 + 120 = 420 visitors.
  assert.match(collectText(view.widget.small), /2 websites/);
  assert.match(collectText(view.widget.small), /420/);
  assert.match(collectText(view.widget.large), /blog\.example\.com/);
  assert.match(collectText(view.widget.large), /docs\.example\.com/);

  // Reload with one site failing overview stats on a clean session -> widget must not invent 0 totals.
  state.failOverview.add("202");
  const env2 = { inputs: { baseURL: "https://analytics2.example" } };
  await scheduled(env2);
  view = render(env2);

  const smallText = collectText(view.widget.small);
  assert.match(collectText(view.panel), /Try again/);
  assert.match(smallText, /Couldn't load statistics\. Open the dashboard to retry\./);
  assert.doesNotMatch(smallText, /Visitors · sum/);
});

test("renders Notch compact, minimal, and expanded views", async () => {
  const host = setupHost({ secret: "rybbit-key", notchMode: "compact" });
  createRybbitFetch();
  const { event, render, scheduled } = await loadDashboard();
  await event("lifecycle", { type: "start" });

  const env = { inputs: { baseURL: "https://analytics.example" } };
  await scheduled(env);

  let view = render(env);
  assert.equal(view.notch.compact.leading.type, "Icon");
  assert.equal(collectText(view.notch.compact.trailing), "12");
  assert.equal(view.notch.minimal.type, "Icon");
  assert.equal(view.notch.expanded, undefined);

  host.setNotchMode("expanded");
  view = render(env);
  assert.ok(view.notch.expanded, "expected expanded notch tree");
  const expandedText = collectText(view.notch.expanded);
  assert.match(expandedText, /2 websites/);
  assert.match(expandedText, /12 online/);
  assert.match(expandedText, /420/);
  assert.ok(
    findNode(view.notch.expanded, (n) => n.type === "Chart" && n.props.type === "area"),
    "expected area chart in expanded notch",
  );
});

test("redacts server error bodies and translates API status errors dynamically", async () => {
  const host = setupHost({ secret: "super-secret-api-key", locale: "zh-Hans" });
  const { state } = createRybbitFetch({
    orgErrorStatus: 401,
    orgErrorBody: '{"message":"bad key super-secret-api-key"}',
  });
  const { event, render, scheduled } = await loadDashboard();
  await event("lifecycle", { type: "start" });

  const env = { inputs: { baseURL: "https://analytics.example" } };
  await scheduled(env);
  let view = render(env);
  let serialized = JSON.stringify(view);
  assert.equal(serialized.includes("super-secret-api-key"), false);
  assert.match(collectText(view.panel), /API 密钥被拒绝/);

  // Malformed JSON also never leaks raw response text.
  host.system.mockResolvedValue("en-US");
  await event("lifecycle", { type: "start" });
  state.orgErrorStatus = null;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("not-json super-secret-api-key", { status: 200 })),
  );
  await scheduled(env);
  view = render(env);
  serialized = JSON.stringify(view);
  assert.equal(serialized.includes("super-secret-api-key"), false);
  assert.match(collectText(view.panel), /not valid|isn't valid Rybbit JSON/);
});

test("latches live visitor notifications, ignores invalid batches, rearms on drop, and opens overview on click", async () => {
  const host = setupHost({ secret: "rybbit-key" });
  const { state } = createRybbitFetch({ liveCounts: { "101": 50, "202": 51 } });
  const { event, render, scheduled } = await loadDashboard();
  await event("lifecycle", { type: "start" });

  const env = { inputs: { baseURL: "https://analytics.example" } };

  // Notifications disabled by default -> no alert even above 100.
  await scheduled(env);
  assert.equal(host.notices.length, 0);

  // Enable notifications in Settings.
  let view = render(env);
  const shortcuts = view.panel.props.shortcuts as Record<string, () => void>;
  shortcuts["CmdOrCtrl+,"]();
  view = render(env);
  const notifySwitch = findNode(
    view.panel,
    (n) =>
      n.type === "SwitchBase" && n.props.label === "Notify when live visitors exceed the threshold",
  );
  assert.ok(notifySwitch && typeof notifySwitch.props.onChange === "function");
  (notifySwitch.props.onChange as (v: boolean) => void)(true);

  // Equal to threshold (50 + 50 = 100) does not notify.
  state.liveCounts = { "101": 50, "202": 50 };
  await scheduled(env);
  assert.equal(host.notices.length, 0);

  // Exceeds threshold (50 + 51 = 101) -> notifies once silently and latches.
  state.liveCounts = { "101": 50, "202": 51 };
  await scheduled(env);
  assert.equal(host.notices.length, 1);
  assert.equal(host.notices[0].title, "Rybbit · 101 online");
  assert.equal(host.notices[0].options?.tag, "live-visitors");
  assert.equal(host.notices[0].options?.silent, true);
  assert.match(String(host.notices[0].options?.body), /Above 100 across 2 visible websites\./);

  // Clicking the notification returns to overview and opens the panel.
  await event("system", { type: "notification.click", id: "1", tag: "live-visitors" });
  assert.equal(host.openPanel.mock.calls.length, 1);
  assert.match(collectText(render(env).panel), /Websites/);

  // Remaining above threshold does not re-notify.
  state.liveCounts = { "101": 200, "202": 200 };
  await scheduled(env);
  assert.equal(host.notices.length, 1);

  // Invalid live count must not re-arm the latch.
  state.liveCounts = { "101": "NaN", "202": 0 };
  await scheduled(env);
  state.liveCounts = { "101": 50, "202": 51 };
  await scheduled(env);
  assert.equal(host.notices.length, 1);

  // Partial visible failure must not re-arm the latch.
  state.failActive.add("101");
  state.liveCounts = { "101": 0, "202": 0 };
  await scheduled(env);
  assert.equal(render(env).tray.title, "");
  state.failActive.delete("101");
  state.liveCounts = { "101": 50, "202": 51 };
  await scheduled(env);
  assert.equal(host.notices.length, 1);

  // Falling to threshold (100) re-arms; next rise triggers again.
  state.liveCounts = { "101": 50, "202": 50 };
  await scheduled(env);
  assert.equal(host.notices.length, 1);

  state.liveCounts = { "101": 60, "202": 45 };
  await scheduled(env);
  assert.equal(host.notices.length, 2);
  assert.equal(host.notices[1].title, "Rybbit · 105 online");

  // Validate threshold draft rejection keeps existing threshold and latch intact.
  shortcuts["CmdOrCtrl+,"]();
  await Promise.resolve();
  view = render(env);
  const thresholdInput = findNode(
    view.panel,
    (n) => n.type === "TextInputBase" && n.props.label === "Visitor threshold",
  );
  assert.ok(thresholdInput && typeof thresholdInput.props.onSubmit === "function");
  (thresholdInput.props.onSubmit as (v: string) => void)("-5");
  await Promise.resolve();
  view = render(env);
  assert.match(collectText(view.panel), /Enter a non-negative whole number\./);
  assert.equal(findAllNodes(view.panel, (n) => n.type === "SwitchBase").length, 4);

  // Lower threshold to 50 and hide Docs: a hidden site's live error must not block visible alerts.
  (thresholdInput.props.onSubmit as (v: string) => void)("50");
  await Promise.resolve();
  view = render(env);
  const hideDocs = findNode(
    view.panel,
    (n) => n.type === "SwitchBase" && n.props.label === "Show Docs",
  );
  assert.ok(hideDocs && typeof hideDocs.props.onChange === "function");
  (hideDocs.props.onChange as (v: boolean) => void)(false);
  await Promise.resolve();

  state.failActive.add("202");
  state.liveCounts = { "101": 60, "202": 0 };
  await scheduled(env);
  assert.equal(host.notices.length, 3);
  assert.equal(host.notices[2].title, "Rybbit · 60 online");
  assert.match(String(host.notices[2].options?.body), /Above 50 across 1 visible websites\./);
});

test("keeps the tray on 24 hourly points when starting in the 7D range", async () => {
  const host = setupHost({
    secret: "rybbit-key",
    storage: new Map([
      [
        "rybbit.cfg",
        JSON.stringify({
          range: 1,
          notifyEnabled: false,
          notifyThreshold: 1,
          notchSpikeAlert: true,
        }),
      ],
    ]),
  });
  createRybbitFetch();
  const { event, render, scheduled } = await loadDashboard();
  const env = { inputs: { baseURL: "https://analytics.example" } };
  Object.assign($metrix, { caniuse: async () => true });
  await event("lifecycle", { type: "start" });
  await scheduled(env);
  const view = render(env);
  const chart = findNode(view.tray.content, (n) => n.type === "Chart");
  assert.ok(chart);
  const series = chart.props.series as { points: unknown[] }[];
  assert.equal(series[0].points.length, 24);
  assert.ok(view.notch.activity);
  assert.equal(host.notices.length, 0);
  assert.equal(activeIntervals.length, 0);
});

test("opens dashboard inputs from the connection prompt", async () => {
  setupHost();
  const open = vi.fn(async () => {});
  Object.assign($metrix, { caniuse: async () => true, settings: { open } });
  vi.resetModules();
  const { event, render } = await import("../src/index.ts");
  await event("lifecycle", { type: "start" });
  const panel = render({ inputs: {} }).panel;
  const button = findNode(panel, (n) => n.props.label === "Open Settings");
  assert.ok(button && typeof button.props.onClick === "function");
  button.props.onClick();
  assert.deepEqual(open.mock.calls, [[{ section: "inputs" }]]);
});

test("persists segment choices and links validation to the threshold field", async () => {
  const host = setupHost({ secret: "fixture-key" });
  Object.assign($metrix, { caniuse: async () => true });
  vi.resetModules();
  const { event, render } = await import("../src/index.ts");
  await event("lifecycle", { type: "start" });
  const env = { inputs: { baseURL: "https://analytics.example" } };
  const shortcuts = render(env).panel.props.shortcuts as Record<string, () => void>;
  shortcuts["CmdOrCtrl+,"]();
  const control = (key: string) => {
    const node = findNode(render(env).panel, (n) => n.key === key);
    assert.ok(node, key);
    return node.props;
  };
  const styles = ["sparkline", "compact", "classic"];
  for (const [index, style] of styles.entries()) {
    (control("tray-style").onChange as (index: number) => void)(index);
    await Promise.resolve();
    assert.equal(control("tray-style").value, index);
    const saved = JSON.parse(host.storage.get("rybbit.cfg") ?? "{}") as { trayStyle: string };
    assert.equal(saved.trayStyle, style);
  }
  (control("notify-enabled").onChange as (enabled: boolean) => void)(true);
  await Promise.resolve();
  assert.equal(control("notify-enabled").value, true);
  assert.equal(control("notify-save").disabled, true);
  (control("notify-threshold").onChange as (value: string) => void)("-1");
  await Promise.resolve();
  assert.equal(control("notify-save").disabled, false);
  (control("notify-save").onClick as () => void)();
  await Promise.resolve();
  const invalid = control("notify-threshold");
  assert.equal(invalid.invalid, true);
  assert.ok(findNode(render(env).panel, (n) => n.key === invalid.errorMessage && !!n.key));
  (invalid.onSubmit as (value: string) => void)("42");
  await Promise.resolve();
  assert.equal(control("notify-threshold").invalid, false);
  assert.equal(control("notify-save").disabled, true);
  shortcuts.Escape();
  await Promise.resolve();
  assert.ok(findNode(render(env).panel, (n) => n.key === "range"));
});

test("keeps extreme counts and changes readable in compact views", () => {
  assert.equal(count(0), "0");
  assert.equal(count(1_200_000_000_000), "1.2T");
  assert.equal(percent(100_000), "10M%");
  assert.equal(percent(0.00001), "<0.1%");
  assert.equal(count(Infinity), "—");
  assert.equal(percent(NaN), "—");
});
