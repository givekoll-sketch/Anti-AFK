import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity, House, Info, Keyboard, Moon, Sun, Monitor,
  RefreshCw, Play, Square, Pause, CheckCircle2, AlertCircle,
  Clock3, RotateCw, Footprints, ArrowUp, Download, Github, ScrollText,
  SlidersHorizontal, Puzzle, Languages, Palette, Sparkles, ExternalLink, Store,
  Trash2, Power, X, Search, Copy, Pencil, Plus, BarChart3, Upload
} from "lucide-react";
import logoSmall from "../assets/logo-small.png";
import logo from "../assets/logo.png";
import { translate, type Language, type LocaleKey } from "./locales";
import type { ActionName, IntervalConfig, MinecraftWindow, Profile, ProfileStore, RuntimeStatus, SessionStats } from "../electron/shared";
import { MAX_MINECRAFT_WINDOWS, normalizeInterval } from "../electron/domain";
import "./feature-pages.css";
import "./update-banner.css";
import "./theme.css";

type CatalogPlugin = {
  id: string; name: string; version: string; author: string; description: string;
  actions: ActionName[]; downloadUrl: string;
};
type InstalledPlugin = Omit<CatalogPlugin, "downloadUrl"> & { enabled: boolean };
type UpdateState = {
  status: "idle" | "checking" | "available" | "latest" | "downloading" | "downloaded" | "error";
  message: string;
  version?: string;
};
type PageId = "home" | "keys" | "log" | "stats" | "settings" | "plugins" | "about";
type AppLogEntry = { timestamp: string; level: "info" | "warning" | "error"; message: string };
type ThemeId = "dark" | "light" | "midnight" | "ocean" | "forest" | "sunset" | "rose" | "amethyst";
type StyleId = "default" | "minecraft" | "oled" | "nether" | "end" | "aurora" | "forest" | "ocean" | "sunset" | "graphite";
type OverlayStyleId = "glass" | "minimal" | "hud" | "wide";
const actionInfo: { id: ActionName; title: LocaleKey; desc: LocaleKey; icon: any }[] = [
  { id: "camera", title: "camera", desc: "cameraDesc", icon: RotateCw },
  { id: "jump", title: "jump", desc: "jumpDesc", icon: ArrowUp },
  { id: "walk", title: "walk", desc: "walkDesc", icon: Footprints }
];

type Translate = (key: LocaleKey, values?: Record<string, string | number>) => string;

function SessionCard({ stats, t, current = false }: { stats: SessionStats; t: Translate; current?: boolean }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!current) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [current]);
  const endedAt = stats.endedAt ?? now;
  const duration = Math.max(0, endedAt - stats.startedAt);
  const durationText = `${Math.floor(duration / 3600000).toString().padStart(2, "0")}:${Math.floor((duration % 3600000) / 60000).toString().padStart(2, "0")}:${Math.floor((duration % 60000) / 1000).toString().padStart(2, "0")}`;
  return (
    <article className="panel session-card">
      <div className="session-card-head">
        <div><h2>{stats.profileName}</h2><span>{new Date(stats.startedAt).toLocaleString()}</span></div>
        {current && <span className="running-pill running">{t("sessionCurrent")}</span>}
      </div>
      <div className="session-metrics">
        <span><strong>{durationText}</strong>{t("sessionDuration")}</span>
        <span><strong>{stats.cycles}</strong>{t("cyclesCompleted")}</span>
        <span><strong>{stats.actionCounts.camera}</strong>{t("cameraCount")}</span>
        <span><strong>{stats.actionCounts.jump}</strong>{t("jumpCount")}</span>
        <span><strong>{stats.actionCounts.walk}</strong>{t("walkCount")}</span>
        <span><strong>{stats.errors}</strong>{t("errorsCount")}</span>
      </div>
      {stats.clientStats?.length ? <details className="session-targets">
        <summary>{t("selectedWindowCount", { count: stats.clientStats.length })}</summary>
        <div className="session-targets-list">{stats.clientStats.map(client => <div key={client.targetId}>
          <strong>{t("clientNumber", { number: client.clientNumber })}</strong>
          <span>{t("cameraCount")}: {client.actionCounts.camera} · {t("jumpCount")}: {client.actionCounts.jump} · {t("walkCount")}: {client.actionCounts.walk} · {t("errorsCount")}: {client.errors}{client.lastActionAt ? ` · ${t("lastAction")}: ${new Date(client.lastActionAt).toLocaleTimeString()}` : ""}</span>
        </div>)}</div>
      </details> : null}
    </article>
  );
}

function StatisticsOverview({
  history,
  current,
  t
}: {
  history: SessionStats[];
  current: SessionStats | null;
  t: Translate;
}) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!current) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [current]);
  const sessions = current ? [...history, current] : history;
  const durationMs = sessions.reduce(
    (total, session) => total + Math.max(0, (session.endedAt ?? now) - session.startedAt),
    0
  );
  const durationText = `${Math.floor(durationMs / 3600000).toString().padStart(2, "0")}:${Math.floor((durationMs % 3600000) / 60000).toString().padStart(2, "0")}:${Math.floor((durationMs % 60000) / 1000).toString().padStart(2, "0")}`;
  const successfulActions = sessions.reduce(
    (total, session) => total + session.actionCounts.camera + session.actionCounts.jump + session.actionCounts.walk,
    0
  );
  const errors = sessions.reduce((total, session) => total + session.errors, 0);
  return (
    <div className="panel session-metrics stats-overview">
      <span><strong>{durationText}</strong>{t("totalRuntime")}</span>
      <span><strong>{sessions.length}</strong>{t("sessionsCount")}</span>
      <span><strong>{successfulActions}</strong>{t("successfulActions")}</span>
      <span><strong>{errors}</strong>{t("errorsCount")}</span>
    </div>
  );
}

