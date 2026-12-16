import assert from "node:assert/strict";
import { afterEach, beforeEach, test, vi } from "vite-plus/test";
import type { TreeNode } from "../src/bridge.ts";
import { bucketize, count, percent, SPANS, spanWindow } from "../src/format.ts";

type DashboardModule = typeof import("../src/index.ts");
let lastDashboard: DashboardModule | null = null;

function openSettingsView(panel: TreeNode): void {
  const btn = findNode(panel, (n) => n.key === "settings");
  assert.ok(btn && typeof btn.props.onClick === "function", "expected settings button");
  (btn.props.onClick as () => void)();
}

function assertCleanUiContract(view: {
  panel: TreeNode;
  notch?: {
    compact?: { leading?: TreeNode; trailing?: TreeNode | null };
    minimal?: TreeNode;
    expanded?: TreeNode;
  };
  tray?: { content?: TreeNode };
  widget?: Record<string, TreeNode>;
}): void {
  const forbiddenTypes = new Set(["Button", "PrimaryButton", "Select", "Switch", "Divider"]);
  const checkNode = (node: TreeNode, surface: string): void => {
    if (surface === "panel" || surface === "notch") {
      assert.equal(
        forbiddenTypes.has(node.type),
        false,
        `${surface} must not render bare native ${node.type}`,
      );
    }
    if (node.props.shortcuts && typeof node.props.shortcuts === "object") {
      for (const shortcut of Object.keys(node.props.shortcuts as Record<string, unknown>)) {
        assert.notEqual(
          shortcut.toLowerCase().replaceAll(" ", ""),
          "cmdorctrl+,",
          "must not bind host CmdOrCtrl+, shortcut",
        );
      }
    }
    if (node.type === "Chart") {
      assert.ok(
        typeof node.props.label === "string" && node.props.label.trim().length > 0,
        `${surface} Chart must have a non-empty accessible label`,
      );
    }
    if (node.props.disabled) {
      assert.equal(node.props.hover, undefined, `${surface} disabled node must not define hover`);
      assert.equal(
        node.props.pressed,
        undefined,
        `${surface} disabled node must not define pressed`,
      );
    }
    if (node.type === "SwitchBase") {
      assert.equal(
        node.props.tooltip,
        undefined,
        `${surface} SwitchBase should not duplicate row label as tooltip`,
      );
    }
    if (node.type === "ButtonBase") {
      const tip = typeof node.props.tooltip === "string" ? node.props.tooltip.trim() : "";
      const visibleText = collectText(node).trim();
      if (tip && visibleText) {
        assert.notEqual(tip, visibleText, `${surface} ButtonBase tooltip duplicates visible text`);
      }
    }
    if (node.type === "Text" && typeof node.props.tooltip === "string") {
      const visibleText = collectText(node).trim();
      if (visibleText && visibleText.length <= 25) {
        assert.notEqual(
          node.props.tooltip.trim(),
          visibleText,
          `${surface} Text tooltip duplicates short visible text: ${visibleText}`,
        );
      }
    }
    for (const child of node.children) {
      if (typeof child !== "string") checkNode(child, surface);
    }
  };

  checkNode(view.panel, "panel");
  if (view.notch?.expanded) checkNode(view.notch.expanded, "notch");
  if (view.tray?.content) checkNode(view.tray.content, "tray");

  if (view.widget) {
    const assertNoCallbacks = (node: TreeNode): void => {
      for (const [k, v] of Object.entries(node.props)) {
        assert.notEqual(
          typeof v,
          "function",
          `widget node ${node.type} must not have callback ${k}`,
        );
      }
      if (node.type === "Chart") {
        assert.ok(
          typeof node.props.label === "string" && node.props.label.trim().length > 0,
          "widget Chart must have a non-empty label",
        );
      }
      for (const child of node.children) {
        if (typeof child !== "string") assertNoCallbacks(child);
      }
    };
    for (const w of Object.values(view.widget)) assertNoCallbacks(w);
  }
}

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
  platform?: string;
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

  const invalidate = vi.fn<() => void>();
  const openURL = vi.fn<(url: string) => void>();
  const togglePanel = vi.fn<() => void>();
  const openPanel = vi.fn<() => Promise<void>>(async () => {});
  const system = vi.fn<() => Promise<string>>(async () => options.locale ?? "en-US");

  vi.stubGlobal("$metrix", {
    platform: options.platform ?? "darwin",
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
    invalidate,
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
  lastDashboard = await import("../src/index.ts");
  return lastDashboard;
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

  const fetchMock = vi.fn<(input: string | URL, init?: RequestInit) => Promise<Response>>(
    async (input, init) => {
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
        const stamp = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-${String(now.getUTCDate()).padStart(2, "0")} ${String(now.getUTCHours()).padStart(2, "0")}:00:00`;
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
              data: {
                data: [{ value: "search.example", count: 12, pageviews: 80 }],
                totalCount: 1,
              },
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
    },
  );

  vi.stubGlobal("fetch", fetchMock);
  return { state, fetchMock };
}

beforeEach(() => {
  activeIntervals.length = 0;
});

afterEach(async () => {
  if (lastDashboard) {
    await lastDashboard.event("lifecycle", { type: "stop" });
    lastDashboard = null;
  }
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
  openSettingsView(view.panel);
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
  openSettingsView(view.panel);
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
  assert.ok(view.notch);
  assert.equal(view.notch.compact.leading.type, "Icon");
  assert.equal(collectText(view.notch.compact.trailing), "12");
  assert.equal(view.notch.minimal.type, "Icon");
  assert.equal(view.notch.expanded, undefined);

  host.setNotchMode("expanded");
  view = render(env);
  assert.ok(view.notch?.expanded, "expected expanded notch tree");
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
  openSettingsView(view.panel);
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
  openSettingsView(render(env).panel);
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
  // Notch section is gated by canNotchActivity (false here): 1 notify + 2 site switches = 3.
  assert.equal(findAllNodes(view.panel, (n) => n.type === "SwitchBase").length, 3);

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
  assert.match(String(host.notices[2].options?.body), /Above 50 across 1 visible website\./);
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
  assert.ok(view.notch?.activity);
  assert.equal(host.notices.length, 0);
  assert.equal(activeIntervals.length, 0);
});

test("opens dashboard inputs from the connection prompt", async () => {
  setupHost();
  const open = vi.fn<(opts?: { section?: string }) => Promise<void>>(async () => {});
  Object.assign($metrix, { caniuse: async () => true, settings: { open } });
  const { event, render } = await loadDashboard();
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
  const { event, render } = await loadDashboard();
  await event("lifecycle", { type: "start" });
  const env = { inputs: { baseURL: "https://analytics.example" } };
  const initialPanel = render(env).panel;
  const shortcuts = initialPanel.props.shortcuts as Record<string, () => void>;
  openSettingsView(initialPanel);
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

test("passes UI contracts, isolates fixed dark Notch colors, centers dismiss-spike, and opens dashboard Settings when all sites are hidden", async () => {
  const host = setupHost({ secret: "rybbit-contract-key", notchMode: "expanded" });
  const darkQuery = Object.assign(new EventTarget(), { matches: false });
  const motionQuery = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal("matchMedia", (q: string) =>
    q.includes("reduced-motion") ? motionQuery : darkQuery,
  );
  const openHost = vi.fn<(opts?: { section?: string }) => Promise<void>>(async () => {});
  Object.assign($metrix, { caniuse: async () => true, settings: { open: openHost } });
  createRybbitFetch({ liveCounts: { "101": 6000, "202": 6000 } });

  const { event, render, scheduled } = await loadDashboard();
  const stateMod = await import("../src/state.ts");
  await event("lifecycle", { type: "start" });
  stateMod.patchCfg({ notifyThreshold: 10, notchSpikeAlert: true });

  const env = { openMode: "window" as const, inputs: { baseURL: "https://analytics.example" } };
  await scheduled(env);

  const light1 = render(env);
  assertCleanUiContract(light1);
  assert.equal(light1.tray.title, "12k");
  const trayText = findNode(light1.tray.content, (n) => n.type === "Text");
  assert.equal(trayText?.props.text, "12k");
  assert.equal(trayText?.props.fontFeatures, "tnum");

  // Dismiss spike button in Notch banner has center: true and uses fixed dark high-contrast colors.
  assert.ok(light1.notch?.expanded);
  const dismissBtn = findNode(light1.notch.expanded, (n) => n.key === "dismiss-spike");
  assert.equal(dismissBtn?.props.center, true);

  const inspectNotchColors = (node: TreeNode): void => {
    for (const key of ["textColor", "focusRingColor"]) {
      const val = node.props[key];
      if (typeof val === "string") {
        assert.equal(
          ["#1b1b21", "#62626d", "#107255", "#bb3430", "#059669", "text"].includes(val),
          false,
          `Notch ${key} leaked light color: ${val}`,
        );
      }
    }
    if (typeof node.props.background === "string") {
      assert.equal(
        ["#1b1b2112", "#1b1b2122", "#fafafa", "#ffffff"].includes(node.props.background),
        false,
        `Notch background leaked light color: ${node.props.background}`,
      );
    }
    for (const ch of node.children) {
      if (typeof ch !== "string") inspectNotchColors(ch);
    }
  };
  inspectNotchColors(light1.notch.expanded);
  if (light1.notch.compact.trailing) inspectNotchColors(light1.notch.compact.trailing);

  // Round-trip light -> dark -> light preserves theme consistency.
  darkQuery.matches = true;
  darkQuery.dispatchEvent(new Event("change"));
  const darkView = render(env);
  assertCleanUiContract(darkView);
  assert.equal(darkView.panel.props.theme, "vantablack");

  darkQuery.matches = false;
  darkQuery.dispatchEvent(new Event("change"));
  const light2 = render(env);
  assertCleanUiContract(light2);
  assert.equal(light2.panel.props.background, light1.panel.props.background);

  // Settings Notch auto-expand switch depends on notchSpikeAlert.
  openSettingsView(light2.panel);
  assert.ok(findNode(render(env).panel, (n) => n.key === "notch-spike-expand"));
  const spikeToggle = findNode(render(env).panel, (n) => n.key === "notch-spike-alert");
  assert.ok(spikeToggle && typeof spikeToggle.props.onChange === "function");
  (spikeToggle.props.onChange as (v: boolean) => void)(false);
  assert.equal(
    findNode(render(env).panel, (n) => n.key === "notch-spike-expand"),
    null,
  );

  // When every website is hidden, Problem() opens dashboard Settings instead of host inputs.
  stateMod.patchCfg({ hidden: ["101", "202"] });
  stateMod.back();
  const hiddenPanel = render(env).panel;
  assert.match(collectText(hiddenPanel), /Every website is hidden/);
  const settingsAction = findNode(hiddenPanel, (n) => n.key === "open-settings");
  assert.ok(settingsAction && typeof settingsAction.props.onClick === "function");
  (settingsAction.props.onClick as () => void)();
  assert.equal(openHost.mock.calls.length, 0);
  assert.match(collectText(render(env).panel), /Settings/);
  assert.equal(host.openURL.mock.calls.length, 0);
});

test("hides Notch surface, settings, and spike expansion on Linux", async () => {
  const setState = vi.fn<() => Promise<void>>(async () => {});
  setupHost({ secret: "linux-key", platform: "linux", notchMode: "expanded" });
  Object.assign($metrix, { caniuse: async () => true, notch: { setState } });
  createRybbitFetch({ liveCounts: { "101": 150, "202": 50 } });

  const { event, render, scheduled } = await loadDashboard();
  const stateMod = await import("../src/state.ts");
  await event("lifecycle", { type: "start" });
  stateMod.patchCfg({ notifyThreshold: 10, notchSpikeAlert: true, notchSpikeExpand: true });

  const env = { inputs: { baseURL: "https://analytics.example" } };
  await scheduled(env);
  const view = render(env);

  assert.equal("notch" in view, false);
  assert.equal(stateMod.activeSpike.value, null);
  assert.equal(setState.mock.calls.length, 0);

  openSettingsView(view.panel);
  const settingsPanel = render(env).panel;
  assert.equal(
    findNode(settingsPanel, (n) => n.key === "notch-spike-alert"),
    null,
  );
  assert.equal(
    findNode(settingsPanel, (n) => n.key === "notch-spike-expand"),
    null,
  );
});

test("adapts Windows wide small and square medium widgets, sets zero yDomain, and renders dash for blank site ranks", async () => {
  setupHost({ secret: "win-key", platform: "windows" });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      if (url.pathname === "/api/organizations") {
        return Response.json([
          {
            id: "org",
            sites: [
              { id: "1", name: "", domain: "" },
              { id: "2", name: "Docs", domain: "docs.example" },
            ],
          },
        ]);
      }
      if (url.pathname.endsWith("/overview")) {
        return Response.json({
          data: { users: 0, pageviews: 0, sessions: 0, bounce_rate: 0, session_duration: 0 },
        });
      }
      if (url.pathname.endsWith("/live-user-count")) return Response.json({ count: 0 });
      return Response.json({ data: [] });
    }),
  );

  const { event, render, scheduled } = await loadDashboard();
  await event("lifecycle", { type: "start" });
  const env = { inputs: { baseURL: "https://analytics.example" } };
  await scheduled(env);
  const view = render(env);

  assert.equal(
    typeof view.widget.small.children[1] === "object" && view.widget.small.children[1].type,
    "Row",
  );
  assert.equal(
    typeof view.widget.medium.children[1] === "object" && view.widget.medium.children[1].type,
    "Column",
  );
  const panelChart = findNode(view.panel, (n) => n.type === "Chart");
  assert.deepEqual(panelChart?.props.yDomain, [0, 1.08]);
  const widgetChart = findNode(view.widget.small, (n) => n.type === "Chart");
  assert.deepEqual(widgetChart?.props.yDomain, [0, 1.08]);
});

test("bucketizes non-UTC time zones accurately and avoids DST fall-back hour collisions", () => {
  const tokyoNow = new Date("2026-06-16T02:30:00Z");
  const [, , dayBuckets] = spanWindow(SPANS[1], tokyoNow, "Asia/Tokyo");
  const dayCounts = bucketize(
    [{ x: "2026-06-15T16:00:00Z", y: 31 }],
    dayBuckets,
    false,
    "Asia/Tokyo",
  );
  assert.equal(dayCounts.at(-1), 31);

  const dstNow = new Date("2026-11-01T07:20:00Z");
  const [, , dstBuckets] = spanWindow(SPANS[0], dstNow, "America/New_York");
  const dstCounts = bucketize(
    [
      { x: "2026-11-01T01:00:00-04:00", y: 8 },
      { x: "2026-11-01T01:00:00-05:00", y: 19 },
    ],
    dstBuckets,
    true,
    "America/New_York",
  );
  assert.equal(dstCounts[dstCounts.length - 3], 8);
  assert.equal(dstCounts[dstCounts.length - 2], 19);
});

test("rejects illegal URLs, handles stale races, lifecycle stop, reduced motion, localStorage failures, and sparkline 24h backfill", async () => {
  const host = setupHost({ secret: "rybbit-secret-token" });
  const darkQuery = Object.assign(new EventTarget(), { matches: false });
  const motionQuery = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal("matchMedia", (q: string) =>
    q.includes("reduced-motion") ? motionQuery : darkQuery,
  );
  Object.assign($metrix, { caniuse: async () => true });

  const { event, render, scheduled } = await loadDashboard();
  const stateMod = await import("../src/state.ts");
  await event("lifecycle", { type: "start" });

  // Illegal URLs never issue fetch or openURL.
  const fetchSpy = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fetchSpy);
  for (const badURL of [
    "javascript:alert(1)",
    "file:///etc/passwd",
    "https://u:p@rybbit.example",
  ]) {
    const badEnv = { inputs: { baseURL: badURL } };
    await scheduled(badEnv);
    assert.equal(fetchSpy.mock.calls.length, 0);
    assert.equal(stateMod.dashboardURL("101"), "");
    assert.match(collectText(render(badEnv).panel), /Invalid API endpoint URL\./);
  }
  stateMod.openExternalURL("javascript:alert(1)");
  assert.equal(host.openURL.mock.calls.length, 0);

  // Stale request race + detail retry + readable country tooltip + 5-min throttle on partial failure.
  let resolveFirst!: (res: Response) => void;
  let orgCalls = 0;
  let hourlyCalls = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      if (url.pathname === "/api/organizations") {
        orgCalls++;
        if (orgCalls === 1) {
          return new Promise<Response>((r) => {
            resolveFirst = r;
          });
        }
        return Response.json([
          {
            id: "org-1",
            sites: [
              { id: "ok", name: "Fresh", domain: "fresh.example" },
              { id: "bad", name: "Broken", domain: "broken.example" },
            ],
          },
        ]);
      }
      if (url.pathname.includes("/bad/")) return new Response("err", { status: 500 });
      if (url.pathname.endsWith("/overview")) {
        return Response.json({
          data: { users: 50, pageviews: 150, sessions: 60, bounce_rate: 20, session_duration: 90 },
        });
      }
      if (url.pathname.endsWith("/live-user-count")) return Response.json({ count: 3 });
      if (url.pathname.endsWith("/overview/time-series")) {
        if (url.searchParams.get("bucket") === "hour") hourlyCalls++;
        return Response.json({ data: [] });
      }
      if (url.pathname.endsWith("/metric")) {
        if (url.searchParams.get("parameter") === "country") {
          return Response.json({ data: { data: [{ value: "IS", count: 5, pageviews: 5 }] } });
        }
        return new Response("detail fail", { status: 500 });
      }
      return Response.json({});
    }),
  );

  const env = { inputs: { baseURL: "https://analytics.example" } };
  render(env);
  const firstRun = stateMod.refresh();
  const secondRun = stateMod.refresh();
  await secondRun;
  resolveFirst(
    Response.json([{ id: "stale", sites: [{ id: "old", name: "Stale", domain: "old.example" }] }]),
  );
  await firstRun;
  assert.match(collectText(render(env).panel), /Fresh/);
  assert.doesNotMatch(collectText(render(env).panel), /Stale/);
  assert.ok(stateMod.loadedAt.value > 0);

  // Open detail: Breakdown has no pseudo-hover, country uses Intl.DisplayNames, error has retry button.
  stateMod.openSite("ok");
  await vi.waitFor(() => assert.match(collectText(render(env).panel), /Iceland/));
  const detailPanel = render(env).panel;
  assert.ok(findNode(detailPanel, (n) => n.key === "retry-detail"));
  const countryBox = findNode(
    detailPanel,
    (n) => n.type === "Box" && collectText(n).includes("Iceland"),
  );
  assert.equal(countryBox?.props.hover, undefined);
  const countryText = findNode(
    countryBox,
    (n) => n.type === "Text" && collectText(n) === "Iceland",
  );
  assert.equal(countryText?.props.tooltip, "Iceland (IS)");

  // Reduced motion turns off chart appearDuration on the detail bar chart.
  motionQuery.matches = true;
  motionQuery.dispatchEvent(new Event("change"));
  await Promise.resolve();
  const detailChart = findNode(
    render(env).panel,
    (n) => n.type === "Chart" && n.props.type === "bar",
  );
  assert.ok(detailChart);
  assert.equal(detailChart.props.appear, false);
  assert.equal((detailChart.props.theme as { appearDuration?: number })?.appearDuration, 0);
  stateMod.back();

  // Switching back to Sparkline in 7D range triggers immediate 24h backfill.
  stateMod.patchCfg({ range: 1, trayStyle: "classic" });
  const env7d = { inputs: { baseURL: "https://analytics-7d.example" } };
  await scheduled(env7d);
  hourlyCalls = 0;
  stateMod.patchCfg({ trayStyle: "sparkline" });
  await vi.waitFor(() => assert.ok(hourlyCalls > 0));

  // localStorage errors are absorbed safely.
  vi.stubGlobal("localStorage", {
    getItem: () => {
      throw new Error("denied");
    },
    setItem: () => {
      throw new Error("quota");
    },
    removeItem: () => {},
  });
  assert.doesNotThrow(() => stateMod.patchCfg({ notifyThreshold: 77 }));

  // lifecycle: stop aborts active fetch and detaches matchMedia listeners.
  const signals: AbortSignal[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((_input: string | URL, init?: RequestInit) => {
      if (init?.signal) signals.push(init.signal);
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      });
    }),
  );
  const pendingActive = stateMod.refreshActive();
  await event("lifecycle", { type: "stop" });
  await pendingActive;
  assert.ok(signals.length > 0 && signals.every((sig) => sig.aborted));

  const callsBefore = host.invalidate.mock.calls.length;
  darkQuery.matches = true;
  darkQuery.dispatchEvent(new Event("change"));
  assert.equal(host.invalidate.mock.calls.length, callsBefore);
});
