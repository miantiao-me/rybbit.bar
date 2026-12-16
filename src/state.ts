import { batch, computed, signal } from "@preact/signals";
import {
  bucketize,
  SPANS,
  spanWindow,
  type BreakdownKind,
  type PartialSiteStats,
  type SeriesPoint,
  type SiteStats,
} from "./format.ts";
import { fill, tr } from "./i18n.ts";
import type { MetrixEnv, OpenMode } from "./metrix.d.ts";

export type Page = "sites" | "site" | "settings";
export type TrayStyle = "sparkline" | "compact" | "classic";

export interface ActiveSpike {
  id: string;
  live: number;
  threshold: number;
  expiresAt: number;
  siteId: string;
  siteName: string;
  topPath: string;
}

export interface BreakdownRow {
  x: string;
  y: number;
}

export interface SiteInfo {
  id: string;
  name: string;
  domain: string;
  active?: number | null;
}

export interface SiteRecord {
  id: string;
  name: string;
  domain: string;
  cur: PartialSiteStats;
  prev: PartialSiteStats;
  views: number[];
  visitors: number[];
  active: number | null;
  loaded: boolean;
  statsAvailable: boolean;
  seriesAvailable: boolean;
  err: string | null;
  detailGen: number;
  detailRequest?: AbortController;
  pages: BreakdownRow[] | null;
  referrers: BreakdownRow[] | null;
  countries: BreakdownRow[] | null;
  detailErr: string | null;
}

export interface StoredConfig {
  range: number;
  hidden: string[];
  order: string[];
  customOrder: boolean;
  notifyEnabled: boolean;
  notifyThreshold: number;
  trayStyle: TrayStyle;
  notchSpikeAlert: boolean;
  notchSpikeExpand: boolean;
}

export interface TotalsStats {
  pageviews: number;
  visitors: number;
  visits: number;
}

interface Session {
  base: string;
  key: string;
  configured: boolean;
}

interface RangeSnapshot {
  sites: SiteRecord[];
  buckets: Date[];
  loadedAt: number;
}

interface AlertBatch {
  g: number;
  revision: number;
  ids: string[];
  visible: string[];
}

interface SiteActiveResult {
  id: string;
  active: number | null;
}

interface ApiError extends Error {
  status?: number;
}

interface OrganizationResponse {
  sites?: Array<{
    id?: string | number | null;
    name?: string | null;
    domain?: string | null;
  }> | null;
}

interface OverviewResponse {
  data?: {
    users?: unknown;
    pageviews?: unknown;
    sessions?: unknown;
    bounce_rate?: unknown;
    session_duration?: unknown;
  } | null;
}

interface LiveCountResponse {
  count?: unknown;
}

interface TimeSeriesResponse {
  data?: Array<{
    time?: string | number | null;
    pageviews?: unknown;
    users?: unknown;
  }> | null;
}

interface MetricResponse {
  data?: {
    data?: Array<{
      value?: unknown;
      pageviews?: unknown;
      count?: unknown;
    }> | null;
  } | null;
}

function sameIDs(a: readonly string[], b: readonly string[]): boolean {
  return JSON.stringify(a.slice().sort()) === JSON.stringify(b.slice().sort());
}

function loadConfig(): StoredConfig {
  const base: StoredConfig = {
    range: 0,
    hidden: [],
    order: [],
    customOrder: false,
    notifyEnabled: false,
    notifyThreshold: 100,
    trayStyle: "sparkline",
    notchSpikeAlert: true,
    notchSpikeExpand: false,
  };
  try {
    const parsed = JSON.parse(localStorage.getItem("rybbit.cfg") || "{}") as Partial<StoredConfig>;
    Object.assign(base, parsed);
  } catch {
    // Use defaults when localStorage is empty or unavailable.
  }
  base.range = Math.min(Math.max(base.range | 0, 0), SPANS.length - 1);
  base.hidden = Array.isArray(base.hidden) ? base.hidden.map(String) : [];
  base.order = Array.isArray(base.order) ? base.order.map(String) : [];
  base.customOrder = base.customOrder === true;
  base.notifyEnabled = base.notifyEnabled === true;
  if (!Number.isSafeInteger(base.notifyThreshold) || base.notifyThreshold < 0) {
    base.notifyThreshold = 100;
  }
  if (
    base.trayStyle !== "sparkline" &&
    base.trayStyle !== "compact" &&
    base.trayStyle !== "classic"
  ) {
    base.trayStyle = "sparkline";
  }
  base.notchSpikeAlert = base.notchSpikeAlert !== false;
  base.notchSpikeExpand = base.notchSpikeExpand === true;
  return base;
}

export const cfg = signal<StoredConfig>(loadConfig());

export const canTrayContent = signal(false);
export const canTrayContentIcon = signal(false);
export const canNotchActivity = signal(false);
export const canNotchSetState = signal(false);
export const canOpenSettings = signal(false);
export const canOpenMode = signal(false);