export default function App() {
  const [page, setPage] = useState<PageId>("home");
  const [theme, setTheme] = useState<ThemeId>("dark");
  const [language, setLanguage] = useState<Language>("ru");
  const [style, setStyle] = useState<StyleId>("default");
  const [animations, setAnimations] = useState(true);
  const [animationLevel, setAnimationLevel] = useState(100);
  const [hotkeys, setHotkeys] = useState({ start: "F6", stop: "F7", pause: "F8" });
  const [lowResourceMode, setLowResourceMode] = useState(false);
  const [capturingHotkey, setCapturingHotkey] = useState<"start" | "stop" | "pause" | null>(null);
  const [windows, setWindows] = useState<MinecraftWindow[]>([]);
  const [selectedWindowIds, setSelectedWindowIds] = useState<string[]>([]);
  const [actions, setActions] = useState<ActionName[]>(["camera", "jump"]);
  const [interval, setIntervalValue] = useState("5");
  const [unit, setUnit] = useState<"seconds" | "minutes" | "hours">("minutes");
  const [intervalMode, setIntervalMode] = useState<"fixed" | "random">("fixed");
  const [randomMin, setRandomMin] = useState("5");
  const [randomMax, setRandomMax] = useState("10");
  const [profileStore, setProfileStore] = useState<ProfileStore | null>(null);
  const [profilesLoaded, setProfilesLoaded] = useState(false);
  const [sessionHistory, setSessionHistory] = useState<SessionStats[]>([]);
  const [minimizeToTray, setMinimizeToTray] = useState(false);
  const [launchAtStartup, setLaunchAtStartup] = useState(false);
  const [showActivityLog, setShowActivityLog] = useState(false);
  const [overlayOpacity, setOverlayOpacity] = useState(80);
  const [overlaySize, setOverlaySize] = useState<"compact" | "normal" | "large">("normal");
  const [overlayStyle, setOverlayStyle] = useState<OverlayStyleId>("glass");
  const [status, setStatus] = useState<RuntimeStatus>({
    running: false, paused: false, message: "Ожидание запуска",
    lastActionAt: null, nextActionAt: null, intervalMs: 300000,
    profileName: null, sessionStats: null
  });
  const runtimeRunningRef = useRef(false);
  runtimeRunningRef.current = status.running;
  const [update, setUpdate] = useState<UpdateState>({ status: "idle", message: "Проверка ещё не выполнялась" });
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [skipUpdateWarning, setSkipUpdateWarning] = useState(false);
  const [decliningUpdate, setDecliningUpdate] = useState(false);
  const [updatePromptDismissed, setUpdatePromptDismissed] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [logs, setLogs] = useState<AppLogEntry[]>([]);
  const [toast, setToast] = useState("");
  const [pluginTab, setPluginTab] = useState<"market" | "mine">("market");
  const [pluginCatalog, setPluginCatalog] = useState<CatalogPlugin[]>([]);
  const [installedPlugins, setInstalledPlugins] = useState<InstalledPlugin[]>([]);
  const [pluginWarning, setPluginWarning] = useState("");
  const [pluginLoading, setPluginLoading] = useState(false);
  const [pluginBusy, setPluginBusy] = useState("");
  const [pluginSearch, setPluginSearch] = useState("");
  const [pluginDetails, setPluginDetails] = useState<CatalogPlugin | InstalledPlugin | null>(null);
  const [pendingSetting, setPendingSetting] = useState<{ rollback: () => void } | null>(null);
  const selectedWindows = useMemo(
    () => selectedWindowIds
      .map(id => windows.find(gameWindow => gameWindow.id === id))
      .filter((gameWindow): gameWindow is MinecraftWindow => gameWindow !== undefined),
    [windows, selectedWindowIds]
  );
  const activeProfile = profileStore?.profiles.find(profile => profile.id === profileStore.activeProfileId) ?? null;
  const filteredPluginCatalog = pluginCatalog.filter(plugin =>
    `${plugin.name} ${plugin.description} ${plugin.author}`.toLocaleLowerCase().includes(pluginSearch.toLocaleLowerCase())
  );
  const t = (key: LocaleKey, values?: Record<string, string | number>) => translate(language, key, values);

  useEffect(() => {
    window.antiAfk.loadSettings().then(saved => {
      if (saved) {
        if (saved.theme) setTheme(saved.theme as ThemeId);
        if (["ru", "en", "es", "pt", "ko", "ja", "zh", "pl", "fr", "de", "tr", "uk", "it", "nl"].includes(saved.language)) setLanguage(saved.language);
        if (["default", "minecraft", "oled", "nether", "end", "aurora", "forest", "ocean", "sunset", "graphite"].includes(saved.style)) setStyle(saved.style as StyleId);
        if (typeof saved.animations === "boolean") setAnimations(saved.animations);
        if (Number.isFinite(saved.animationLevel)) setAnimationLevel(Math.min(100, Math.max(10, Number(saved.animationLevel))));
        if (saved.hotkeys && typeof saved.hotkeys === "object") {
          const keys = saved.hotkeys as { start?: unknown; stop?: unknown; pause?: unknown };
          setHotkeys({
            start: typeof keys.start === "string" ? keys.start : "F6",
            stop: typeof keys.stop === "string" ? keys.stop : "F7",
            pause: typeof keys.pause === "string" ? keys.pause : "F8"
          });
        }
        setLowResourceMode(saved.lowResourceMode === true);
        const savedWindowIds = Array.isArray(saved.selectedWindows)
          ? Array.from(new Set(saved.selectedWindows.filter((id: unknown): id is string => typeof id === "string")))
          : typeof saved.selected === "string" && saved.selected ? [saved.selected] : [];
        setSelectedWindowIds(savedWindowIds.slice(0, MAX_MINECRAFT_WINDOWS));
        setSkipUpdateWarning(saved.skipUpdateWarning === true);
        setMinimizeToTray(saved.minimizeToTray === true);
        setLaunchAtStartup(saved.launchAtStartup === true);
        setShowActivityLog(saved.showActivityLog === true);
        if (Number.isFinite(saved.overlayOpacity)) setOverlayOpacity(Math.min(100, Math.max(35, saved.overlayOpacity)));
        if (["compact", "normal", "large"].includes(saved.overlaySize)) setOverlaySize(saved.overlaySize);
        if (["glass", "minimal", "hud", "wide"].includes(saved.overlayStyle)) setOverlayStyle(saved.overlayStyle);
        if (saved.unit === "seconds" || saved.unit === "minutes" || saved.unit === "hours") setUnit(saved.unit);
      }
      return window.antiAfk.getProfiles().then(store => {
        setProfileStore(store);
        setProfilesLoaded(true);
        const profile = store.profiles.find(item => item.id === store.activeProfileId);
        if (profile) loadProfileIntoEditor(profile, saved?.unit);
      });
    }).catch(() => notify("Не удалось загрузить настройки"))
      .finally(() => setSettingsLoaded(true));
    window.antiAfk.getStatus().then(setStatus).catch(() => notify("Не удалось получить состояние Anti-AFK"));
    const offStatus = window.antiAfk.onStatus(setStatus);
    const offWindows = window.antiAfk.onWindowsChanged(found => {
      setWindows(found);
      setSelectedWindowIds(current => {
        if (runtimeRunningRef.current) return current;
        const available = current.filter(id => found.some(gameWindow => gameWindow.id === id));
        if (available.length) return available;
        return found.length ? [found[0].id] : [];
      });
    });
    const showUpdate = (state: UpdateState) => {
      setUpdate(state);
      if (state.status === "available") {
        setDecliningUpdate(false);
        setUpdatePromptDismissed(false);
      }
    };
    const offUpdate = window.antiAfk.onUpdate(showUpdate);
    const offLog = window.antiAfk.onLog(entry => setLogs(current => [entry, ...current].slice(0, 500)));
    window.antiAfk.getUpdateState().then(showUpdate).catch(() => {
      setUpdate({ status: "error", message: "Не удалось получить состояние обновлений" });
    });
    scanWindows();
    return () => { offStatus(); offWindows(); offUpdate(); offLog(); };
  }, []);

  useEffect(() => {
    if (page !== "log") return;
    window.antiAfk.getLogs()
      .then(setLogs)
      .catch(() => notify("Не удалось загрузить журнал действий"));
  }, [page]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.style = style;
    document.documentElement.dataset.animations = String(animations);
    document.documentElement.style.setProperty("--animation-scale", String(animationLevel / 100));
    document.documentElement.lang = language;
    if (!settingsLoaded) return;
    window.antiAfk.saveSettings({
      theme, language, style, animations, animationLevel, hotkeys, lowResourceMode,
      actions, interval, unit, selected: selectedWindowIds[0] ?? "", selectedWindows: selectedWindowIds, skipUpdateWarning,
      minimizeToTray, launchAtStartup, showActivityLog, overlayOpacity, overlaySize, overlayStyle
    })
      .catch(() => notify("Не удалось сохранить настройки"));
  }, [theme, language, style, animations, actions, interval, unit, selectedWindowIds, skipUpdateWarning,
    minimizeToTray, launchAtStartup, showActivityLog, overlayOpacity, overlaySize, overlayStyle,
    animationLevel, hotkeys, lowResourceMode, settingsLoaded]);

  useEffect(() => {
    if (!profilesLoaded || !activeProfile) return;
    const multiplier = unit === "seconds" ? 1000 : unit === "minutes" ? 60000 : 3600000;
    let intervalConfig: IntervalConfig;
    try {
      intervalConfig = normalizeInterval(intervalMode === "fixed"
        ? { mode: "fixed", intervalMs: Math.round(Number(interval) * multiplier) }
        : { mode: "random", minMs: Math.round(Number(randomMin) * multiplier), maxMs: Math.round(Number(randomMax) * multiplier) });
    } catch {
      return;
    }
    const unchanged = activeProfile.actions.length === actions.length &&
      activeProfile.actions.every(action => actions.includes(action)) &&
      JSON.stringify(activeProfile.interval) === JSON.stringify(intervalConfig);
    if (unchanged) return;
    const profile = { ...activeProfile, actions, interval: intervalConfig };
    const saveTimer = window.setTimeout(() => {
      window.antiAfk.saveProfile(profile).then(setProfileStore).catch(error => {
        notify(error instanceof Error ? error.message : "Не удалось сохранить профиль");
      });
    }, 250);
    return () => window.clearTimeout(saveTimer);
  }, [profilesLoaded, activeProfile, actions, interval, unit, intervalMode, randomMin, randomMax]);

  useEffect(() => {
    if (page === "plugins") void refreshPlugins();
  }, [page]);

  useEffect(() => {
    if (!capturingHotkey) return;
    const capture = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const parts: string[] = [];
      if (event.ctrlKey) parts.push("Ctrl");
      if (event.altKey) parts.push("Alt");
      if (event.shiftKey) parts.push("Shift");
      if (!["Control","Alt","Shift","Meta"].includes(event.key)) parts.push(event.key === " " ? "Space" : event.key.toUpperCase());
      if (parts.length) {
        setHotkeys(current => ({ ...current, [capturingHotkey]: parts.join("+") }));
        setCapturingHotkey(null);
      }
    };
    window.addEventListener("keydown", capture, true);
    return () => window.removeEventListener("keydown", capture, true);
  }, [capturingHotkey]);

  useEffect(() => {
    if (page !== "stats") return;
    window.antiAfk.getSessions().then(setSessionHistory).catch(() => notify(t("sessionsLoadFailed")));
  }, [page, status.running]);

  function loadProfileIntoEditor(profile: Profile, preferredUnit?: unknown) {
    const nextUnit = preferredUnit === "seconds" || preferredUnit === "hours" || preferredUnit === "minutes"
      ? preferredUnit
      : "minutes";
    const multiplier = nextUnit === "seconds" ? 1000 : nextUnit === "minutes" ? 60000 : 3600000;
    const format = (milliseconds: number) => String(Number((milliseconds / multiplier).toFixed(6)));
    setActions(profile.actions);
    setUnit(nextUnit);
    setIntervalMode(profile.interval.mode);
    if (profile.interval.mode === "fixed") {
      setIntervalValue(format(profile.interval.intervalMs));
      setRandomMin(format(profile.interval.intervalMs));
      setRandomMax(format(profile.interval.intervalMs));
    } else {
      setRandomMin(format(profile.interval.minMs));
      setRandomMax(format(profile.interval.maxMs));
      setIntervalValue(format(profile.interval.minMs));
    }
  }

  async function applyProfileStore(store: ProfileStore) {
    setProfileStore(store);
    const selectedProfile = store.profiles.find(profile => profile.id === store.activeProfileId);
    if (selectedProfile) loadProfileIntoEditor(selectedProfile, unit);
  }

  async function scanWindows() {
    setDetecting(true);
    try {
      const found = await window.antiAfk.detectWindows();
      setWindows(found);
      setSelectedWindowIds(current => {
        if (runtimeRunningRef.current) return current;
        const available = current.filter(id => found.some(gameWindow => gameWindow.id === id));
        return available.length ? available : found.length ? [found[0].id] : [];
      });
      if (!found.length) setToast(t("toastNoWindows"));
    } catch {
      setToast(t("toastScanFailed"));
    } finally { setDetecting(false); }
  }

  function toggleWindowSelection(id: string) {
    if (selectedWindowIds.includes(id)) {
      setSelectedWindowIds(current => current.filter(windowId => windowId !== id));
      return;
    }
    if (selectedWindowIds.length >= MAX_MINECRAFT_WINDOWS) {
      notify(t("windowSelectionLimit"));
      return;
    }
    setSelectedWindowIds(current => [...current, id]);
  }

  function notify(message: string) {
    setToast(message);
    window.setTimeout(() => setToast(""), 2800);
  }

  async function clearActivityLog() {
    if (!window.confirm(t("clearLogsConfirm"))) return;
    try {
      await window.antiAfk.clearLogs();
      setLogs([]);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Не удалось очистить журнал");
    }
  }

  async function refreshPlugins() {
    setPluginLoading(true);
    try {
      const result = await window.antiAfk.getPluginCatalog();
      setPluginCatalog(result.plugins);
      setInstalledPlugins(result.installed);
      setPluginWarning(result.warning ?? "");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Не удалось загрузить каталог плагинов");
    } finally {
      setPluginLoading(false);
    }
  }

  async function installPlugin(pluginId: string) {
    setPluginBusy(pluginId);
    try {
      setInstalledPlugins(await window.antiAfk.installPlugin(pluginId));
      setPluginTab("mine");
      notify(t("installed"));
    } catch (error) {
      notify(error instanceof Error ? error.message : "Не удалось установить плагин");
    } finally {
      setPluginBusy("");
    }
  }

  async function togglePlugin(plugin: InstalledPlugin) {
    setPluginBusy(plugin.id);
    try {
      setInstalledPlugins(await window.antiAfk.setPluginEnabled(plugin.id, !plugin.enabled));
    } catch (error) {
      notify(error instanceof Error ? error.message : "Не удалось изменить состояние плагина");
    } finally {
      setPluginBusy("");
    }
  }

  async function removePlugin(pluginId: string) {
    setPluginBusy(pluginId);
    try {
      setInstalledPlugins(await window.antiAfk.removePlugin(pluginId));
      setPluginDetails(null);
      notify(t("remove"));
    } catch (error) {
      notify(error instanceof Error ? error.message : "Не удалось удалить плагин");
    } finally {
      setPluginBusy("");
    }
  }

  function currentProfileValue(): Profile | null {
    if (!activeProfile) return null;
    const multiplier = unit === "seconds" ? 1000 : unit === "minutes" ? 60000 : 3600000;
    try {
      const intervalConfig = normalizeInterval(intervalMode === "fixed"
        ? { mode: "fixed", intervalMs: Math.round(Number(interval) * multiplier) }
        : { mode: "random", minMs: Math.round(Number(randomMin) * multiplier), maxMs: Math.round(Number(randomMax) * multiplier) });
      return { ...activeProfile, actions, interval: intervalConfig };
    } catch {
      return null;
    }
  }

  async function saveActiveProfile() {
    const profile = currentProfileValue();
    if (!profile) throw new Error(t("randomBoundsInvalid"));
    const store = await window.antiAfk.saveProfile(profile);
    setProfileStore(store);
  }

  async function selectProfile(profileId: string) {
    try {
      await saveActiveProfile();
      await applyProfileStore(await window.antiAfk.selectProfile(profileId));
    } catch (error) {
      notify(error instanceof Error ? error.message : "Не удалось переключить профиль");
    }
  }

  async function createProfile() {
    const name = window.prompt(t("profileNamePrompt"));
    if (name === null) return;
    try {
      await saveActiveProfile();
      await applyProfileStore(await window.antiAfk.createProfile(name));
    } catch (error) {
      notify(error instanceof Error ? error.message : "Не удалось создать профиль");
    }
  }

  async function renameProfile() {
    if (!activeProfile) return;
    const name = window.prompt(t("profileNamePrompt"), activeProfile.name);
    if (name === null) return;
    try {
      await saveActiveProfile();
      await applyProfileStore(await window.antiAfk.renameProfile(activeProfile.id, name));
    } catch (error) {
      notify(error instanceof Error ? error.message : "Не удалось переименовать профиль");
    }
  }

  async function copyProfile() {
    if (!activeProfile) return;
    try {
      await saveActiveProfile();
      await applyProfileStore(await window.antiAfk.copyProfile(activeProfile.id));
    } catch (error) {
      notify(error instanceof Error ? error.message : "Не удалось скопировать профиль");
    }
  }

  async function deleteProfile() {
    if (!activeProfile || !window.confirm(t("deleteProfileConfirm"))) return;
    try {
      await applyProfileStore(await window.antiAfk.deleteProfile(activeProfile.id));
    } catch (error) {
      notify(error instanceof Error ? error.message : "Не удалось удалить профиль");
    }
  }

  async function importProfile() {
    try {
      const store = await window.antiAfk.importProfile();
      if (store) {
        await applyProfileStore(store);
        notify(t("profileImported"));
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : "Не удалось импортировать профиль");
    }
  }

  async function exportProfile() {
    if (!activeProfile) return;
    try {
      await saveActiveProfile();
      if (await window.antiAfk.exportProfile(activeProfile.id)) notify(t("profileExported"));
    } catch (error) {
      notify(error instanceof Error ? error.message : "Не удалось экспортировать профиль");
    }
  }

  async function start() {
    if (!selectedWindows.length) return notify(t("toastWindowSelect"));
    if (!actions.length) return notify(t("toastActionSelect"));
    if (!activeProfile) return notify(t("profileLoadFailed"));
    const multiplier = unit === "seconds" ? 1000 : unit === "minutes" ? 60000 : 3600000;
    let intervalConfig: IntervalConfig;
    try {
      intervalConfig = normalizeInterval(intervalMode === "fixed"
        ? { mode: "fixed", intervalMs: Math.round(Number(interval) * multiplier) }
        : { mode: "random", minMs: Math.round(Number(randomMin) * multiplier), maxMs: Math.round(Number(randomMax) * multiplier) });
    } catch {
      return notify(t("randomBoundsInvalid"));
    }
    try {
      await saveActiveProfile();
    } catch (error) {
      return notify(error instanceof Error ? error.message : t("randomBoundsInvalid"));
    }
    try {
      const result = await window.antiAfk.start({
        targets: selectedWindows,
        profileId: activeProfile.id,
        profileName: activeProfile.name,
        actions,
        interval: intervalConfig
      });
      notify(result.ok ? t("started") : result.message);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Не удалось запустить Anti-AFK");
    }
  }

  const nav: { id: PageId; label: string; icon: typeof House }[] = [
    { id: "home" as const, label: t("home"), icon: House },
    { id: "keys" as const, label: t("hotkeys"), icon: Keyboard },
    { id: "stats" as const, label: t("statistics"), icon: BarChart3 },
    { id: "settings" as const, label: t("settings"), icon: SlidersHorizontal },
    { id: "plugins" as const, label: t("plugins"), icon: Puzzle },
    { id: "about" as const, label: t("about"), icon: Info }
  ];
  if (showActivityLog) {
    nav.splice(2, 0, { id: "log", label: t("log"), icon: ScrollText });
  }
  const showUpdateBanner = settingsLoaded && !updatePromptDismissed &&
    (update.status === "available" || update.status === "downloading" || update.status === "downloaded");

  function declineUpdate() {
    if (skipUpdateWarning) {
      setUpdatePromptDismissed(true);
      return;
    }
    setDecliningUpdate(true);
  }

  function downloadUpdate() {
    setDecliningUpdate(false);
    void window.antiAfk.downloadUpdate();
  }

  function acknowledgeDecline() {
    setDecliningUpdate(false);
    setUpdatePromptDismissed(true);
  }

  function applySetting<T>(current: T, next: T, setter: (value: T) => void) {
    if (current === next) return;
    setter(next);
    setPendingSetting({ rollback: () => setter(current) });
  }

  function localizeStatus(message: string) {
    const statusKeys: Record<string, LocaleKey> = {
      "Действие выполнено": "statusActive",
      "Подготовка управления": "statusPreparing",
      "Ожидание выполнения": "statusWaiting",
      "Выполняются действия Minecraft": "actions",
      "Окно потеряло фокус или не удалось его активировать": "statusFocusLost",
      "Ожидаем фокус Minecraft — переключитесь в игру": "statusWaitingFocus",
      "Ожидание запуска": "statusIdle",
      "Не удалось выполнить действие": "statusError",
      "Окно Minecraft больше недоступно — ввод остановлен, выберите окно заново": "statusTargetLost",
      "Не удалось загрузить список плагинов": "statusPluginsFailed",
      "Сессия приостановлена": "paused",
      "Сессия остановлена": "notRunning",
      "Windows отклонила ввод. Запустите Anti-AFK с теми же правами, что и Minecraft.": "statusElevation"
    };
    if (message.startsWith("Выполняется: ")) {
      const action = message.slice("Выполняется: ".length);
      const actionKeys: Record<string, LocaleKey> = {
        "Поворот камеры": "camera", "Прыжок": "jump", "Ходьба": "walk"
      };
      return t("statusExecuting", { action: t(actionKeys[action] ?? "actions") });
    }
    if (message.startsWith("Не удалось отправить ввод:")) {
      return `${t("statusInputError")}: ${message.slice("Не удалось отправить ввод:".length).trim()}`;
    }
    if (message.startsWith("Не удалось отправить ввод в окно ")) {
      return `${t("statusInputError")}: ${message.slice("Не удалось отправить ввод в окно ".length)}`;
    }
    if (message.startsWith("Не удалось выполнить цикл:")) {
      return `${t("statusError")}: ${message.slice("Не удалось выполнить цикл:".length).trim()}`;
    }
    if (message.startsWith("Windows отклонила ввод для окна ")) return t("statusElevation");
    if (message.startsWith("Окно недоступно: ")) {
      return t("statusTargetPartial", {
        window: message.slice("Окно недоступно: ".length).replace(/\. Остальные клиенты продолжают работу\.?$/, "")
      });
    }
    if (message.startsWith("Окно Minecraft недоступно:")) return t("statusTargetLost");
    if (message.startsWith("Окно потеряло фокус или не удалось активировать:")) {
      return `${t("statusFocusLost")}: ${message.slice("Окно потеряло фокус или не удалось активировать:".length).trim()}`;
    }
    if (message.includes("окно потеряло фокус")) return t("statusFocusLost");
    const key = statusKeys[message];
    return key ? t(key) : message;
  }

  let intervalIsValid = true;
  const intervalMultiplier = unit === "seconds" ? 1000 : unit === "minutes" ? 60000 : 3600000;
  try {
    normalizeInterval(intervalMode === "fixed"
      ? { mode: "fixed", intervalMs: Math.round(Number(interval) * intervalMultiplier) }
      : { mode: "random", minMs: Math.round(Number(randomMin) * intervalMultiplier), maxMs: Math.round(Number(randomMax) * intervalMultiplier) });
  } catch {
    intervalIsValid = false;
  }
  const canStart = selectedWindows.length > 0 && actions.length > 0 && activeProfile !== null &&
    profilesLoaded && intervalIsValid;

  function localizeUpdateMessage() {
    switch (update.status) {
      case "idle": return t("updateIdle");
      case "checking": return t("updateChecking");
      case "available": return t("updateIntro");
      case "latest": return t("updateLatest");
      case "downloading": return t("updateDownloading", { version: update.version ?? "" });
      case "downloaded": return t("updateReady", { version: update.version ?? "" });
      case "error": return `${t("updateError")}: ${update.message}`;
    }
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark"><img src={logoSmall} alt="" /></div>
          <div><div className="brand-name">ANTI-AFK</div>          <div className="brand-sub">{t("brandSubtitle")}</div></div>
        </div>
        <div className="nav-caption">{t("menu")}</div>
        <nav className="sidebar-nav">{nav.map(item => {
          const Icon = item.icon;
          return <button key={item.id} className={`nav-item ${page === item.id ? "active" : ""}`} onClick={() => {
            setPage(item.id);
          }}>
            <span className="nav-icon"><Icon size={18} /></span><span>{item.label}</span>
          </button>;
        })}</nav>
        <div className="sidebar-bottom">
          <div className="sidebar-status"><span className={`status-dot ${status.running && status.lastActionAt !== null ? "on" : ""}`} /><span>{status.running ? (status.paused ? t("paused") : status.lastActionAt !== null ? t("working") : localizeStatus(status.message)) : t("notRunning")}</span></div>
          <div className="version">ANTI-AFK · v1.0.6</div>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div className="crumb">Anti-AFK <span>/</span> {nav.find(n => n.id === page)?.label}</div>
          <div className="topbar-status"><span className={`status-dot ${status.running && status.lastActionAt !== null ? "on" : ""}`} />{status.running ? (status.paused ? t("paused") : status.lastActionAt !== null ? t("working") : localizeStatus(status.message)) : t("ready")}</div>
        </header>

        {showUpdateBanner && <section className={`update-banner ${decliningUpdate ? "warning" : ""}`} aria-live="polite">
          <div className="update-banner-copy">
            <strong>{decliningUpdate
              ? t("declined")
              : update.status === "available"
                ? t("updateAvailable", { version: update.version ?? "" })
                : update.status === "downloaded"
                  ? t("updateReady", { version: update.version ?? "" })
                  : t("updateDownloading", { version: update.version ?? "" })}</strong>
            <p>{decliningUpdate
              ? t("declineWarning")
              : update.status === "available"
                ? t("updateIntro")
                : update.message}</p>
            {decliningUpdate && <label className="update-warning-option">
              <input
                type="checkbox"
                checked={skipUpdateWarning}
                onChange={event => setSkipUpdateWarning(event.target.checked)}
              />
              {t("hideDeclineWarning")}
            </label>}
          </div>
          <div className="update-banner-actions">
            {decliningUpdate ? <>
              <button className="button secondary" onClick={acknowledgeDecline}>{t("acknowledge")}</button>
              <button className="button primary" onClick={downloadUpdate}><Download size={15}/>{t("install")}</button>
            </> : update.status === "available" ? <>
              <button className="button primary" onClick={downloadUpdate}><Download size={15}/>{t("install")}</button>
              <button className="button secondary" onClick={declineUpdate}>{t("cancel")}</button>
            </> : update.status === "downloaded" ? <>
              <button className="button primary" onClick={() => window.antiAfk.installUpdate()}>{t("installRestart")}</button>
              <button className="button secondary" onClick={() => setUpdatePromptDismissed(true)}>{t("later")}</button>
            </> : <button className="button secondary" disabled>{update.message}</button>}
          </div>
        </section>}

        {page === "home" && <section className="page">
          <div className="page-heading">
            <div><div className="eyebrow">{t("homeEyebrow")}</div><h1>{t("home")}</h1><p>{t("homeSubtitle")}</p></div>
          </div>

          <div className={`panel home-status ${status.running ? "is-running" : ""}`}>
            <div className="home-status-main">
              <span className="home-status-icon"><Activity size={18}/></span>
              <div>
                <div className="activity-label">{t("statusLabel")}</div>
                <strong>{localizeStatus(status.message)}</strong>
                <div className="activity-time">{status.lastActionAt
                  ? `${t("lastAction")}: ${new Date(status.lastActionAt).toLocaleTimeString()}`
                  : t("waiting")}</div>
              </div>
              <span className={`running-pill ${status.running ? "running" : ""}`}>
                <span className={`status-dot ${status.running && !status.paused ? "on" : ""}`} />
                {status.running ? (status.paused ? t("paused") : t("working")) : t("notRunning")}
              </span>
            </div>
            <div className="home-profile-controls" aria-label={t("profiles")}>
              <select aria-label={t("profiles")} value={profileStore?.activeProfileId ?? ""} onChange={event => void selectProfile(event.target.value)} disabled={!profileStore || status.running}>
                {profileStore?.profiles.map(profile => <option value={profile.id} key={profile.id}>{profile.name}</option>)}
              </select>
              <div className="profile-buttons">
                <button className="button secondary small" onClick={() => void createProfile()} disabled={!profileStore}><Plus size={14}/>{t("createProfile")}</button>
                <button className="button secondary small" onClick={() => void renameProfile()} disabled={!activeProfile}><Pencil size={14}/>{t("renameProfile")}</button>
                <button className="button secondary small" onClick={() => void copyProfile()} disabled={!activeProfile}><Copy size={14}/>{t("copyProfile")}</button>
                <button className="button danger small" onClick={() => void deleteProfile()} disabled={!activeProfile || (profileStore?.profiles.length ?? 0) <= 1}><Trash2 size={14}/>{t("deleteProfile")}</button>
              </div>
              <div className="profile-buttons">
                <button className="button secondary small" onClick={() => void importProfile()} disabled={status.running}><Upload size={14}/>{t("profileImport")}</button>
                <button className="button secondary small" onClick={() => void exportProfile()} disabled={!activeProfile || status.running}><Download size={14}/>{t("profileExport")}</button>
              </div>
            </div>
          </div>

          <div className="panel window-panel">
            <div className="panel-head"><div className="panel-title"><div className="icon-tile"><Monitor size={18}/></div><div><h2>{t("windowTitle")}</h2><p>{t("multiWindowSubtitle")}</p></div></div>
              <button className="button secondary small" onClick={scanWindows} disabled={detecting || status.running}><RefreshCw size={15} className={detecting ? "spin" : ""}/>{detecting ? t("searching") : t("refresh")}</button>
            </div>
            <div className="window-options">
              {windows.map(gameWindow => {
                const checked = selectedWindowIds.includes(gameWindow.id);
                const targetStatus = status.targetStatuses?.find(target => target.id === gameWindow.id);
                const targetLabel = !targetStatus ||
                  (!status.running && targetStatus.state !== "unavailable" && targetStatus.state !== "error")
                  ? t("windowFound")
                  : targetStatus.state === "active"
                    ? t("working")
                    : targetStatus.state === "preparing"
                      ? t("statusPreparing")
                      : targetStatus.state === "waiting"
                        ? t("statusWaiting")
                        : targetStatus.state === "unfocused"
                          ? t("statusFocusLost")
                          : targetStatus.message ?? t("statusError");
                return <label className={`window-option ${checked ? "selected" : ""}`} key={gameWindow.id}>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={status.running || (!checked && selectedWindowIds.length >= MAX_MINECRAFT_WINDOWS)}
                    onChange={() => toggleWindowSelection(gameWindow.id)}
                  />
                  <span><strong>{gameWindow.title}</strong><small>{gameWindow.processName} · PID {gameWindow.pid}</small><small>{targetLabel}</small></span>
                </label>;
              })}
              {!windows.length && <div className="window-empty">{t("noWindow")}</div>}
              {status.targetStatuses?.filter(target =>
                target.state === "unavailable" || target.state === "error"
              ).map(target => <div className="window-empty" role="status" key={`runtime-${target.id}`}>
                <strong>{target.title}</strong><span>{target.message ?? t("statusTargetLost")}</span>
              </div>)}
            </div>
            <div className="window-foot"><span className={`status-dot ${selectedWindows.length ? "on" : ""}`}/>{t("selectedWindowCount", { count: selectedWindows.length })}<span className="muted">{t("javaBedrock")}</span></div>
          </div>

          <div className="content-grid">
            <div className="panel actions-panel">
              <div className="panel-head"><div><h2>{t("actions")}</h2><p>{t("actionsSubtitle")}</p></div><span className="counter">{actions.length} / 3</span></div>
              <div className="action-list">{actionInfo.map(a => {
                const Icon = a.icon; const checked = actions.includes(a.id);
                return <button key={a.id} className={`action-row ${checked ? "checked" : ""}`} onClick={() => setActions(old => checked ? old.filter(x => x !== a.id) : [...old, a.id])}>
                  <div className="action-icon"><Icon size={18}/></div><div className="action-copy"><strong>{t(a.title)}</strong><span>{t(a.desc)}</span></div>
                  <span className={`switch ${checked ? "enabled" : ""}`}><i/></span>
                </button>;
              })}</div>
              <div className="hint"><AlertCircle size={15}/> {t("multiWindowHint")}</div>
              {status.running && <button className="button secondary small overlay-toggle" onClick={() => void window.antiAfk.showOverlay()}><Clock3 size={15}/>{t("showTimer")}</button>}
            </div>

            <div className="right-stack">
              <div className="panel interval-panel">
                <div className="panel-head"><div><h2>{t("interval")}</h2><p>{t("intervalSubtitle")}</p></div><Clock3 size={18} className="muted-icon"/></div>
                <div className="interval-controls">
                  <select value={intervalMode} onChange={event => setIntervalMode(event.target.value as "fixed" | "random")}>
                    <option value="fixed">{t("intervalFixed")}</option><option value="random">{t("intervalRandom")}</option>
                  </select>
                </div>
                {intervalMode === "fixed" ? <div className="interval-controls">
                  <input type="number" min={unit === "seconds" ? 5 : unit === "minutes" ? 0.083333 : 0.001389} step="any" value={interval} onChange={event => setIntervalValue(event.target.value)} />
                  <select value={unit} onChange={event => setUnit(event.target.value as "seconds" | "minutes" | "hours")}><option value="seconds">{t("seconds")}</option><option value="minutes">{t("minutes")}</option><option value="hours">{t("hours")}</option></select>
                </div> : <div className="interval-controls">
                  <label>{t("randomMin")}<input type="number" min={unit === "seconds" ? 5 : unit === "minutes" ? 0.083333 : 0.001389} step="any" value={randomMin} onChange={event => setRandomMin(event.target.value)} /></label>
                  <label>{t("randomMax")}<input type="number" min={unit === "seconds" ? 5 : unit === "minutes" ? 0.083333 : 0.001389} step="any" value={randomMax} onChange={event => setRandomMax(event.target.value)} /></label>
                  <select value={unit} onChange={event => setUnit(event.target.value as "seconds" | "minutes" | "hours")}><option value="seconds">{t("seconds")}</option><option value="minutes">{t("minutes")}</option><option value="hours">{t("hours")}</option></select>
                </div>}
                <div className="field-note">{t("minInterval")}</div>
                {intervalMode === "random" && <div className="field-note">{t("randomIntervalHint")}</div>}
              </div>
              <div className="panel run-panel">
                <div className="panel-head"><div><h2>{t("controls")}</h2><p>{localizeStatus(status.message)}</p></div><Activity size={18} className="muted-icon"/></div>
                <div className="run-buttons">
                  {!status.running ? <button className="button primary" onClick={start} disabled={!canStart}><Play size={16} fill="currentColor"/>{t("start")}</button> :
                    <button className="button secondary" onClick={() => window.antiAfk.pause()}><Pause size={16}/>{status.paused ? t("resume") : t("pause")}</button>}
                  <button className="button danger" onClick={() => window.antiAfk.stop()} disabled={!status.running}><Square size={15} fill="currentColor"/>{t("stop")}</button>
                </div>
                <div className="hotkey-line"><span>{t("quickControls")}</span><div><kbd>F6</kbd><kbd>F7</kbd><kbd>F8</kbd></div></div>
              </div>
            </div>
          </div>
        </section>}

        {page === "keys" && <section className="page">
          <div className="page-heading"><div><div className="eyebrow">{t("homeEyebrow")}</div><h1>{t("hotkeys")}</h1><p>{t("keysSubtitle")}</p></div></div>
          <div className="panel keys-panel">
            {([
              ["start", t("start"), hotkeys.start, t("keyStartDesc")],
              ["stop", t("stop"), hotkeys.stop, t("keyStopDesc")],
              ["pause", `${t("pause")} / ${t("resume")}`, hotkeys.pause, t("keyPauseDesc")]
            ] as [ "start" | "stop" | "pause", string, string, string][]).map(([id,name,key,desc]) =>
              <div className="key-row" key={id}>
                <div><strong>{name}</strong><span>{desc}</span></div>
                <button className={`hotkey-button ${capturingHotkey === id ? "capturing" : ""}`} onClick={() => setCapturingHotkey(id)}><kbd>{capturingHotkey === id ? "..." : key}</kbd><span>Custom</span></button>
              </div>
            )}
            <div className="hint"><Info size={15}/>{t("keysTip")}</div>
          </div>
        </section>}

        {page === "log" && <section className="page">
          <div className="page-heading"><div><div className="eyebrow">{t("diagnostics")}</div><h1>{t("log")}</h1><p>{t("logsSubtitle")}</p></div>
            <div className="profile-buttons"><span className="counter">{logs.length} · {t("entries")}</span>
              {logs.length > 0 && <button className="button danger small" onClick={() => void clearActivityLog()}><Trash2 size={14}/>{t("clearLogs")}</button>}
            </div>
          </div>
          <div className="panel log-panel">
            {logs.length ? <div className="log-list">{logs.map((entry, index) => <article className={`log-entry log-${entry.level}`} key={`${entry.timestamp}-${index}`}>
              <span className="log-level">{entry.level === "error" ? t("levelError") : entry.level === "warning" ? t("levelWarning") : t("levelInfo")}</span>
              <time dateTime={entry.timestamp}>{new Date(entry.timestamp).toLocaleString()}</time>
              <p>{entry.message}</p>
            </article>)}</div> : <div className="empty-state"><ScrollText size={28}/><strong>{t("noLogs")}</strong><span>{t("noLogsDesc")}</span></div>}
          </div>
          <p className="field-note">{t("localLogNote")}</p>
        </section>}

        {page === "stats" && <section className="page">
          <div className="page-heading"><div><div className="eyebrow">{t("diagnostics")}</div><h1>{t("statistics")}</h1><p>{t("statisticsSubtitle")}</p></div></div>
          {(sessionHistory.length > 0 || status.sessionStats) &&
            <StatisticsOverview history={sessionHistory} current={status.sessionStats} t={t}/>}
          {status.sessionStats && <SessionCard stats={status.sessionStats} t={t} current />}
          <div className="stats-list">
            {sessionHistory.map(session => <SessionCard key={session.id} stats={session} t={t} />)}
            {!sessionHistory.length && !status.sessionStats && <div className="empty-state panel"><BarChart3 size={28}/><strong>{t("noSessions")}</strong></div>}
          </div>
          <p className="field-note">{t("localStatsNote")}</p>
        </section>}

        {page === "settings" && <section className="page">
          <div className="page-heading"><div><div className="eyebrow">{t("personalization")}</div><h1>{t("settings")}</h1><p>{t("settingsSubtitle")}</p></div></div>
          <div className="panel settings-card">
            <div className="settings-section-head"><span className="settings-icon"><Sun size={18}/></span><div><h2>{t("theme")}</h2><p>{t("themeSubtitle")}</p></div></div>
            <div className="choice-grid theme-choices">
              {([
                ["dark", "dark"], ["light", "light"], ["midnight", "Midnight"], ["ocean", "Ocean"],
                ["forest", "Forest"], ["sunset", "Sunset"], ["rose", "Rose"], ["amethyst", "Amethyst"]
              ] as [ThemeId, string][]).map(([id, label]) =>
                <button key={id} className={`choice-chip ${theme === id ? "selected" : ""}`} onClick={() => applySetting(theme, id, setTheme)}>
                  {id === "light" ? <Sun size={15}/> : id === "dark" ? <Moon size={15}/> : <Palette size={15}/>}
                  {id === "dark" ? t("dark") : id === "light" ? t("light") : label}
                </button>
              )}
            </div>
          </div>
          <div className="panel settings-card">
            <div className="settings-section-head"><span className="settings-icon"><Languages size={18}/></span><div><h2>{t("language")}</h2><p>{t("languageSubtitle")}</p></div></div>
            <div className="choice-grid language-choices">
              {[
                ["ru", "🇷🇺", "languageRussian"], ["en", "🇺🇸", "languageEnglish"],
                ["es", "🇪🇸", "languageSpanish"], ["pt", "🇵🇹", "languagePortuguese"],
                ["ko", "🇰🇷", "languageKorean"], ["ja", "🇯🇵", "languageJapanese"],
                ["zh", "🇨🇳", "languageChinese"], ["pl", "🇵🇱", "languagePolish"],
                ["fr", "🇫🇷", "French"], ["de", "🇩🇪", "German"], ["tr", "🇹🇷", "Turkish"],
                ["uk", "🇺🇦", "Ukrainian"], ["it", "🇮🇹", "Italian"], ["nl", "🇳🇱", "Dutch"]
              ].map(([id, flag, label]) => <button className={`choice-chip ${language === id ? "selected" : ""}`} key={id} onClick={() => applySetting(language, id as Language, setLanguage)}><span>{flag}</span>{["French", "German", "Turkish", "Ukrainian", "Italian", "Dutch"].includes(label) ? label : t(label as LocaleKey)}</button>)}
            </div>
          </div>
          <div className="panel settings-card">
            <div className="settings-section-head"><span className="settings-icon"><Palette size={18}/></span><div><h2>{t("style")}</h2><p>{t("styleSubtitle")}</p></div></div>
            <div className="choice-grid style-choices">
              {[
                ["minecraft", "minecraftStyle", "pixelStyle"], ["oled", "oled", "pureBlack"],
                ["nether", "nether", "crimson"], ["end", "end", "endStyle"],
                ["aurora", "Aurora", "Northern lights"], ["forest", "Forest", "Natural green"],
                ["ocean", "Ocean", "Deep blue"], ["sunset", "Sunset", "Warm horizon"],
                ["graphite", "Graphite", "Modern gray"]
              ].map(([id, label, description]) => <button className={`style-chip style-${id} ${style === id ? "selected" : ""}`} key={id} onClick={() => applySetting(style, id as StyleId, setStyle)}><span className="style-swatch"/><strong>{["Aurora","Forest","Ocean","Sunset","Graphite"].includes(label) ? label : t(label as LocaleKey)}</strong><small>{["Northern lights","Natural green","Deep blue","Warm horizon","Modern gray"].includes(description) ? description : t(description as LocaleKey)}</small></button>)}
            </div>
          </div>
          <div className="panel settings-card animation-setting">
            <div className="settings-section-head"><span className="settings-icon"><Sparkles size={18}/></span><div><h2>{t("animations")}</h2><p>{t("animationsSubtitle")}</p></div></div>
            <button className="switch-row" aria-pressed={animations} onClick={() => applySetting(animations, !animations, setAnimations)}><span>{t(animations ? "animationsOn" : "animationsOff")}</span><span className={`switch ${animations ? "enabled" : ""}`}><i/></span></button>
            <label className="overlay-setting-row"><span>{t("animations")}: {animationLevel}%</span><input type="range" min="10" max="100" value={animationLevel} onChange={event => setAnimationLevel(Number(event.target.value))} disabled={!animations}/></label>
          </div>
          <div className="panel settings-card animation-setting">
            <div className="settings-section-head"><span className="settings-icon"><Monitor size={18}/></span><div><h2>{t("traySettings")}</h2><p>{t("traySettingsSubtitle")}</p></div></div>
            <button className="switch-row" aria-pressed={minimizeToTray} onClick={() => setMinimizeToTray(value => !value)}><span>{t("minimizeToTray")}</span><span className={`switch ${minimizeToTray ? "enabled" : ""}`}><i/></span></button>
            <button className="switch-row" aria-pressed={launchAtStartup} onClick={() => setLaunchAtStartup(value => !value)}><span>{t("launchAtStartup")}</span><span className={`switch ${launchAtStartup ? "enabled" : ""}`}><i/></span></button>
            <button className="switch-row" aria-pressed={lowResourceMode} onClick={() => setLowResourceMode(value => !value)}><span>Экономный режим в трей</span><span className={`switch ${lowResourceMode ? "enabled" : ""}`}><i/></span></button>
          </div>
          <div className="panel settings-card animation-setting">
            <div className="settings-section-head"><span className="settings-icon"><Puzzle size={18}/></span><div><h2>{t("addons")}</h2><p>{t("addonsSubtitle")}</p></div></div>
            <button className="switch-row" aria-pressed={showActivityLog} onClick={() => {
              const nextValue = !showActivityLog;
              setShowActivityLog(nextValue);
            }}><span>{t("showActivityLog")}</span><span className={`switch ${showActivityLog ? "enabled" : ""}`}><i/></span></button>
          </div>
          <div className="panel settings-card">
            <div className="settings-section-head"><span className="settings-icon"><Clock3 size={18}/></span><div><h2>{t("overlaySettings")}</h2><p>{t("overlaySettingsSubtitle")}</p></div></div>
            <div className="overlay-style-grid" role="group" aria-label={t("overlayStyle")}>
              {([
                ["glass", "overlayStyleGlass", "overlayStyleGlassDesc"],
                ["minimal", "overlayStyleMinimal", "overlayStyleMinimalDesc"],
                ["hud", "overlayStyleHud", "overlayStyleHudDesc"],
                ["wide", "overlayStyleWide", "overlayStyleWideDesc"]
              ] as [OverlayStyleId, LocaleKey, LocaleKey][]).map(([id, name, description]) =>
                <button key={id} type="button" className={`overlay-style-choice ${overlayStyle === id ? "selected" : ""}`}
                  aria-pressed={overlayStyle === id} onClick={() => applySetting(overlayStyle, id, setOverlayStyle)}>
                  <span className={`overlay-style-preview preview-${id}`} aria-hidden="true">
                    <i className="preview-dot"/><b>04:20</b><i className="preview-line"/>
                  </span>
                  <strong>{t(name)}</strong>
                  <small>{t(description)}</small>
                </button>
              )}
            </div>
            <label className="overlay-setting-row"><span>{t("overlayOpacity")}: {overlayOpacity}%</span><input type="range" min="35" max="100" value={overlayOpacity} onChange={event => setOverlayOpacity(Number(event.target.value))}/></label>
            <label className="overlay-setting-row"><span>{t("overlaySize")}</span><select value={overlaySize} onChange={event => setOverlaySize(event.target.value as "compact" | "normal" | "large")}>
              <option value="compact">{t("overlayCompact")}</option><option value="normal">{t("overlayNormal")}</option><option value="large">{t("overlayLarge")}</option>
            </select></label>
          </div>
          <div className="hint settings-roadmap"><Info size={15}/>{t("settingsAppliedHint")}</div>
        </section>}

        {page === "plugins" && <section className="page">
          <div className="page-heading"><div><div className="eyebrow">{t("extensions")}</div><h1>{t("plugins")}</h1><p>{t("pluginsSubtitle")}</p></div></div>
          <div className="plugin-tabs" role="tablist">
            <button role="tab" aria-selected={pluginTab === "market"} className={pluginTab === "market" ? "selected" : ""} onClick={() => setPluginTab("market")}><Store size={16}/>{t("marketTab")}<span>{pluginCatalog.length}</span></button>
            <button role="tab" aria-selected={pluginTab === "mine"} className={pluginTab === "mine" ? "selected" : ""} onClick={() => setPluginTab("mine")}><Puzzle size={16}/>{t("mineTab")}<span>{installedPlugins.length}</span></button>
          </div>
          <div className="plugin-toolbar">
            <div className="plugin-toolbar-copy">
              <strong>{t(pluginTab === "market" ? "marketInfo" : "mineInfo")}</strong>
              <span>{t("pluginSafeNote")}</span>
            </div>
            <button className="button secondary small" onClick={() => void refreshPlugins()} disabled={pluginLoading}>
              <RefreshCw size={14} className={pluginLoading ? "spin" : ""}/>{t("refresh")}
            </button>
          </div>
          {pluginWarning && <div className="plugin-warning"><Info size={15}/>{t("offlineCatalog")}</div>}
          {pluginTab === "market" && <div className="plugin-market">
            <label className="plugin-search"><Search size={16}/><input value={pluginSearch} onChange={event => setPluginSearch(event.target.value)} placeholder={t("searchPlugins")}/></label>
            {pluginLoading && <div className="empty-state"><RefreshCw className="spin" size={24}/><strong>{t("loading")}</strong></div>}
            {!pluginLoading && filteredPluginCatalog.map(plugin => {
              const isInstalled = installedPlugins.some(installed => installed.id === plugin.id);
              return <article className="panel plugin-card" key={plugin.id}>
                <div className="plugin-card-icon"><Puzzle size={20}/></div>
                <div className="plugin-card-copy">
                  <div className="plugin-card-title"><h2>{plugin.name}</h2><span className="plugin-version">v{plugin.version}</span></div>
                  <p>{plugin.description}</p>
                  <div className="plugin-meta">{t("author")}: {plugin.author}</div>
                  <div className="plugin-action-tags">{plugin.actions.map(action => <span key={action}>{t(action)}</span>)}</div>
                </div>
                <div className="plugin-card-buttons">
                  <button className="button secondary small" onClick={() => setPluginDetails(plugin)}>{t("details")}</button>
                  <button className={`button ${isInstalled ? "secondary" : "primary"} small`} disabled={isInstalled || pluginBusy === plugin.id} onClick={() => void installPlugin(plugin.id)}>
                    <Download size={14}/>{isInstalled ? t("installed") : pluginBusy === plugin.id ? t("loading") : t("installPlugin")}
                  </button>
                </div>
              </article>;
            })}
            {!pluginLoading && pluginCatalog.length === 0 && <div className="empty-state"><Store size={28}/><strong>{t("emptyMarket")}</strong></div>}
            {!pluginLoading && pluginCatalog.length > 0 && filteredPluginCatalog.length === 0 && <div className="empty-state"><Search size={28}/><strong>{t("noPluginMatches")}</strong></div>}
          </div>}
          {pluginTab === "mine" && <div className="plugin-market">
            {installedPlugins.map(plugin => <article className="panel plugin-card" key={plugin.id}>
              <div className="plugin-card-icon"><Puzzle size={20}/></div>
              <div className="plugin-card-copy">
                <div className="plugin-card-title"><h2>{plugin.name}</h2><span className="plugin-version">v{plugin.version}</span></div>
                <p>{plugin.description}</p>
                <div className="plugin-meta">{t("author")}: {plugin.author}</div>
                <div className="plugin-action-tags">{plugin.actions.map(action => <span key={action}>{t(action)}</span>)}</div>
              </div>
              <div className="plugin-card-buttons">
                <button className="button secondary small" disabled={pluginBusy === plugin.id} onClick={() => void togglePlugin(plugin)}><Power size={14}/>{plugin.enabled ? t("disable") : t("enable")}</button>
                <button className="button danger small" disabled={pluginBusy === plugin.id} onClick={() => void removePlugin(plugin.id)}><Trash2 size={14}/>{t("remove")}</button>
              </div>
            </article>)}
            {!pluginLoading && installedPlugins.length === 0 && <div className="empty-state"><Puzzle size={28}/><strong>{t("emptyMine")}</strong><button className="button primary small" onClick={() => setPluginTab("market")}>{t("marketTab")}</button></div>}
          </div>}
        </section>}

        {page === "about" && <section className="page">
          <div className="page-heading"><div><div className="eyebrow">{t("application")}</div><h1>{t("about")}</h1><p>{t("aboutSubtitle")}</p></div></div>
          <div className="panel about-hero"><img className="about-logo" src={logo} alt="Anti-AFK" /><div><h2>Anti-AFK</h2><p>{t("appSummary")}</p><span className="version-tag">v1.0.6</span></div></div>
          <div className="panel update-panel"><div className="panel-head"><div><h2>{t("updates")}</h2><p>{localizeUpdateMessage()}</p></div><Download size={19} className="muted-icon"/></div>
            {update.version && <div className="available-version">{t("availableVersion")}: <strong>{update.version}</strong></div>}
            <div className="update-actions"><button className="button secondary" onClick={() => window.antiAfk.checkUpdates()} disabled={update.status === "checking" || update.status === "downloading"}><RefreshCw size={15}/>{t("checkUpdates")}</button>
              {update.status === "available" && <button className="button primary" onClick={() => window.antiAfk.downloadUpdate()}><Download size={15}/>{t("install")}</button>}
              {update.status === "downloaded" && <button className="button primary" onClick={() => window.antiAfk.installUpdate()}>{t("installRestart")}</button>}</div>
            <div className="field-note">{t("updateSourceNote")}</div>
          </div>
          <button className="panel links-panel repository-link" onClick={() => window.antiAfk.openRepository()}><div className="link-row"><Github size={18}/><div><strong>{t("github")}</strong><span>{t("githubDescription")}</span></div><span className="muted">{t("openLink")} ↗</span></div></button>
          <button className="panel links-panel telegram-link" onClick={() => window.antiAfk.openTelegram()}><div className="telegram-mark">✈</div><div><strong>{t("telegram")}</strong><span>{t("telegramDescription")}</span></div><ExternalLink size={16}/></button>
        </section>}
      </main>
      {toast && <div className="toast"><CheckCircle2 size={16}/>{toast}</div>}
      {pendingSetting && <div className="confirm-overlay" role="presentation">
        <section className="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
          <span className="settings-icon"><SlidersHorizontal size={20}/></span>
          <h2 id="confirm-title">{t("confirmTitle")}</h2>
          <p>{t("confirmText")}</p>
          <div className="confirm-actions">
            <button className="button secondary" onClick={() => { pendingSetting.rollback(); setPendingSetting(null); notify(t("changeCancelled")); }}>{t("cancel")}</button>
            <button className="button primary" onClick={() => { setPendingSetting(null); notify(t("settingsSaved")); }}>{t("confirm")}</button>
          </div>
        </section>
      </div>}
      {pluginDetails && <div className="plugin-detail-overlay" role="presentation" onClick={() => setPluginDetails(null)}>
        <section className="plugin-detail-dialog" role="dialog" aria-modal="true" aria-labelledby="plugin-detail-title" onClick={event => event.stopPropagation()}>
          <button className="plugin-detail-close" aria-label={t("close")} onClick={() => setPluginDetails(null)}><X size={18}/></button>
          <span className="plugin-icon"><Puzzle size={24}/></span>
          <span className="plugin-version">v{pluginDetails.version}</span>
          <h2 id="plugin-detail-title">{pluginDetails.name}</h2>
          <p>{pluginDetails.description}</p>
          <div className="plugin-meta">{t("author")}: {pluginDetails.author}</div>
          <strong className="plugin-detail-subtitle">{t("pluginActions")}</strong>
          <div className="plugin-action-tags">{pluginDetails.actions.map(action => <span key={action}>{t(action)}</span>)}</div>
          <p className="plugin-safe-detail">{t("pluginSafeNote")}</p>
          {!installedPlugins.some(plugin => plugin.id === pluginDetails.id) &&
            <button className="button primary" onClick={() => void installPlugin(pluginDetails.id)}><Download size={15}/>{t("installPlugin")}</button>}
        </section>
      </div>}
    </div>
  );
}