export const openMode = signal<OpenMode>("flyout");
export const isWideWindow = computed(
  () => openMode.value === "window" || openMode.value === "fullscreen",
);

export const isLinux = (): boolean =>
  typeof $metrix !== "undefined" && $metrix.platform === "linux";

function addDefaultScheme(s: string): string {
  if (s.includes("://")) return s;
  // Add https:// only for bare hosts or host:port, never wrapping non-HTTP schemes like javascript:.
  if (/^(?:[^/:?#]+(?::\d+)?|\[[^\]]+\](?::\d+)?)(?:[/?#]|$)/.test(s)) {
    return `https://${s}`;
  }
  return s;
}

export function parseSafeHttpURL(raw: string): URL | null {
  if (!raw) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (u.username || u.password) return null;
  return u;
}

export function openExternalURL(url: string): void {
  const safe = parseSafeHttpURL(url);
  if (!safe) return;
  $metrix.openURL(safe.toString());
}

export const activeSpike = signal<ActiveSpike | null>(null);

let capsInit: Promise<void> | null = null;

export function initCapabilities(): Promise<void> {
  if (capsInit) return capsInit;
  if (typeof $metrix === "undefined" || typeof $metrix.caniuse !== "function") {
    capsInit = Promise.resolve();
    return capsInit;
  }
  const check = async (name: string): Promise<boolean> => {
    try {
      return Boolean(await $metrix.caniuse?.(name));
    } catch {
      return false;
    }
  };
  capsInit = Promise.all([
    check("render.tray.content"),
    check("render.tray.content.icon"),
    check("render.notch.activity"),
    check("notch.setState"),
    check("settings.open"),
    check("render.panel.openMode"),
  ]).then(([trayContent, trayIcon, notchAct, notchState, settingsOpen, panelMode]) => {
    batch(() => {
      canTrayContent.value = trayContent;
      canTrayContentIcon.value = trayIcon;
      canNotchActivity.value = notchAct;
      canNotchSetState.value = notchState;
      canOpenSettings.value = settingsOpen;
      canOpenMode.value = panelMode;
    });
    $metrix.invalidate();
  });
  return capsInit;
}

export function updateOpenMode(env?: MetrixEnv): void {
  const next = env?.openMode;
  if (next === "flyout" || next === "dialog" || next === "window" || next === "fullscreen") {
    if (openMode.value !== next) openMode.value = next;
  }
}

export function openHostSettings(): void {
  if (!canOpenSettings.value) return;
  try {
    void Promise.resolve($metrix.settings?.open?.({ section: "inputs" })).catch(() => {});
  } catch {
    // Ignore unsupported host settings calls.
  }
}

export function dismissSpike(): void {
  activeSpike.value = null;
  $metrix.invalidate();
}

function saveCfg(): void {
  try {
    localStorage.setItem("rybbit.cfg", JSON.stringify(cfg.value));
  } catch {
    // Ignore quota or disabled localStorage errors.
  }
}

let alertRevision = 0;
let alertLatched = false;

function resetAlert(): void {
  alertRevision++;
  alertLatched = false;
  activeSpike.value = null;
}

export const notifyDraft = signal(String(cfg.value.notifyThreshold));
export const notifyError = signal("");

export function patchCfg(patch: Partial<StoredConfig>): void {
  const old = cfg.value;
  const next: StoredConfig = { ...old, ...patch };
  if (
    old.notifyEnabled !== next.notifyEnabled ||
    old.notchSpikeAlert !== next.notchSpikeAlert ||
    old.notifyThreshold !== next.notifyThreshold ||
    !sameIDs(old.hidden, next.hidden)
  ) {
    resetAlert();
  }
  if (!next.notchSpikeAlert) {
    activeSpike.value = null;
  }
  cfg.value = next;
  saveCfg();
  if (
    old.trayStyle !== "sparkline" &&
    next.trayStyle === "sparkline" &&
    canTrayContent.value &&
    configured() &&
    sites.value.length > 0 &&
    sparkline24h.value.length < 2
  ) {
    launch(refreshHourly24h());
  }
}

export function saveThreshold(value: string = notifyDraft.value): void {
  notifyDraft.value = String(value);
  const n = Number(notifyDraft.value);
  if (!notifyDraft.value.trim() || !Number.isSafeInteger(n) || n < 0) {
    notifyError.value = tr("Enter a non-negative whole number.");
    return;
  }
  notifyError.value = "";
  if (n !== cfg.value.notifyThreshold) patchCfg({ notifyThreshold: n });
}

function optionalSecret(name: string): string {
  try {
    return $metrix.secret(name) || "";
  } catch {
    return "";
  }
}

let siteBase = "";
let envRef: MetrixEnv = { inputs: {} };
let session: Session | null = null;

export function configured(): boolean {
  const rawBase = envRef.inputs?.baseURL;
  const base = typeof rawBase === "string" ? rawBase.trim() : "";
  return Boolean(base && optionalSecret("apiKey").trim());
}

function normalizeEndpoint(raw: unknown): string {
  let s = (typeof raw === "string" ? raw : "").trim().replace(/\/+$/, "");
  if (!s) s = "https://app.rybbit.io";
  s = addDefaultScheme(s);
  const u = parseSafeHttpURL(s);
  if (!u) return "";
  const clean = u.toString().replace(/\/+$/, "");
  return clean.endsWith("/api") ? clean : `${clean}/api`;
}

export const sites = signal<SiteRecord[]>([]);
export const page = signal<Page>("settings");
export const openId = signal("");
export const listErr = signal("");
export const loading = signal(0);
export const loadedAt = signal(0);
export const buckets = signal<Date[]>([]);

let gen = 0;
let refreshController: AbortController | null = null;
let detailController: AbortController | null = null;
let activeController: AbortController | null = null;
let spikeController: AbortController | null = null;
let hourlyController: AbortController | null = null;
let activeRequest: Promise<void> | null = null;
const activeTimers = new Set<ReturnType<typeof setTimeout>>();
const rangeCache = new Map<number, RangeSnapshot>();

function scheduleTimeout(fn: () => void, ms: number): ReturnType<typeof setTimeout> {
  const id = setTimeout(() => {
    activeTimers.delete(id);
    fn();
  }, ms);
  activeTimers.add(id);
  return id;
}

function clearManagedTimeout(id: ReturnType<typeof setTimeout>): void {
  activeTimers.delete(id);
  clearTimeout(id);
}

export const currentGen = (): number => gen;

function abortRequests(): void {
  for (const id of activeTimers) clearTimeout(id);
  activeTimers.clear();
  if (refreshController) refreshController.abort();
  if (detailController) detailController.abort();
  if (activeController) activeController.abort();
  if (spikeController) spikeController.abort();
  if (hourlyController) hourlyController.abort();
  refreshController = null;
  detailController = null;
  activeController = null;
  spikeController = null;
  hourlyController = null;
  activeRequest = null;
}

export function stop(): void {
  gen++;
  capsInit = null;
  abortRequests();
  loading.value = 0;
}

function redactError(error: unknown, account: Session | null): string {
  const raw = error instanceof Error ? error.message : String(error);
  const out = account?.key ? raw.split(account.key).join("•••") : raw;
  return out.slice(0, 200);
}

export function initEndpoints(env?: MetrixEnv): void {
  envRef = env ?? { inputs: {} };
  const base = normalizeEndpoint(envRef.inputs?.baseURL);
  const key = optionalSecret("apiKey").trim();
  const isConfigured = configured();
  if (
    !session ||
    session.base !== base ||
    session.key !== key ||
    session.configured !== isConfigured
  ) {
    session = { base, key, configured: isConfigured };
    gen++;
    resetAlert();
    abortRequests();
    rangeCache.clear();
    hourlyBySite.value = new Map();
    activeRequest = null;
    batch(() => {
      loading.value = 0;
      sites.value = [];
      openId.value = "";
      listErr.value = "";
      loadedAt.value = 0;
      buckets.value = [];
      page.value = isConfigured ? "sites" : "settings";
    });
  }
  siteBase = base ? base.replace(/\/api$/, "") : "";
}

const API_MESSAGE_KEYS: Record<number, string> = {
  401: "The API key was rejected.",
  403: "Access was denied. Check the personal API key's site permissions and analytics:read access.",
  404: "Nothing found at this endpoint.",
  429: "Too many requests. Try again in a minute.",
};

async function api<T>(
  path: string,
  query: Record<string, string | number>,
  signal: AbortSignal,
): Promise<T> {
  const account = session;
  if (!account) throw new Error(tr("Could not reach the server."));
  const url = parseSafeHttpURL(account.base + path);
  if (!url) throw new Error(tr("Invalid API endpoint URL."));
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, String(v));
  let res: Response;
  try {
    res = await fetch(url.toString(), {
      signal,
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${account.key}`,
      },
    });
  } catch (error) {
    if (signal.aborted) throw signal.reason ?? error;
    throw new Error(tr("Could not reach the server."));
  }
  if (!res.ok) {
    if (res.body) await res.body.cancel();
    const messageKey = API_MESSAGE_KEYS[res.status];
    const err: ApiError = new Error(
      messageKey
        ? tr(messageKey)
        : fill(tr("The server answered {status}."), { status: res.status }),
    );
    err.status = res.status;
    throw err;
  }
  try {
    return (await res.json()) as T;
  } catch {
    throw new Error(tr("The server's answer isn't valid Rybbit JSON."));
  }
}

async function apiWebsites(signal: AbortSignal): Promise<SiteInfo[]> {
  const orgs = await api<OrganizationResponse[]>("/organizations", {}, signal);
  const all = (Array.isArray(orgs) ? orgs : []).flatMap((org) => org.sites ?? []);
  const map = new Map<string, SiteInfo>();
  for (const item of all) {
    if (item.id == null) continue;
    const id = String(item.id);
    map.set(id, {
      id,
      name: item.name || item.domain || id,
      domain: item.domain || "",
    });
  }
  return [...map.values()];
}

function timeQuery(
  from: number,
  to: number,
  now: number = Date.now(),
): Record<string, string | number> {
  const end = Math.max(0, Math.floor((now - to) / 60000));
  return {
    past_minutes_start: end + Math.max(1, Math.ceil((to - from) / 60000)),
    past_minutes_end: end,
    time_zone: $metrix.timeZone || "UTC",
  };
}

async function apiStats(
  id: string,
  from: number,
  to: number,
  signal: AbortSignal,
): Promise<[SiteStats, SiteStats]> {
  const path = `/sites/${encodeURIComponent(id)}/overview`;
  const now = Date.now();
  const currentQuery = timeQuery(from, to, now);
  const width = Number(currentQuery.past_minutes_start) - Number(currentQuery.past_minutes_end);
  const previousQuery = {
    ...currentQuery,
    past_minutes_end: currentQuery.past_minutes_start,
    past_minutes_start: Number(currentQuery.past_minutes_start) + width,
  };
  const [current, previous] = await Promise.all([
    api<OverviewResponse>(path, currentQuery, signal),
    api<OverviewResponse>(path, previousQuery, signal),
  ]);
  const adapt = (res: OverviewResponse): SiteStats => {
    const s = res.data ?? {};
    const visits = Number(s.sessions) || 0;
    return {
      visitors: Number(s.users) || 0,
      pageviews: Number(s.pageviews) || 0,
      visits,
      bounces: (visits * (Number(s.bounce_rate) || 0)) / 100,
      totaltime: visits * (Number(s.session_duration) || 0),
    };
  };
  return [adapt(current), adapt(previous)];
}

function activeNumber(value: unknown): number {
  if (
    (typeof value !== "number" && typeof value !== "string") ||
    (typeof value === "string" && !value.trim())
  ) {
    throw new Error(tr("Invalid live count"));
  }
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new Error(tr("Invalid live count"));
  return n;
}

async function apiActive(id: string, signal: AbortSignal): Promise<number> {
  const res = await api<LiveCountResponse>(
    `/sites/${encodeURIComponent(id)}/live-user-count`,
    { minutes: 5 },
    signal,
  );
  return activeNumber(res?.count);
}

async function apiSeries(
  id: string,
  from: number,
  to: number,
  unit: "hour" | "day",
  signal: AbortSignal,
): Promise<[SeriesPoint[], SeriesPoint[]]> {
  const res = await api<TimeSeriesResponse>(
    `/sites/${encodeURIComponent(id)}/overview/time-series`,
    { ...timeQuery(from, to), bucket: unit },
    signal,
  );
  const rows = res.data ?? [];
  return [
    rows.map((point) => ({ x: point.time, y: point.pageviews })),
    rows.map((point) => ({ x: point.time, y: point.users })),
  ];
}

async function apiMetrics(
  id: string,
  kind: BreakdownKind,
  from: number,
  to: number,
  limit: number,
  signal: AbortSignal,
): Promise<BreakdownRow[]> {
  const res = await api<MetricResponse>(
    `/sites/${encodeURIComponent(id)}/metric`,
    {
      ...timeQuery(from, to),
      parameter: kind === "path" ? "pathname" : kind,
      limit,
    },
    signal,
  );
  const rows = res.data?.data ?? [];
  return rows.map((point) => ({
    x:
      typeof point.value === "string" || typeof point.value === "number" ? String(point.value) : "",
    y: Number(kind === "path" ? point.pageviews : point.count) || 0,
  }));
}

export function dashboardURL(id: string): string {
  if (!siteBase) return "";
  return parseSafeHttpURL(`${siteBase}/${encodeURIComponent(id)}/main`)?.toString() ?? "";
}

function emptySite(w: SiteInfo): SiteRecord {
  return {
    id: w.id,
    name: w.name,
    domain: w.domain,
    cur: {},
    prev: {},
    views: [],
    visitors: [],
    active: w.active ?? null,
    loaded: false,
    statsAvailable: false,
    seriesAvailable: false,
    err: null,
    detailGen: -1,
    pages: null,
    referrers: null,
    countries: null,
    detailErr: null,
  };
}

function cloneSites(list: readonly SiteRecord[]): SiteRecord[] {
  return list.map((s) => ({
    ...s,
    cur: { ...s.cur },
    prev: { ...s.prev },
    views: s.views.slice(),
    visitors: s.visitors.slice(),
    pages: s.pages && s.pages.map((row) => ({ ...row })),
    referrers: s.referrers && s.referrers.map((row) => ({ ...row })),
    countries: s.countries && s.countries.map((row) => ({ ...row })),
  }));
}

function cacheRange(): void {
  rangeCache.set(cfg.value.range, {
    sites: cloneSites(sites.value),
    buckets: buckets.value.slice(),
    loadedAt: loadedAt.value,
  });
}

export function launch(task: Promise<unknown>): void {
  // UI handlers return immediately so the host can render the loading frame.
  void Promise.resolve(task).catch(() => {});
}

export function launchRefresh(): void {
  launch(refresh());
}

const siteById = (id: string): SiteRecord | null => sites.value.find((s) => s.id === id) ?? null;

export const openSiteData = computed<SiteRecord | null>(() => {
  const s = siteById(openId.value);
  return s ? { ...s } : null;
});

const byName = (x: SiteRecord, y: SiteRecord): number => {
  const xn = (x.name || "").toLowerCase();
  const yn = (y.name || "").toLowerCase();
  return xn < yn ? -1 : xn > yn ? 1 : 0;
};

// ordered returns every site: the user's own order, or most visitors first.
export const ordered = computed<SiteRecord[]>(() => {
  const out = sites.value.slice();
  if (cfg.value.customOrder) {
    const rank = (s: SiteRecord): number => {
      const i = cfg.value.order.indexOf(s.id);
      return i >= 0 ? i : cfg.value.order.length;
    };
    out.sort((x, y) => {
      const rx = rank(x);
      const ry = rank(y);
      return rx !== ry ? rx - ry : byName(x, y);
    });
    return out;
  }
  out.sort((x, y) => {
    const xv = x.cur.visitors ?? 0;
    const yv = y.cur.visitors ?? 0;
    return xv !== yv ? yv - xv : byName(x, y);
  });
  return out;
});

export const visible = computed<SiteRecord[]>(() =>
  ordered.value.filter((s) => !cfg.value.hidden.includes(s.id)),
);

export const totals = computed<[TotalsStats, TotalsStats, number[], boolean]>(() => {
  const cur: TotalsStats = { pageviews: 0, visitors: 0, visits: 0 };
  const prev: TotalsStats = { pageviews: 0, visitors: 0, visits: 0 };
  let visitors: number[] | null = null;
  let loaded = true;
  let complete = true;
  for (const s of visible.value) {
    if (!s.loaded) loaded = false;
    for (const k of ["pageviews", "visitors", "visits"] as const) {
      cur[k] += s.cur[k] ?? 0;
      prev[k] += s.prev[k] ?? 0;
    }
    if (!s.seriesAvailable) complete = false;
    if (!complete) continue;
    if (visitors === null) visitors = Array.from({ length: s.visitors.length }, () => 0);
    for (let i = 0; i < Math.min(visitors.length, s.visitors.length); i++) {
      visitors[i] += s.visitors[i];
    }
  }
  return [cur, prev, complete ? (visitors ?? []) : [], loaded];
});

const hourlyBySite = signal(new Map<string, number[]>());
export const sparkline24h = computed(() => {
  const lines = visible.value.map((site) => hourlyBySite.value.get(site.id));
  if (!lines.length || lines.some((line) => !line)) return [];
  return lines[0]!.map((_, i) => lines.reduce((sum, line) => sum + line![i], 0));
});

async function hourlyVisitors(signal: AbortSignal): Promise<Map<string, number[]>> {
  const result = new Map<string, number[]>();
  const [from, to, hourBuckets] = spanWindow(SPANS[0], new Date(), $metrix.timeZone);
  await Promise.all(
    sites.value.map(async (site) => {
      if (cfg.value.range === 0) {
        if (site.seriesAvailable) result.set(site.id, site.visitors);
      } else if (canTrayContent.value && cfg.value.trayStyle === "sparkline") {
        const series = await apiSeries(site.id, from, to, "hour", signal).catch(() => null);
        if (series) result.set(site.id, bucketize(series[1], hourBuckets, true, $metrix.timeZone));
      }
    }),
  );
  return result;
}

async function refreshHourly24h(): Promise<void> {
  if (!configured() || !session || sites.value.length === 0) return;
  if (hourlyController) hourlyController.abort();
  const ctrl = new AbortController();
  hourlyController = ctrl;
  const g = gen;
  const timer = scheduleTimeout(() => ctrl.abort(), 12_000);
  try {
    const hourly = await hourlyVisitors(ctrl.signal);
    if (g !== gen || hourlyController !== ctrl) return;
    if (hourly.size > 0) {
      const merged = new Map(hourlyBySite.value);
      for (const [id, series] of hourly) merged.set(id, series);
      hourlyBySite.value = merged;
      $metrix.invalidate();
    }
  } catch {
    // Keep existing sparkline data when background 24h fetch fails.
  } finally {
    clearManagedTimeout(timer);
    if (hourlyController === ctrl) hourlyController = null;
  }
}

export const liveTotal = computed(() => {
  if (!visible.value.length) return null;
  let total = 0;
  for (const site of visible.value) {
    if (site.active === null) return null;
    total += site.active;
  }
  return total;
});

function alertBatch(g: number, revision: number, list: readonly SiteRecord[]): AlertBatch {
  return {
    g,
    revision,
    ids: list.map((s) => s.id),
    visible: list.filter((s) => !cfg.value.hidden.includes(s.id)).map((s) => s.id),
  };
}

function evaluateAlert(
  alert: AlertBatch,
  results: readonly (SiteActiveResult | undefined)[],
): void {
  const wantNotif = cfg.value.notifyEnabled;
  const wantNotch = !isLinux() && cfg.value.notchSpikeAlert && canNotchActivity.value;
  if (
    alert.g !== gen ||
    alert.revision !== alertRevision ||
    (!wantNotif && !wantNotch) ||
    !sameIDs(
      alert.ids,
      sites.value.map((s) => s.id),
    ) ||
    !alert.visible.length
  ) {
    return;
  }
  let total = 0;
  let topSiteId = alert.visible[0];
  let topSiteActive = -1;
  for (const id of alert.visible) {
    const result = results.find((r) => r && r.id === id);
    if (!result || result.active === null) return;
    total += result.active;
    if (result.active > topSiteActive) {
      topSiteActive = result.active;
      topSiteId = id;
    }
  }
  if (total <= cfg.value.notifyThreshold) {
    alertLatched = false;
    if (activeSpike.value) {
      activeSpike.value = null;
      $metrix.invalidate();
    }
    return;
  }
  if (alertLatched) {
    if (activeSpike.value) {
      const topSite = siteById(topSiteId);
      activeSpike.value = {
        ...activeSpike.value,
        live: total,
        siteId: topSiteId,
        siteName: topSite?.domain || topSite?.name || activeSpike.value.siteName,
      };
    }
    return;
  }
  alertLatched = true;
  if (wantNotch) {
    const topSite = siteById(topSiteId);
    const spikeId = `spike-${Date.now()}`;
    const spike: ActiveSpike = {
      id: spikeId,
      live: total,
      threshold: cfg.value.notifyThreshold,
      expiresAt: Date.now() + 15 * 60_000,
      siteId: topSiteId,
      siteName: topSite?.domain || topSite?.name || topSiteId,
      topPath: "",
    };
    activeSpike.value = spike;
    if (cfg.value.notchSpikeExpand && canNotchSetState.value) {
      void $metrix.notch?.setState?.("expanded", { durationMs: 8000 })?.catch(() => {});
    }
    if (spikeController) spikeController.abort();
    const ctrl = new AbortController();
    spikeController = ctrl;
    const t = scheduleTimeout(() => ctrl.abort(), 8_000);
    const now = Date.now();
    void apiMetrics(topSiteId, "path", now - 3_600_000, now, 1, ctrl.signal)
      .then((rows) => {
        if (alert.g !== gen || activeSpike.value?.id !== spikeId) return;
        const first = rows[0]?.x;
        if (first) {
          activeSpike.value = { ...activeSpike.value, topPath: first };
          $metrix.invalidate();
        }
      })
      .catch(() => {})
      .finally(() => {
        clearManagedTimeout(t);
        if (spikeController === ctrl) spikeController = null;
      });
  }
  if (!wantNotif || typeof Notification !== "function") return;
  const body = fill(
    tr(
      alert.visible.length === 1
        ? "Above {threshold} across 1 visible website."
        : "Above {threshold} across {n} visible websites.",
    ),
    {
      threshold: cfg.value.notifyThreshold,
      n: alert.visible.length,
    },
  );
  try {
    new Notification(`Rybbit · ${fill(tr("{n} online"), { n: total })}`, {
      body,
      tag: "live-visitors",
      silent: true,
    });
  } catch {
    // Ignore host notification delivery errors.
  }
}

function merge(list: readonly SiteInfo[]): void {
  if (
    !sameIDs(
      list.map((s) => s.id),
      sites.value.map((s) => s.id),
    )
  ) {
    resetAlert();
  }
  const keep = new Map(sites.value.map((s) => [s.id, s]));
  const next = list.map((w) => {
    const s = keep.get(w.id) ?? emptySite(w);
    s.name = w.name;
    s.domain = w.domain;
    return s;
  });
  batch(() => {
    sites.value = next;
    if (page.value === "site" && !siteById(openId.value)) {
      page.value = "sites";
      openId.value = "";
    }
  });
}

async function loadSite(
  g: number,
  id: string,
  sp: (typeof SPANS)[number],
  from: number,
  to: number,
  bks: readonly Date[],
  signal: AbortSignal,
): Promise<SiteActiveResult | undefined> {
  const account = session;
  const [stats, series, active] = await Promise.allSettled([
    apiStats(id, from, to, signal),
    apiSeries(id, from, to, sp.hours ? "hour" : "day", signal),
    apiActive(id, signal),
  ]);
  if (g !== gen) return undefined;
  const next = sites.value.slice();
  const s = next.find((x) => x.id === id);
  if (!s) return undefined;
  s.err = null;
  for (const r of [stats, series, active]) {
    if (r.status === "rejected") {
      s.err = redactError(r.reason, account);
      break;
    }
  }
  s.statsAvailable = stats.status === "fulfilled";
  s.seriesAvailable = series.status === "fulfilled";
  if (stats.status === "fulfilled") [s.cur, s.prev] = stats.value;
  if (series.status === "fulfilled") {
    s.views = bucketize(series.value[0], bks, sp.hours, $metrix.timeZone);
    s.visitors = bucketize(series.value[1], bks, sp.hours, $metrix.timeZone);
  }
  s.active = active.status === "fulfilled" ? active.value : null;
  s.loaded = true;
  sites.value = next;
  $metrix.invalidate();
  return { id, active: active.status === "fulfilled" ? active.value : null };
}

// Each generation owns its busy state; superseded requests cannot hold it open.
export async function refresh(knownSites = false): Promise<void> {
  if (!configured()) return;
  abortRequests();
  const controller = (refreshController = new AbortController());
  const signal = controller.signal;
  const timer = scheduleTimeout(
    () => controller.abort(new Error(tr("The request timed out."))),
    12_000,
  );
  const account = session;
  activeRequest = null;
  const g = ++gen;
  let revision = alertRevision;
  const sp = SPANS[cfg.value.range];
  const [from, to, bks] = spanWindow(sp, new Date(), $metrix.timeZone);
  batch(() => {
    buckets.value = bks;
    loading.value = 1;
    listErr.value = "";
  });
  $metrix.invalidate();
  try {
    if (!knownSites || sites.value.length === 0) {
      const list = await apiWebsites(signal);
      if (g !== gen) return;
      const unchanged = revision === alertRevision;
      merge(list);
      if (unchanged) revision = alertRevision;
      $metrix.invalidate();
    }
    const list = sites.value
      .slice()
      .sort((a, b) => (a.id === openId.value ? -1 : b.id === openId.value ? 1 : 0));
    const detail = page.value === "site" && openId.value ? loadDetail(signal) : null;
    const batchAlert = alertBatch(g, revision, list);
    const [results] = await Promise.all([
      Promise.all(list.map((w) => loadSite(g, w.id, sp, from, to, bks, signal))),
      detail,
    ]);
    if (g !== gen) return;
    evaluateAlert(batchAlert, results);
    const hourly = await hourlyVisitors(signal);
    if (g === gen) {
      if (hourly.size > 0) {
        const merged = new Map(hourlyBySite.value);
        for (const [id, series] of hourly) merged.set(id, series);
        hourlyBySite.value = merged;
      }
      // Keep the 5-minute full-refresh throttle even when an individual site keeps failing.
      if (!listErr.value) {
        loadedAt.value = Date.now();
      }
      cacheRange();
    }
  } catch (error) {
    if (g === gen) {
      listErr.value = redactError(error, account);
    }
  } finally {
    clearManagedTimeout(timer);
    if (refreshController === controller) refreshController = null;
    if (g === gen) {
      loading.value--;
      $metrix.invalidate();
    }
  }
}

// refreshActive updates how many people are on each site now.
export async function refreshActive(): Promise<void> {
  if (!configured() || sites.value.length === 0 || loading.value > 0) return;
  if (activeRequest) return activeRequest;
  const g = gen;
  const current = sites.value.slice();
  const batchAlert = alertBatch(g, alertRevision, current);
  if (activeController) activeController.abort();
  const controller = new AbortController();
  activeController = controller;
  const timer = scheduleTimeout(() => controller.abort(), 12_000);
  const task = (async () => {
    const counts = await Promise.all(
      current.map((s) => apiActive(s.id, controller.signal).catch(() => null)),
    );
    if (g !== gen || controller.signal.aborted) return;
    current.forEach((s, i) => {
      s.active = counts[i];
    });
    sites.value = sites.value.slice();
    evaluateAlert(
      batchAlert,
      current.map((s, i) => ({ id: s.id, active: counts[i] })),
    );
    $metrix.invalidate();
  })();
  activeRequest = task;
  try {
    await task;
  } finally {
    clearManagedTimeout(timer);
    if (activeController === controller) activeController = null;
    if (activeRequest === task) activeRequest = null;
  }
}

// loadDetail loads the breakdowns the site's page shows, once per range.
export async function loadDetail(parentSignal?: AbortSignal): Promise<void> {
  const s = siteById(openId.value);
  if (!s || s.detailGen === gen) return;
  const account = session;
  const g = gen;
  s.detailGen = g;
  s.detailErr = null;
  sites.value = sites.value.slice();
  const sp = SPANS[cfg.value.range];
  const [from, to] = spanWindow(sp, new Date(), $metrix.timeZone);
  if (detailController) detailController.abort();
  const controller = (detailController = new AbortController());
  s.detailRequest = controller;
  controller.signal.addEventListener(
    "abort",
    () => {
      if (s.detailRequest === controller) s.detailGen = -1;
    },
    { once: true },
  );
  const abort = () => controller.abort();
  if (parentSignal) parentSignal.addEventListener("abort", abort, { once: true });
  // Capture this detail request's budget independently of subsequent refreshes.
  const timer = scheduleTimeout(
    () => controller.abort(new Error(tr("The request timed out."))),
    12_000,
  );
  loading.value++;
  $metrix.invalidate();
  const [pages, referrers, countries] = await Promise.allSettled([
    apiMetrics(s.id, "path", from, to, 6, controller.signal),
    apiMetrics(s.id, "referrer", from, to, 6, controller.signal),
    apiMetrics(s.id, "country", from, to, 6, controller.signal),
  ]);
  clearManagedTimeout(timer);
  if (parentSignal) parentSignal.removeEventListener("abort", abort);
  const superseded = detailController !== controller;
  if (!superseded) detailController = null;
  if (g === gen) loading.value--;
  const cur = siteById(s.id);
  if (
    !cur ||
    g !== gen ||
    cur.detailRequest !== controller ||
    superseded ||
    controller.signal.aborted
  ) {
    return;
  }
  if (pages.status === "fulfilled") cur.pages = pages.value;
  if (referrers.status === "fulfilled") cur.referrers = referrers.value;
  if (countries.status === "fulfilled") cur.countries = countries.value;
  for (const r of [pages, referrers, countries]) {
    if (r.status === "rejected") {
      cur.detailErr = redactError(r.reason, account);
      break;
    }
  }
  sites.value = sites.value.slice();
  $metrix.invalidate();
}

export function openSite(id: string): void {
  batch(() => {
    page.value = "site";
    openId.value = id;
  });
  launch(loadDetail());
  $metrix.invalidate();
}

export function setRange(index: number): void {
  if (index === cfg.value.range || index < 0 || index >= SPANS.length) return;
  cacheRange();
  const cached = rangeCache.get(index);
  batch(() => {
    patchCfg({ range: index });
    sites.value = cached ? cloneSites(cached.sites) : sites.value.map(emptySite);
    loadedAt.value = cached ? cached.loadedAt : 0;
    if (cached) buckets.value = cached.buckets.slice();
  });
  launch(refresh(true));
}

export const stale = (): boolean => loadedAt.value === 0 || Date.now() - loadedAt.value > 60e3;

export function setCustomOrder(on: boolean): void {
  if (on === cfg.value.customOrder) return;
  const patch: Partial<StoredConfig> = { customOrder: on };
  if (on && cfg.value.order.length === 0) patch.order = ordered.value.map((s) => s.id);
  patchCfg(patch);
}

export function setOrder(order: string[]): void {
  patchCfg({ order, customOrder: true });
}

export function toggleHidden(id: string): void {
  const hidden = cfg.value.hidden.slice();
  const i = hidden.indexOf(id);
  if (i >= 0) hidden.splice(i, 1);
  else hidden.push(id);
  patchCfg({ hidden });
}

// moveRows moves the items at `rows` together, in order, before the item at `to`
// counted in the original list (`to` may equal items.length for the end).
export function moveRows(
  items: readonly SiteRecord[],
  rows: readonly number[] | null | undefined,
  to: number,
): string[] {
  const inRows = (i: number): boolean => (rows ?? []).includes(i);
  const picked: string[] = [];
  const rest: string[] = [];
  let at = to;
  items.forEach((s, i) => {
    if (inRows(i)) {
      picked.push(s.id);
      if (i < to) at--;
    } else {
      rest.push(s.id);
    }
  });
  at = Math.min(Math.max(at, 0), rest.length);
  return [...rest.slice(0, at), ...picked, ...rest.slice(at)];
}

// reorderVisible moves dragged rows among shown sites while preserving hidden
// sites' positions in the persisted order.
export function reorderVisible(
  vis: readonly SiteRecord[],
  rows: readonly number[] | null | undefined,
  to: number,
): void {
  const moved = moveRows(vis, rows, to);
  const all = ordered.value.map((s) => s.id);
  let j = 0;
  for (let i = 0; i < all.length; i++) {
    if (!cfg.value.hidden.includes(all[i])) {
      all[i] = moved[j++];
    }
  }
  setOrder(all);
}

export function back(): void {
  batch(() => {
    page.value = "sites";
    openId.value = "";
  });
}
