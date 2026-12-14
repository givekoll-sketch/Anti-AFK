import { app, BrowserWindow, dialog, ipcMain, globalShortcut, shell, screen, Menu, Tray } from "electron";
import { autoUpdater } from "electron-updater";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  chooseIntervalMs,
  exportProfile,
  importProfile,
  MIN_INTERVAL_MS,
  MAX_MINECRAFT_WINDOWS,
  migrateLegacyProfile,
  normalizeInterval,
  normalizeMinecraftTargets,
  recordActionFailure,
  recordCompletedCycle,
  recordSuccessfulActions,
  validateProfile
} from "./domain";
import type { ActionName, AppSettings, IntervalConfig, MinecraftWindow, Profile, ProfileStore, RuntimeStatus, SessionStats, StartConfig, TargetRuntimeStatus } from "./shared";

const execFileAsync = promisify(execFile);
let mainWindow: BrowserWindow | null = null;
let overlayWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let timer: NodeJS.Timeout | null = null;
let windowScanTimer: NodeJS.Timeout | null = null;
let siosUpdateTimer: NodeJS.Timeout | null = null;
let runtime: RuntimeStatus = {
  running: false,
  paused: false,
  message: "Ожидание запуска",
  lastActionAt: null as number | null,
  nextActionAt: null as number | null,
  intervalMs: 300000,
  profileName: null,
  sessionStats: null
};
let activeConfig: StartConfig | null = null;
let knownMinecraftWindows: MinecraftWindow[] = [];
let activeProfileStore: ProfileStore = { profiles: [], activeProfileId: "" };
let sessionHistory: SessionStats[] = [];
let appSettings: AppSettings = {};
let settingsPath = "";
let profilesPath = "";
let sessionsPath = "";
let cycleInFlight = false;
let runtimeGeneration = 0;
let activeActionCancelPath: string | null = null;
let isQuitting = false;
type UpdateStatus = "idle" | "checking" | "available" | "latest" | "downloading" | "downloaded" | "error";
type UpdateState = { status: UpdateStatus; message: string; version?: string };
type LogLevel = "info" | "warning" | "error";
type AppLogEntry = { timestamp: string; level: LogLevel; message: string };
type PluginManifest = {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  actions: ActionName[];
};
type InstalledPlugin = PluginManifest & { enabled: boolean };
type CatalogPlugin = PluginManifest & { downloadUrl: string };
let updateState: UpdateState = { status: "idle", message: "Проверка обновлений ещё не выполнялась" };
let logPath = "";
let pluginDirectory = "";
let lastFocusWarningAt = 0;
let lastActionErrorAt = 0;
type ActionAttempt = "performed" | "unfocused" | "error" | "inactive";
const pluginCatalogUrl = "https://raw.githubusercontent.com/givekoll-sketch/Anti-AFK/main/plugins/catalog.json";
const pluginPackagePrefix = "https://raw.githubusercontent.com/givekoll-sketch/Anti-AFK/main/plugins/packages/";
const allowedActions = new Set<ActionName>(["camera", "jump", "walk"]);

function isMissingFile(error: unknown) {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === "ENOENT");
}

function readJsonFile(filePath: string): unknown {
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
}

function writeJsonAtomically(filePath: string, value: unknown) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.tmp`;
  fs.writeFileSync(temporaryPath, JSON.stringify(value, null, 2), "utf8");
  fs.renameSync(temporaryPath, filePath);
}

function validateProfileStore(value: unknown): ProfileStore {
  if (!value || typeof value !== "object") throw new Error("Хранилище профилей имеет неверный формат");
  const store = value as Record<string, unknown>;
  if (!Array.isArray(store.profiles) || store.profiles.length === 0) {
    throw new Error("Хранилище должно содержать хотя бы один профиль");
  }
  const profiles = store.profiles.map(validateProfile);
  if (new Set(profiles.map(profile => profile.id)).size !== profiles.length) {
    throw new Error("Идентификаторы профилей должны быть уникальными");
  }
  if (typeof store.activeProfileId !== "string" ||
    !profiles.some(profile => profile.id === store.activeProfileId)) {
    throw new Error("Не найден выбранный профиль");
  }
  return { profiles, activeProfileId: store.activeProfileId };
}

function validateSession(value: unknown): SessionStats {
  if (!value || typeof value !== "object") throw new Error("Запись сессии имеет неверный формат");
  const session = value as Record<string, unknown>;
  const actionCounts = validateActionCounts(session.actionCounts);
  if (session.clientStats !== undefined && !Array.isArray(session.clientStats)) {
    throw new Error("Статистика клиентов имеет неверный формат");
  }
  const clientStats = (session.clientStats ?? []).map(value => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("Статистика клиента имеет неверный формат");
    }
    const client = value as Record<string, unknown>;
    if (typeof client.targetId !== "string" || !Number.isSafeInteger(client.clientNumber) ||
      Number(client.clientNumber) < 1 ||
      !Number.isSafeInteger(client.errors) || Number(client.errors) < 0 ||
      (client.lastActionAt !== undefined &&
        (!Number.isSafeInteger(client.lastActionAt) || Number(client.lastActionAt) < 0))) {
      throw new Error("Статистика клиента не прошла проверку");
    }
    const clientStatsEntry = {
      targetId: client.targetId,
      clientNumber: Number(client.clientNumber),
      actionCounts: validateActionCounts(client.actionCounts),
      errors: Number(client.errors)
    };
    return client.lastActionAt === undefined
      ? clientStatsEntry
      : { ...clientStatsEntry, lastActionAt: Number(client.lastActionAt) };
  });
  if (typeof session.id !== "string" || typeof session.profileName !== "string" ||
    !Number.isSafeInteger(session.startedAt) ||
    (session.endedAt !== null && !Number.isSafeInteger(session.endedAt)) ||
    !Number.isSafeInteger(session.cycles) || Number(session.cycles) < 0 ||
    !Number.isSafeInteger(session.errors) || Number(session.errors) < 0) {
    throw new Error("Запись сессии не прошла проверку");
  }
  return {
    id: session.id,
    profileName: session.profileName,
    startedAt: Number(session.startedAt),
    endedAt: session.endedAt === null ? null : Number(session.endedAt),
    cycles: Number(session.cycles),
    actionCounts,
    errors: Number(session.errors),
    clientStats
  };
}

function validateActionCounts(value: unknown): SessionStats["actionCounts"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Счётчики действий имеют неверный формат");
  }
  const counts = value as Record<string, unknown>;
  if (!["camera", "jump", "walk"].every(action =>
    Number.isSafeInteger(counts[action]) && Number(counts[action]) >= 0)) {
    throw new Error("Счётчики действий не прошли проверку");
  }
  return {
    camera: Number(counts.camera),
    jump: Number(counts.jump),
    walk: Number(counts.walk)
  };
}

function persistProfiles() {
  writeJsonAtomically(profilesPath, activeProfileStore);
}

function replaceProfileStore(value: ProfileStore) {
  const nextStore = validateProfileStore(value);
  writeJsonAtomically(profilesPath, nextStore);
  activeProfileStore = nextStore;
  refreshInactiveConfig();
  return activeProfileStore;
}

function persistSessions() {
  writeJsonAtomically(sessionsPath, sessionHistory.slice(0, 100));
}

function loadSettingsFromDisk(): AppSettings {
  try {
    const saved = readJsonFile(settingsPath);
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) {
      throw new Error("Файл настроек имеет неверный формат");
    }
    return saved as AppSettings;
  } catch (error) {
    if (isMissingFile(error)) return {};
    throw error;
  }
}

function loadProfileStore() {
  try {
    activeProfileStore = validateProfileStore(readJsonFile(profilesPath));
  } catch (error) {
    if (!isMissingFile(error)) throw error;
    const profile = migrateLegacyProfile(appSettings);
    activeProfileStore = { profiles: [profile], activeProfileId: profile.id };
    persistProfiles();
    writeLog("info", "Создан профиль из текущих настроек");
  }
}

function loadSessionHistory() {
  try {
    const saved = readJsonFile(sessionsPath);
    if (!Array.isArray(saved)) throw new Error("История сессий имеет неверный формат");
    sessionHistory = saved.slice(0, 100).map(validateSession);
  } catch (error) {
    if (isMissingFile(error)) {
      sessionHistory = [];
      return;
    }
    throw error;
  }
}

function activeProfile() {
  return activeProfileStore.profiles.find(profile => profile.id === activeProfileStore.activeProfileId) ?? null;
}

function refreshInactiveConfig() {
  if (runtime.running) return;
  const profile = activeProfile();
  const selectedIds = Array.isArray(appSettings.selectedWindows) && appSettings.selectedWindows.length
    ? appSettings.selectedWindows
    : appSettings.selected ? [appSettings.selected] : [];
  const targets = selectedIds.map(id => knownMinecraftWindows.find(window => window.id === id));
  const validTargets = targets.filter((target): target is MinecraftWindow => target !== undefined);
  if (!profile || !targets.length || targets.length > MAX_MINECRAFT_WINDOWS ||
    validTargets.length !== targets.length || !profile.actions.length) {
    if (activeConfig) {
      activeConfig = null;
      updateTrayMenu();
    }
    return;
  }
  const configChanged = !activeConfig ||
    JSON.stringify(activeConfig.targets.map(target => `${target.id}:${target.hwnd}`)) !==
      JSON.stringify(validTargets.map(target => `${target.id}:${target.hwnd}`)) ||
    activeConfig.profileId !== profile.id || activeConfig.profileName !== profile.name ||
    JSON.stringify(activeConfig.actions) !== JSON.stringify(profile.actions) ||
    JSON.stringify(activeConfig.interval) !== JSON.stringify(profile.interval);
  activeConfig = {
    targets: validTargets,
    profileId: profile.id,
    profileName: profile.name,
    actions: profile.actions,
    interval: profile.interval
  };
  if (configChanged) updateTrayMenu();
}

function updateSessionStats(update: (current: SessionStats) => SessionStats) {
  if (!runtime.sessionStats) return;
  runtime.sessionStats = update(runtime.sessionStats);
}

function cancelInFlightAction() {
  if (!activeActionCancelPath) return;
  try {
    fs.writeFileSync(activeActionCancelPath, "cancel", "utf8");
  } catch (error) {
    writeLog("error", `Не удалось отменить текущее действие: ${getErrorMessage(error)}`);
  }
}

function recordSessionError(targetId?: string) {
  updateSessionStats(current => recordActionFailure(current, targetId));
}

function archiveActiveSession() {
  if (runtime.sessionStats?.endedAt === null) {
    const finished = { ...runtime.sessionStats, endedAt: Date.now() };
    sessionHistory.unshift(finished);
    sessionHistory = sessionHistory.slice(0, 100);
    try {
      persistSessions();
    } catch (error) {
      writeLog("error", `Не удалось сохранить статистику сессии: ${getErrorMessage(error)}`);
    }
  }
}

function handleTargetsUnavailable(targets: MinecraftWindow[]) {
  if (!activeConfig || !targets.length) return;
  const unavailableIds = new Set(targets.map(target => target.id));
  const remainingTargets = activeConfig.targets.filter(target => !unavailableIds.has(target.id));
  const names = targets.map(target => target.title).join(", ");
  for (const target of targets) recordSessionError(target.id);
  runtime.targetStatuses = (runtime.targetStatuses ?? []).map(status =>
    unavailableIds.has(status.id)
      ? { ...status, state: "unavailable", message: "Окно закрыто или заменено" }
      : status);
  runtimeGeneration += 1;
  if (timer) clearTimeout(timer);
  timer = null;
  if (activeActionCancelPath) cancelInFlightAction();
  if (remainingTargets.length) {
    activeConfig = { ...activeConfig, targets: remainingTargets };
    runtime.message = `Окно недоступно: ${names}. Остальные клиенты продолжают работу`;
  } else {
    activeConfig = null;
    archiveActiveSession();
    runtime = {
      ...runtime,
      running: false,
      paused: false,
      message: `Окно Minecraft недоступно: ${names}; ввод остановлен`,
      nextActionAt: null,
      sessionStats: null
    };
    closeOverlayWindow();
  }
  publishStatus();
  updateTrayMenu();
  writeLog("warning", `Недоступны окна Minecraft с PID ${targets.map(target => target.pid).join(", ")}; сессия обновлена`);
  if (remainingTargets.length && !runtime.paused && !cycleInFlight) {
    queueRuntimeCycle(0, runtimeGeneration);
  }
}

function getTrayLabels() {
  const labels: Record<string, { open: string; start: string; pause: string; resume: string; stop: string; quit: string }> = {
    ru: { open: "Открыть Anti-AFK", start: "Запустить", pause: "Пауза", resume: "Продолжить", stop: "Остановить", quit: "Выход" },
    en: { open: "Open Anti-AFK", start: "Start", pause: "Pause", resume: "Resume", stop: "Stop", quit: "Quit" },
    es: { open: "Abrir Anti-AFK", start: "Iniciar", pause: "Pausar", resume: "Continuar", stop: "Detener", quit: "Salir" },
    pt: { open: "Abrir Anti-AFK", start: "Iniciar", pause: "Pausar", resume: "Continuar", stop: "Parar", quit: "Sair" },
    ko: { open: "Anti-AFK 열기", start: "시작", pause: "일시 정지", resume: "계속", stop: "중지", quit: "종료" },
    ja: { open: "Anti-AFK を開く", start: "開始", pause: "一時停止", resume: "再開", stop: "停止", quit: "終了" },
    zh: { open: "打开 Anti-AFK", start: "启动", pause: "暂停", resume: "继续", stop: "停止", quit: "退出" },
    pl: { open: "Otwórz Anti-AFK", start: "Uruchom", pause: "Wstrzymaj", resume: "Wznów", stop: "Zatrzymaj", quit: "Zakończ" }
  };
  return labels[appSettings.language ?? "ru"] ?? labels.ru;
}

function updateTrayMenu() {
  if (!tray) return;
  const labels = getTrayLabels();
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: labels.open, click: () => showMainWindow() },
    { type: "separator" },
    { label: labels.start, enabled: !runtime.running && !cycleInFlight && activeConfig !== null && activeConfig.actions.length > 0, click: () => {
      if (activeConfig) startRuntime(activeConfig);
    } },
    { label: runtime.paused ? labels.resume : labels.pause, enabled: runtime.running, click: () => togglePause() },
    { label: labels.stop, enabled: runtime.running, click: () => stopRuntime() },
    { type: "separator" },
    { label: labels.quit, click: () => {
      isQuitting = true;
      stopRuntime();
      app.quit();
    } }
  ]));
}

function createTray() {
  if (process.platform !== "win32" || tray) return;
  tray = new Tray(path.join(__dirname, "../assets/tray.png"));
  tray.setToolTip("Anti-AFK");
  tray.on("click", () => showMainWindow());
  tray.on("double-click", () => showMainWindow());
  updateTrayMenu();
}

function showMainWindow() {
  if (!mainWindow) createWindow();
  mainWindow?.show();
  mainWindow?.focus();
}

function scheduleWindowScan() {
  if (windowScanTimer) clearInterval(windowScanTimer);
  const scanInterval = appSettings.lowResourceMode && mainWindow && !mainWindow.isVisible() ? 15000 : 5000;
  windowScanTimer = setInterval(() => {
    void detectMinecraftWindows(false).then(windows => {
      const previousWindows = knownMinecraftWindows;
      const newlyDetected = windows.filter(window =>
        !previousWindows.some(previous => previous.id === window.id && previous.hwnd === window.hwnd));
      const noLongerDetected = previousWindows.filter(previous =>
        !windows.some(window => window.id === previous.id && window.hwnd === previous.hwnd));
      knownMinecraftWindows = windows;
      for (const window of newlyDetected) {
        writeLog("info", `Обнаружено окно Minecraft (PID ${window.pid})`);
      }
      const selectedIds = new Set((activeConfig?.targets ?? []).map(target => target.id));
      mainWindow?.webContents.send("minecraft:windows-changed", windows);
      refreshInactiveConfig();
      if (runtime.running && activeConfig) {
        const unavailable = activeConfig.targets.filter(target => !windows.some(window =>
          window.pid === target.pid && window.hwnd === target.hwnd));
        if (unavailable.length) handleTargetsUnavailable(unavailable);
      }
      for (const window of noLongerDetected) {
        if (!selectedIds.has(window.id)) {
          writeLog("warning", `Окно Minecraft больше не обнаружено (PID ${window.pid})`);
        }
      }
    }).catch(error => {
      writeLog("error", `Не удалось обновить список окон Minecraft: ${getErrorMessage(error)}`);
    });
  }, scanInterval);
}

function writeLog(level: LogLevel, message: string) {
  const entry: AppLogEntry = { timestamp: new Date().toISOString(), level, message };
  if (!logPath) {
    console[level === "error" ? "error" : level === "warning" ? "warn" : "log"](message);
    return;
  }

  try {
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    if (fs.existsSync(logPath) && fs.statSync(logPath).size > 1024 * 1024) {
      const recentLines = fs.readFileSync(logPath, "utf8").trim().split(/\r?\n/).slice(-500);
      fs.writeFileSync(logPath, recentLines.length ? `${recentLines.join("\n")}\n` : "", "utf8");
    }
    fs.appendFileSync(logPath, `${JSON.stringify(entry)}\n`, "utf8");
    mainWindow?.webContents.send("logs:entry", entry);
  } catch (error) {
    console.error("Не удалось записать журнал приложения:", error);
  }
}

function readLogs(): AppLogEntry[] {
  if (!logPath || !fs.existsSync(logPath)) return [];
  return fs.readFileSync(logPath, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .slice(-500)
    .map(line => JSON.parse(line) as AppLogEntry)
    .reverse();
}

function clearLogs() {
  if (!logPath) throw new Error("Путь к журналу ещё не инициализирован");
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  fs.writeFileSync(logPath, "", "utf8");
}

function publishStatus() {
  mainWindow?.webContents.send("afk:status-changed", runtime);
  overlayWindow?.webContents.send("afk:status-changed", runtime);
}

function publishUpdate(status: UpdateStatus, message: string, version?: string) {
  updateState = { status, message, version };
  mainWindow?.webContents.send("updates:state", updateState);
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function isPluginManifest(value: unknown): value is PluginManifest {
  if (!value || typeof value !== "object") return false;
  const plugin = value as Record<string, unknown>;
  return typeof plugin.id === "string" && /^[a-z0-9][a-z0-9-]{1,39}$/.test(plugin.id) &&
    typeof plugin.name === "string" && plugin.name.length <= 60 &&
    typeof plugin.version === "string" && /^\d+\.\d+\.\d+$/.test(plugin.version) &&
    typeof plugin.author === "string" && plugin.author.length <= 60 &&
    typeof plugin.description === "string" && plugin.description.length <= 500 &&
    Array.isArray(plugin.actions) && plugin.actions.length > 0 &&
    plugin.actions.every(action => typeof action === "string" && allowedActions.has(action as ActionName));
}

function isCatalogPlugin(value: unknown): value is CatalogPlugin {
  return isPluginManifest(value) && typeof (value as CatalogPlugin).downloadUrl === "string" &&
    (value as CatalogPlugin).downloadUrl.startsWith(pluginPackagePrefix) &&
    (value as CatalogPlugin).downloadUrl.endsWith(".json");
}

async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url, { signal: AbortSignal.timeout(10000), redirect: "error" });
  if (!response.ok) throw new Error(`HTTP ${response.status} при загрузке каталога плагинов`);
  const body = await response.text();
  if (body.length > 512 * 1024) throw new Error("Ответ каталога плагинов превышает 512 КБ");
  return JSON.parse(body);
}

function listInstalledPlugins(): InstalledPlugin[] {
  fs.mkdirSync(pluginDirectory, { recursive: true });
  const plugins: InstalledPlugin[] = [];
  for (const file of fs.readdirSync(pluginDirectory)) {
    if (!/^[a-z0-9][a-z0-9-]{1,39}\.json$/.test(file)) continue;
    const filePath = path.join(pluginDirectory, file);
    try {
      const saved = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
      if (!saved || typeof saved !== "object") throw new Error("Неверный формат записи плагина");
      const entry = saved as Record<string, unknown>;
      if (!isPluginManifest(entry.manifest) || entry.manifest.id !== file.slice(0, -5) || typeof entry.enabled !== "boolean") {
        throw new Error("Манифест плагина не прошёл проверку");
      }
      plugins.push({ ...entry.manifest, enabled: entry.enabled });
    } catch (error) {
      writeLog("error", `Не удалось прочитать плагин ${file}: ${getErrorMessage(error)}`);
      throw error;
    }
  }
  return plugins.sort((a, b) => a.name.localeCompare(b.name));
}

function getEnabledPluginActions(): ActionName[] {
  return listInstalledPlugins().filter(plugin => plugin.enabled).flatMap(plugin => plugin.actions);
}

async function loadPluginCatalog(): Promise<{ plugins: CatalogPlugin[]; warning?: string }> {
  try {
    const response = await fetchJson(pluginCatalogUrl);
    if (!response || typeof response !== "object" || !Array.isArray((response as { plugins?: unknown }).plugins)) {
      throw new Error("Каталог плагинов имеет неверный формат");
    }
    const plugins = (response as { plugins: unknown[] }).plugins;
    if (!plugins.every(isCatalogPlugin)) throw new Error("Каталог содержит некорректный манифест");
    return { plugins, warning: "" };
  } catch (error) {
    writeLog("warning", `Не удалось обновить каталог плагинов: ${getErrorMessage(error)}`);
    const fallbackPath = path.join(app.getAppPath(), "plugins", "catalog.json");
    try {
      const fallback = JSON.parse(fs.readFileSync(fallbackPath, "utf8")) as { plugins?: unknown };
      if (!Array.isArray(fallback.plugins) || !fallback.plugins.every(isCatalogPlugin)) {
        throw new Error("Локальный каталог плагинов имеет неверный формат");
      }
      return {
        plugins: fallback.plugins,
        warning: "Не удалось подключиться к сети; показан встроенный каталог"
      };
    } catch (fallbackError) {
      writeLog("error", `Не удалось загрузить встроенный каталог плагинов: ${getErrorMessage(fallbackError)}`);
      throw fallbackError;
    }
  }
}

async function installPlugin(pluginId: string): Promise<InstalledPlugin[]> {
  if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(pluginId)) throw new Error("Некорректный идентификатор плагина");
  const catalog = await loadPluginCatalog();
  const entry = catalog.plugins.find(plugin => plugin.id === pluginId);
  if (!entry || entry.downloadUrl !== `${pluginPackagePrefix}${pluginId}.json`) {
    throw new Error("Плагин отсутствует в официальном каталоге");
  }
  let packageData: unknown;
  try {
    packageData = await fetchJson(entry.downloadUrl);
  } catch (error) {
    const fallbackPath = path.join(app.getAppPath(), "plugins", "packages", `${pluginId}.json`);
    try {
      packageData = JSON.parse(fs.readFileSync(fallbackPath, "utf8")) as unknown;
      writeLog("warning", `Пакет плагина ${pluginId} загружен из встроенного каталога после ошибки сети: ${getErrorMessage(error)}`);
    } catch (fallbackError) {
      writeLog("error", `Не удалось загрузить пакет плагина ${pluginId}: ${getErrorMessage(fallbackError)}`);
      throw new Error(`Не удалось загрузить пакет плагина: ${getErrorMessage(error)}; встроенный пакет: ${getErrorMessage(fallbackError)}`);
    }
  }
  if (!isPluginManifest(packageData) || packageData.id !== pluginId) {
    throw new Error("Загруженный пакет плагина не прошёл проверку");
  }
  fs.mkdirSync(pluginDirectory, { recursive: true });
  const filePath = path.join(pluginDirectory, `${pluginId}.json`);
  const currentlyInstalled = listInstalledPlugins().find(plugin => plugin.id === pluginId);
  const temporaryPath = `${filePath}.tmp`;
  fs.writeFileSync(temporaryPath, JSON.stringify({
    manifest: packageData,
    enabled: currentlyInstalled?.enabled ?? true
  }), "utf8");
  fs.renameSync(temporaryPath, filePath);
  writeLog("info", `Установлен плагин «${packageData.name}» ${packageData.version}`);
  return listInstalledPlugins();
}

function setPluginEnabled(pluginId: string, enabled: boolean): InstalledPlugin[] {
  if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(pluginId)) throw new Error("Некорректный идентификатор плагина");
  const filePath = path.join(pluginDirectory, `${pluginId}.json`);
  const saved = JSON.parse(fs.readFileSync(filePath, "utf8")) as { manifest: unknown; enabled: boolean };
  if (!isPluginManifest(saved.manifest)) throw new Error("Манифест установленного плагина не прошёл проверку");
  fs.writeFileSync(filePath, JSON.stringify({ manifest: saved.manifest, enabled }), "utf8");
  writeLog("info", `${enabled ? "Включён" : "Выключен"} плагин «${saved.manifest.name}»`);
  return listInstalledPlugins();
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1120,
    height: 760,
    minWidth: 900,
    minHeight: 640,
    title: "Anti-AFK",
    icon: path.join(__dirname, "../assets/icon.ico"),
    backgroundColor: "#111318",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  if (!app.isPackaged) {
    mainWindow.loadURL("http://127.0.0.1:5173");
  } else {
    mainWindow.loadFile(path.join(__dirname, "../dist/index.html"));
  }
  mainWindow.on("close", event => {
    if (appSettings.minimizeToTray === true && !isQuitting && tray) {
      event.preventDefault();
      mainWindow?.hide();
      if (appSettings.lowResourceMode) {
        closeOverlayWindow();
        scheduleWindowScan();
      }
    }
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
    if (isQuitting || appSettings.minimizeToTray !== true) closeOverlayWindow();
  });
}

function getOverlayDimensions() {
  const size = appSettings.overlaySize ?? "normal";
  const style = appSettings.overlayStyle ?? "glass";
  if (style === "wide") {
    if (size === "compact") return { width: 330, height: 116 };
    if (size === "large") return { width: 450, height: 138 };
    return { width: 390, height: 126 };
  }
  if (style === "hud") {
    if (size === "compact") return { width: 260, height: 136 };
    if (size === "large") return { width: 340, height: 164 };
    return { width: 300, height: 150 };
  }
  if (style === "minimal") {
    if (size === "compact") return { width: 240, height: 116 };
    if (size === "large") return { width: 320, height: 138 };
    return { width: 280, height: 126 };
  }
  if (size === "compact") return { width: 240, height: 124 };
  if (size === "large") return { width: 320, height: 140 };
  return { width: 270, height: 126 };
}

function publishOverlaySettings() {
  if (!overlayWindow) return;
  const { width, height } = getOverlayDimensions();
  const display = screen.getDisplayMatching(overlayWindow.getBounds());
  const { x: workX, y: workY, width: workWidth, height: workHeight } = display.workArea;
  const [currentX, currentY] = overlayWindow.getPosition();
  overlayWindow.setSize(width, height);
  overlayWindow.setPosition(
    Math.max(workX, Math.min(currentX, workX + workWidth - width)),
    Math.max(workY, Math.min(currentY, workY + workHeight - height))
  );
  overlayWindow.webContents.send("settings:updated", appSettings);
}

function showOverlayWindow() {
  if (overlayWindow) {
    overlayWindow.showInactive();
    publishStatus();
    return;
  }
  const { workArea } = screen.getPrimaryDisplay();
  const overlayDimensions = getOverlayDimensions();
  const overlayX = Number.isFinite(appSettings.overlayX)
    ? Math.min(workArea.x + workArea.width - overlayDimensions.width, Math.max(workArea.x, Number(appSettings.overlayX)))
    : workArea.x + workArea.width - overlayDimensions.width - 24;
  const overlayY = Number.isFinite(appSettings.overlayY)
    ? Math.min(workArea.y + workArea.height - overlayDimensions.height, Math.max(workArea.y, Number(appSettings.overlayY)))
    : workArea.y + workArea.height - overlayDimensions.height - 24;
  overlayWindow = new BrowserWindow({
    x: overlayX,
    y: overlayY,
    ...overlayDimensions,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    focusable: true,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  overlayWindow.on("move", () => {
    if (!overlayWindow) return;
    const [overlayX, overlayY] = overlayWindow.getPosition();
    appSettings = { ...appSettings, overlayX, overlayY };
    try { writeJsonAtomically(settingsPath, appSettings); }
    catch (error) { writeLog("error", `Не удалось сохранить позицию оверлея: ${getErrorMessage(error)}`); }
  });
  overlayWindow.on("closed", () => { overlayWindow = null; });
  const loadOverlay = app.isPackaged
    ? overlayWindow.loadFile(path.join(__dirname, "../dist/index.html"), { query: { overlay: "1" } })
    : overlayWindow.loadURL("http://127.0.0.1:5173/?overlay=1");
  void loadOverlay.then(() => overlayWindow?.showInactive()).catch(error => {
    writeLog("error", `Не удалось открыть таймер поверх игры: ${getErrorMessage(error)}`);
  });
  overlayWindow.setAlwaysOnTop(true);
}

function closeOverlayWindow() {
  if (!overlayWindow) return;
  const currentOverlay = overlayWindow;
  overlayWindow = null;
  currentOverlay.close();
}

async function runPowerShell(script: string): Promise<string> {
  const { stdout } = await execFileAsync("powershell.exe", [
    "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script
  ], { windowsHide: true, timeout: 8000, maxBuffer: 1024 * 1024 });
  return stdout.trim();
}

async function detectMinecraftWindows(logResult = true) {
  const script = String.raw`
    $items = Get-Process -ErrorAction SilentlyContinue |
      Where-Object {
        $_.MainWindowHandle -ne 0 -and
        $_.MainWindowTitle -and
        ($_.ProcessName -match 'java|Minecraft|WindowsStore')
      } |
      ForEach-Object {
        [PSCustomObject]@{
          id = "$($_.Id)"
          title = $_.MainWindowTitle
          processName = $_.ProcessName
          pid = $_.Id
          hwnd = "$($_.MainWindowHandle.ToInt64())"
        }
      }
    ConvertTo-Json -InputObject @($items) -Compress
  `;
  const output = await runPowerShell(script);
  if (!output) return [];
  const parsed: unknown = JSON.parse(output);
  const windows = (Array.isArray(parsed) ? parsed : [parsed]).filter((value): value is MinecraftWindow => {
    if (!value || typeof value !== "object") return false;
    const item = value as Record<string, unknown>;
    return typeof item.pid === "number" && Number.isInteger(item.pid) && item.pid > 0 &&
      item.id === String(item.pid) && typeof item.title === "string" && item.title.length > 0 &&
      typeof item.processName === "string" && typeof item.hwnd === "string" &&
      /^[1-9]\d*$/.test(item.hwnd) &&
      (/java|minecraft/i.test(item.processName) ||
        (/windowsstore/i.test(item.processName) && /minecraft/i.test(item.title)));
  });
  if (logResult) writeLog("info", `Обнаружено окон Minecraft: ${windows.length}`);
  return windows;
}

function redactWindowTitles(message: string, targets: MinecraftWindow[]) {
  return targets.reduce(
    (result, target) => result.split(target.title).join(`PID ${target.pid}`),
    message
  );
}

async function performActions(): Promise<ActionAttempt> {
  if (!activeConfig || !runtime.running || runtime.paused) return "inactive";
  const actionGeneration = runtimeGeneration;
  const targets = activeConfig.targets;
  let actions: ActionName[];
  try {
    actions = [...new Set<ActionName>([...activeConfig.actions, ...getEnabledPluginActions()])];
  } catch (error) {
    runtime.message = "Не удалось загрузить список плагинов";
    recordSessionError();
    if (Date.now() - lastActionErrorAt > 30000) {
      writeLog("error", `Не удалось получить действия плагинов: ${getErrorMessage(error)}`);
      lastActionErrorAt = Date.now();
    }
    publishStatus();
    return "error";
  }
  if (!targets.length || targets.length > MAX_MINECRAFT_WINDOWS ||
    targets.some(target => !Number.isInteger(target.pid) || target.pid <= 0) || !actions.length) {
    runtime.message = "Не удалось определить окно Minecraft";
    recordSessionError();
    writeLog("error", "Действие отменено: неверные окна Minecraft или пустой список действий");
    publishStatus();
    return "error";
  }

  const actionLines: string[] = [];
  if (actions.includes("jump")) {
    actionLines.push(`if (Test-Cancelled) { throw 'CANCELLED' }; if (![AntiAfkNative]::IsWindowForProcess($targetHwnd, [UInt32]$target.pid)) { throw 'MISSING' }; try { if (![AntiAfkNative]::SendKey($targetHwnd, [UInt32]$target.pid, [UInt16]0x20, $false)) { throw 'FOCUS' }; Start-Sleep -Milliseconds 100 } finally { [void][AntiAfkNative]::SendKey($targetHwnd, [UInt32]$target.pid, [UInt16]0x20, $true) }`);
  }
  if (actions.includes("walk")) {
    actionLines.push(`if (Test-Cancelled) { throw 'CANCELLED' }; if (![AntiAfkNative]::IsWindowForProcess($targetHwnd, [UInt32]$target.pid)) { throw 'MISSING' }; try { if (![AntiAfkNative]::SendKey($targetHwnd, [UInt32]$target.pid, [UInt16]0x57, $false)) { throw 'FOCUS' }; Start-Sleep -Milliseconds 300 } finally { [void][AntiAfkNative]::SendKey($targetHwnd, [UInt32]$target.pid, [UInt16]0x57, $true) }`);
  }
  if (actions.includes("camera")) {
    actionLines.push(`if (Test-Cancelled) { throw 'CANCELLED' }; if (![AntiAfkNative]::IsWindowForProcess($targetHwnd, [UInt32]$target.pid)) { throw 'MISSING' }; if (![AntiAfkNative]::MoveMouse($targetHwnd, [UInt32]$target.pid, 14, 0)) { throw 'FOCUS' }; Start-Sleep -Milliseconds 60; if (Test-Cancelled) { throw 'CANCELLED' }; if (![AntiAfkNative]::MoveMouse($targetHwnd, [UInt32]$target.pid, -14, 0)) { throw 'FOCUS' }`);
  }

  const actionCancelPath = path.join(app.getPath("temp"), `anti-afk-${actionGeneration}-${randomUUID()}.cancel`);
  const escapedCancelPath = actionCancelPath.replace(/'/g, "''");
  const targetEntries = targets.map(target =>
    `[PSCustomObject]@{ pid = [UInt32]${target.pid}; hwnd = [Int64]${target.hwnd} }`
  ).join(", ");
  const actionLabels: Record<ActionName, string> = {
    camera: "Поворот камеры",
    jump: "Прыжок",
    walk: "Ходьба"
  };
  runtime.message = actions.length === 1
    ? `Выполняется: ${actionLabels[actions[0]]}`
    : "Выполняются действия Minecraft";
  runtime.targetStatuses = (runtime.targetStatuses ?? []).map(status =>
    targets.some(target => target.id === status.id)
      ? { ...status, state: "preparing", message: undefined }
      : status);
  publishStatus();
  activeActionCancelPath = actionCancelPath;
  const script = `
    Add-Type -TypeDefinition @'
    using System;
    using System.ComponentModel;
    using System.Runtime.InteropServices;
    public static class AntiAfkNative {
      [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
      [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
      [DllImport("user32.dll")] private static extern bool IsWindow(IntPtr hWnd);
      [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hWnd);
      [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hWnd, int command);
      [DllImport("user32.dll", SetLastError=true)] private static extern uint SendInput(uint count, INPUT[] inputs, int size);
      [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public InputUnion data; }
      [StructLayout(LayoutKind.Explicit)] public struct InputUnion {
        [FieldOffset(0)] public KEYBDINPUT keyboard;
        [FieldOffset(0)] public MOUSEINPUT mouse;
      }
      [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT {
        public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public UIntPtr dwExtraInfo;
      }
      [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT {
        public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public UIntPtr dwExtraInfo;
      }
      public static bool IsWindowForProcess(IntPtr hWnd, uint expectedPid) {
        if (hWnd == IntPtr.Zero || !IsWindow(hWnd)) return false;
        uint windowPid;
        GetWindowThreadProcessId(hWnd, out windowPid);
        return windowPid == expectedPid;
      }
      public static bool IsForeground(IntPtr hWnd, uint expectedPid) {
        if (GetForegroundWindow() != hWnd) return false;
        uint foregroundPid;
        GetWindowThreadProcessId(hWnd, out foregroundPid);
        return foregroundPid == expectedPid;
      }
      public static bool FocusWindow(IntPtr hWnd, uint expectedPid) {
        if (!IsWindowForProcess(hWnd, expectedPid)) return false;
        if (IsForeground(hWnd, expectedPid)) return true;
        ShowWindow(hWnd, 9);
        SetForegroundWindow(hWnd);
        return IsForeground(hWnd, expectedPid);
      }
      private static void Send(INPUT input) {
        if (SendInput(1, new INPUT[] { input }, Marshal.SizeOf(typeof(INPUT))) != 1)
          throw new Win32Exception(Marshal.GetLastWin32Error());
      }
      public static bool SendKey(IntPtr hWnd, uint pid, ushort key, bool keyUp) {
        if (!keyUp && !IsForeground(hWnd, pid)) return false;
        INPUT input = new INPUT();
        input.type = 1;
        input.data.keyboard.wVk = key;
        input.data.keyboard.dwFlags = keyUp ? 2u : 0u;
        Send(input);
        return true;
      }
      public static bool MoveMouse(IntPtr hWnd, uint pid, int dx, int dy) {
        if (!IsForeground(hWnd, pid)) return false;
        INPUT input = new INPUT();
        input.type = 0;
        input.data.mouse.dx = dx;
        input.data.mouse.dy = dy;
        input.data.mouse.dwFlags = 1;
        Send(input);
        return true;
      }
    }
'@
    $cancelPath = '${escapedCancelPath}'
    function Test-Cancelled { return Test-Path -LiteralPath $cancelPath }
    $results = New-Object System.Collections.Generic.List[object]
    foreach ($target in @(${targetEntries})) {
      $targetPid = [UInt32]$target.pid
      $targetHwnd = [IntPtr][Int64]$target.hwnd
      if (Test-Cancelled) {
        $results.Add([PSCustomObject]@{ pid = $targetPid; status = 'cancelled' })
        continue
      }
      $targetProcess = Get-Process -Id $targetPid -ErrorAction SilentlyContinue
      if (!$targetProcess -or $targetProcess.ProcessName -notmatch 'java|Minecraft|WindowsStore') {
        $results.Add([PSCustomObject]@{ pid = $targetPid; status = 'missing' })
        continue
      }
      if (![AntiAfkNative]::IsWindowForProcess($targetHwnd, $targetPid)) {
        $results.Add([PSCustomObject]@{ pid = $targetPid; status = 'missing' })
        continue
      }
      if (![AntiAfkNative]::FocusWindow($targetHwnd, $targetPid)) {
        $results.Add([PSCustomObject]@{ pid = $targetPid; status = 'unfocused' })
        continue
      }
      Start-Sleep -Milliseconds 100
      if (Test-Cancelled) {
        $results.Add([PSCustomObject]@{ pid = $targetPid; status = 'cancelled' })
        continue
      }
      if (![AntiAfkNative]::IsForeground($targetHwnd, $targetPid)) {
        $results.Add([PSCustomObject]@{ pid = $targetPid; status = 'unfocused' })
        continue
      }
      try {
        ${actionLines.join("; ")}
        $results.Add([PSCustomObject]@{ pid = $targetPid; status = 'performed' })
      } catch {
        $actionMessage = $_.Exception.Message
        $actionStatus = if ($actionMessage -match 'CANCELLED') { 'cancelled' }
          elseif ($actionMessage -match 'MISSING' -or
            ![AntiAfkNative]::IsWindowForProcess($targetHwnd, $targetPid)) { 'missing' }
          elseif ($actionMessage -match 'FOCUS') { 'unfocused' }
          else { 'error' }
        $results.Add([PSCustomObject]@{ pid = $targetPid; status = $actionStatus; message = $actionMessage })
      }
    }
    ConvertTo-Json -InputObject $results.ToArray() -Compress
  `;
  let result: ActionAttempt = "performed";
  let performedTargets = 0;
  const unfocusedTargets: string[] = [];
  const unfocusedPids: number[] = [];
  try {
    const output = await runPowerShell(script);
    const parsed = JSON.parse(output);
    const outcomes = Array.isArray(parsed) ? parsed : [parsed];
    if (outcomes.length !== targets.length) {
      throw new Error("Не удалось получить результат для всех окон Minecraft");
    }
    if (actionGeneration !== runtimeGeneration || !runtime.running || runtime.paused) return "inactive";
    let targetError: Error | null = null;
    const unavailableTargets: MinecraftWindow[] = [];
    const successfulTargetIds: string[] = [];
    for (const outcome of outcomes) {
      const target = targets.find(item => item.pid === Number(outcome.pid));
      if (outcome.status === "performed") {
        performedTargets += 1;
        if (target) {
          successfulTargetIds.push(target.id);
          runtime.targetStatuses = (runtime.targetStatuses ?? []).map(status =>
            status.id === target.id ? { ...status, state: "active", message: undefined } : status);
          const completedAt = Date.now();
          updateSessionStats(current => recordSuccessfulActions(current, target.id, actions, completedAt));
          runtime.lastActionAt = completedAt;
        }
      } else if (outcome.status === "unfocused") {
        result = "unfocused";
        const targetName = target ? target.title : `PID ${String(outcome.pid)}`;
        unfocusedTargets.push(targetName);
        if (target) unfocusedPids.push(target.pid);
        if (target) recordSessionError(target.id);
        if (target) {
          runtime.targetStatuses = (runtime.targetStatuses ?? []).map(status =>
            status.id === target.id
              ? { ...status, state: "unfocused", message: "Не удалось активировать окно" }
              : status);
        }
      } else {
        const targetName = target ? `«${target.title}»` : `PID ${String(outcome.pid)}`;
        const detail = String(outcome.message ?? "неизвестная ошибка");
        const message = outcome.status === "missing"
          ? `Окно ${targetName} закрыто или заменено; отправка ввода остановлена`
          : /access is denied|доступ запрещён|отказано в доступе/i.test(detail)
            ? `Windows отклонила ввод для окна ${targetName}. Запустите Anti-AFK с теми же правами, что и Minecraft.`
            : `Не удалось отправить ввод в окно ${targetName}: ${detail}`;
        if (outcome.status === "missing" && target) unavailableTargets.push(target);
        if (outcome.status !== "missing" && target) recordSessionError(target.id);
        if (target) {
          runtime.targetStatuses = (runtime.targetStatuses ?? []).map(status =>
            status.id === target.id
              ? {
                ...status,
                state: outcome.status === "missing" ? "unavailable" : "error",
                message
              }
              : status);
        }
        targetError = Object.assign(new Error(message), {
          code: 4,
          targetLost: outcome.status === "missing",
          targetId: target?.id,
          countedError: outcome.status !== "missing"
        });
      }
    }
    if (performedTargets > 0) {
      updateSessionStats(recordCompletedCycle);
    }
    if (unavailableTargets.length) {
      handleTargetsUnavailable(unavailableTargets);
      if (targetError && !("targetLost" in targetError && targetError.targetLost)) {
        runtime.message = targetError.message;
        writeLog("error", redactWindowTitles(targetError.message, targets));
        publishStatus();
      }
      return "inactive";
    }
    if (targetError) {
      if (!performedTargets) throw targetError;
      runtime.message = targetError.message;
      if (Date.now() - lastActionErrorAt > 30000) {
        writeLog("error", redactWindowTitles(targetError.message, targets));
        lastActionErrorAt = Date.now();
      }
      result = "performed";
    }
    if (result === "unfocused") {
      const focusMessage = performedTargets
        ? `Действие выполнено в ${performedTargets} из ${targets.length} окон; окно потеряло фокус: ${unfocusedTargets.join(", ")}`
        : `Окно потеряло фокус или не удалось активировать: ${unfocusedTargets.join(", ")}`;
      runtime.message = targetError && performedTargets
        ? `${targetError.message}; ${focusMessage}`
        : focusMessage;
      if (Date.now() - lastFocusWarningAt > 30000) {
        writeLog("warning", `Не удалось активировать окна Minecraft с PID ${unfocusedPids.join(", ")}`);
        lastFocusWarningAt = Date.now();
      }
      if (performedTargets) result = "performed";
    } else if (targetError) {
      runtime.message = `${targetError.message}; действие выполнено в ${performedTargets} из ${targets.length} окон`;
    } else {
      runtime.message = "Действие выполнено";
      lastFocusWarningAt = 0;
      lastActionErrorAt = 0;
    }
    if (successfulTargetIds.length) {
      const clientNumbers = (runtime.sessionStats?.clientStats ?? [])
        .filter(client => successfulTargetIds.includes(client.targetId))
        .map(client => client.clientNumber);
      writeLog(
        "info",
        `Ввод отправлен для клиентов ${clientNumbers.join(", ")}: ${actions.join(", ")} (${successfulTargetIds.length}/${targets.length})`
      );
    }
  } catch (error) {
    if (actionGeneration !== runtimeGeneration || !runtime.running || runtime.paused) return "inactive";
    const errorCode = error && typeof error === "object" && "code" in error ? error.code : undefined;
    const errorTargetId = error && typeof error === "object" && "targetId" in error &&
      typeof error.targetId === "string" ? error.targetId : undefined;
    const alreadyCounted = error && typeof error === "object" && "countedError" in error &&
      error.countedError === true;
    if (errorCode === 3) {
      runtime.message = "Ожидаем доступ к выбранным окнам Minecraft";
      result = "unfocused";
    } else {
      runtime.message = errorCode === 4 && error instanceof Error
        ? error.message
        : `Не удалось отправить ввод: ${getErrorMessage(error)}`;
      if (!alreadyCounted) recordSessionError(errorTargetId);
      if (Date.now() - lastActionErrorAt > 30000) {
        const safeMessage = redactWindowTitles(getErrorMessage(error), targets);
        writeLog("error", `Не удалось отправить ввод: ${safeMessage}`);
        lastActionErrorAt = Date.now();
      }
      result = "error";
    }
  } finally {
    if (activeActionCancelPath === actionCancelPath) activeActionCancelPath = null;
    try {
      fs.rmSync(actionCancelPath, { force: true });
    } catch (error) {
      writeLog("warning", `Не удалось удалить временный маркер отмены действия: ${getErrorMessage(error)}`);
    }
  }
  publishStatus();
  return result;
}

function stopRuntime() {
  cancelInFlightAction();
  if (timer) clearTimeout(timer);
  timer = null;
  runtimeGeneration += 1;
  if (runtime.running) writeLog("info", "Автоматические действия остановлены");
  archiveActiveSession();
  runtime = {
    ...runtime,
    running: false,
    paused: false,
    message: "Сессия остановлена",
    nextActionAt: null,
    sessionStats: null
  };
  closeOverlayWindow();
  publishStatus();
  updateTrayMenu();
}

function queueRuntimeCycle(delayMs: number, generation: number) {
  if (timer) clearTimeout(timer);
  if (!runtime.running || runtime.paused || cycleInFlight || generation !== runtimeGeneration) return;
  runtime.nextActionAt = Date.now() + delayMs;
  runtime.intervalMs = delayMs;
  runtime.message = "Ожидание выполнения";
  runtime.targetStatuses = (runtime.targetStatuses ?? []).map(status =>
    status.state === "active" ? { ...status, state: "waiting" } : status);
  timer = setTimeout(() => {
    timer = null;
    void runRuntimeCycle(generation);
  }, delayMs);
  publishStatus();
}

async function runRuntimeCycle(generation: number) {
  if (!activeConfig || !runtime.running || runtime.paused || cycleInFlight ||
    generation !== runtimeGeneration) return;
  cycleInFlight = true;
  let attempt: ActionAttempt = "error";
  try {
    attempt = await performActions();
  } catch (error) {
    if (generation !== runtimeGeneration || !runtime.running || runtime.paused) return;
    runtime.message = `Не удалось выполнить цикл: ${getErrorMessage(error)}`;
    recordSessionError();
    if (Date.now() - lastActionErrorAt > 30000) {
      writeLog("error", `Ошибка цикла действий: ${getErrorMessage(error)}`);
      lastActionErrorAt = Date.now();
    }
    publishStatus();
  } finally {
    cycleInFlight = false;
  }
  if (!runtime.running || runtime.paused || !activeConfig) return;
  if (generation !== runtimeGeneration) {
    queueRuntimeCycle(0, runtimeGeneration);
    return;
  }
  const delay = attempt === "performed"
    ? chooseIntervalMs(activeConfig.interval)
    : MIN_INTERVAL_MS;
  queueRuntimeCycle(delay, generation);
}

function startRuntime(config: StartConfig): { ok: boolean; message: string } {
  if (runtime.running) return { ok: false, message: "Anti-AFK уже запущен" };
  if (cycleInFlight) return { ok: false, message: "Дождитесь завершения текущего действия" };
  if (!config.targets.length || config.targets.length > MAX_MINECRAFT_WINDOWS ||
    config.targets.some(target => !Number.isInteger(target.pid) || target.pid <= 0 ||
      typeof target.hwnd !== "string" || !/^[1-9]\d*$/.test(target.hwnd)) ||
    !config.actions.length || !config.actions.every(action => allowedActions.has(action))) {
    return { ok: false, message: "Обновите список окон Minecraft и выберите от одного до трёх окон и действие" };
  }
  try {
    config = { ...config, interval: normalizeInterval(config.interval) };
  } catch (error) {
    return { ok: false, message: getErrorMessage(error) };
  }
  activeConfig = config;
  runtimeGeneration += 1;
  const sessionStats: SessionStats = {
    id: randomUUID(),
    profileName: config.profileName,
    startedAt: Date.now(),
    endedAt: null,
    cycles: 0,
    actionCounts: { camera: 0, jump: 0, walk: 0 },
    errors: 0,
    clientStats: config.targets.map((target, index) => ({
      targetId: target.id,
      clientNumber: index + 1,
      actionCounts: { camera: 0, jump: 0, walk: 0 },
      errors: 0
    }))
  };
  runtime = {
    running: true,
    paused: false,
    message: "Подготовка управления",
    lastActionAt: null,
    nextActionAt: Date.now(),
    intervalMs: config.interval.mode === "fixed" ? config.interval.intervalMs : config.interval.minMs,
    profileName: config.profileName,
    sessionStats,
    targetStatuses: config.targets.map(target => ({
      id: target.id,
      title: target.title,
      state: "waiting"
    }))
  };
  writeLog("info", `Автоматические действия запущены для ${config.targets.length} окон Minecraft`);
  showOverlayWindow();
  scheduleWindowScan();
  queueRuntimeCycle(0, runtimeGeneration);
  publishStatus();
  updateTrayMenu();
  return { ok: true, message: "Anti-AFK запущен" };
}

function togglePause() {
  if (!runtime.running) return runtime;
  runtime.paused = !runtime.paused;
  runtimeGeneration += 1;
  if (runtime.paused) cancelInFlightAction();
  runtime.message = runtime.paused ? "Сессия приостановлена" : "Подготовка управления";
  runtime.nextActionAt = null;
  writeLog("info", runtime.paused ? "Автоматические действия приостановлены" : "Автоматические действия продолжены");
  if (runtime.paused) {
    if (timer) clearTimeout(timer);
    timer = null;
  } else {
    queueRuntimeCycle(0, runtimeGeneration);
  }
  publishStatus();
  updateTrayMenu();
  return runtime;
}

function registerHotkeys() {
  globalShortcut.unregisterAll();
  const hotkeys = appSettings.hotkeys ?? { start: "F6", stop: "F7", pause: "F8" };
  const normalizeHotkey = (value: unknown, fallback: string) =>
    typeof value === "string" && /^[A-Za-z0-9+]+(?:[A-Za-z0-9])?$/.test(value.trim()) && value.trim().length <= 40
      ? value.trim()
      : fallback;
  const startKey = normalizeHotkey(hotkeys.start, "F6");
  const stopKey = normalizeHotkey(hotkeys.stop, "F7");
  const pauseKey = normalizeHotkey(hotkeys.pause, "F8");
  const startRegistered = globalShortcut.register(startKey, () => {
    if (activeConfig && !runtime.running) {
      writeLog("info", `Запуск по горячей клавише ${startKey}`);
      startRuntime(activeConfig);
    }
  });
  const stopRegistered = globalShortcut.register(stopKey, stopRuntime);
  const pauseRegistered = globalShortcut.register(pauseKey, () => {
    togglePause();
  });
  if (!startRegistered) writeLog("warning", `Не удалось зарегистрировать горячую клавишу ${startKey}`);
  if (!stopRegistered) writeLog("warning", `Не удалось зарегистрировать горячую клавишу ${stopKey}`);
  if (!pauseRegistered) writeLog("warning", `Не удалось зарегистрировать горячую клавишу ${pauseKey}`);
}

app.whenReady().then(async () => {
  settingsPath = path.join(app.getPath("userData"), "settings.json");
  profilesPath = path.join(app.getPath("userData"), "profiles.json");
  sessionsPath = path.join(app.getPath("userData"), "sessions.json");
  logPath = path.join(app.getPath("userData"), "logs", "app.log");
  pluginDirectory = path.join(app.getPath("userData"), "plugins");
  appSettings = loadSettingsFromDisk();
  loadProfileStore();
  loadSessionHistory();
  if (process.platform === "win32") {
    app.setLoginItemSettings({ openAtLogin: appSettings.launchAtStartup === true });
  }
  writeLog("info", `Anti-AFK ${app.getVersion()} запущен`);

  autoUpdater.autoDownload = false;
  autoUpdater.disableDifferentialDownload = true;
  autoUpdater.on("checking-for-update", () => {
    writeLog("info", "Проверка обновлений");
    publishUpdate("checking", "Проверяем обновления…");
  });
  autoUpdater.on("update-available", info => {
    writeLog("info", `Найдено обновление ${info.version}`);
    publishUpdate("available", "Доступна новая версия", info.version);
  });
  autoUpdater.on("update-not-available", () => {
    writeLog("info", "Установлена последняя версия");
    publishUpdate("latest", "У вас установлена последняя версия");
  });
  autoUpdater.on("error", err => {
    writeLog("error", `Ошибка обновления: ${err.message}`);
    publishUpdate("error", `Ошибка обновления: ${err.message}`, updateState.version);
  });
  autoUpdater.on("download-progress", p =>
    publishUpdate("downloading", `Загрузка обновления: ${Math.round(p.percent)}%`, updateState.version)
  );
  autoUpdater.on("update-downloaded", info => {
    writeLog("info", `Обновление ${info.version} загружено и готово к установке`);
    publishUpdate("downloaded", "Обновление готово к установке", info.version);
  });

  ipcMain.handle("updates:state", () => updateState);
  ipcMain.handle("logs:list", () => {
    try {
      return readLogs();
    } catch (error) {
      writeLog("error", `Не удалось прочитать журнал: ${getErrorMessage(error)}`);
      throw error;
    }
  });
  ipcMain.handle("logs:clear", () => {
    try {
      clearLogs();
    } catch (error) {
      writeLog("error", `Не удалось очистить журнал: ${getErrorMessage(error)}`);
      throw error;
    }
  });
  ipcMain.handle("plugins:catalog", async () => {
    try {
      const catalog = await loadPluginCatalog();
      return { ...catalog, installed: listInstalledPlugins() };
    } catch (error) {
      writeLog("error", `Не удалось открыть каталог плагинов: ${getErrorMessage(error)}`);
      throw error;
    }
  });
  ipcMain.handle("plugins:list", () => listInstalledPlugins());
  ipcMain.handle("plugins:install", async (_event, pluginId: string) => {
    try {
      return await installPlugin(pluginId);
    } catch (error) {
      writeLog("error", `Не удалось установить плагин: ${getErrorMessage(error)}`);
      throw error;
    }
  });
  ipcMain.handle("plugins:set-enabled", (_event, pluginId: string, enabled: boolean) => {
    try {
      if (typeof enabled !== "boolean") throw new Error("Некорректное состояние плагина");
      return setPluginEnabled(pluginId, enabled);
    } catch (error) {
      writeLog("error", `Не удалось изменить состояние плагина: ${getErrorMessage(error)}`);
      throw error;
    }
  });
  ipcMain.handle("plugins:remove", (_event, pluginId: string) => {
    try {
      if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(pluginId)) throw new Error("Некорректный идентификатор плагина");
      const filePath = path.join(pluginDirectory, `${pluginId}.json`);
      fs.unlinkSync(filePath);
      writeLog("info", `Удалён плагин ${pluginId}`);
      return listInstalledPlugins();
    } catch (error) {
      writeLog("error", `Не удалось удалить плагин: ${getErrorMessage(error)}`);
      throw error;
    }
  });
  ipcMain.handle("updates:check", async () => {
    try { await autoUpdater.checkForUpdates(); }
    catch (error) { publishUpdate("error", `Не удалось проверить обновления: ${getErrorMessage(error)}`); }
  });
  ipcMain.handle("updates:download", async () => {
    try {
      publishUpdate("downloading", "Подготавливаем загрузку обновления…", updateState.version);
      await autoUpdater.downloadUpdate();
    } catch (error) {
      publishUpdate("error", `Не удалось загрузить обновление: ${getErrorMessage(error)}`, updateState.version);
    }
  });
  ipcMain.handle("updates:install", () => autoUpdater.quitAndInstall());

  ipcMain.handle("profiles:list", () => activeProfileStore);
  ipcMain.handle("profiles:select", (_event, profileId: string) => {
    if (!activeProfileStore.profiles.some(profile => profile.id === profileId)) {
      throw new Error("Профиль не найден");
    }
    const previousProfile = activeProfile();
    const nextProfile = activeProfileStore.profiles.find(profile => profile.id === profileId);
    if (previousProfile?.id !== profileId && nextProfile) {
      writeLog("info", `Выбран профиль «${nextProfile.name}»`);
    }
    return replaceProfileStore({ ...activeProfileStore, activeProfileId: profileId });
  });
  ipcMain.handle("profiles:save", (_event, value: unknown) => {
    const profile = validateProfile(value);
    if (!activeProfileStore.profiles.some(item => item.id === profile.id)) {
      throw new Error("Профиль не найден");
    }
    if (activeProfileStore.profiles.some(item =>
      item.id !== profile.id && item.name.toLocaleLowerCase() === profile.name.toLocaleLowerCase())) {
      throw new Error("Профиль с таким именем уже существует");
    }
    return replaceProfileStore({
      ...activeProfileStore,
      profiles: activeProfileStore.profiles.map(item => item.id === profile.id ? profile : item)
    });
  });
  ipcMain.handle("profiles:rename", (_event, profileId: string, name: string) => {
    const trimmedName = typeof name === "string" ? name.trim() : "";
    if (!trimmedName || trimmedName.length > 40 ||
      activeProfileStore.profiles.some(profile =>
        profile.id !== profileId && profile.name.toLocaleLowerCase() === trimmedName.toLocaleLowerCase())) {
      throw new Error("Введите уникальное имя профиля длиной до 40 символов");
    }
    const profile = activeProfileStore.profiles.find(item => item.id === profileId);
    if (!profile) throw new Error("Профиль не найден");
    return replaceProfileStore({
      ...activeProfileStore,
      profiles: activeProfileStore.profiles.map(item =>
        item.id === profileId ? { ...item, name: trimmedName } : item)
    });
  });
  ipcMain.handle("profiles:create", (_event, name: string) => {
    const trimmedName = typeof name === "string" ? name.trim() : "";
    if (!trimmedName || trimmedName.length > 40 ||
      activeProfileStore.profiles.some(profile => profile.name.toLocaleLowerCase() === trimmedName.toLocaleLowerCase())) {
      throw new Error("Введите уникальное имя профиля длиной до 40 символов");
    }
    const source = activeProfile() ?? migrateLegacyProfile(null);
    const profile = validateProfile({ ...source, id: randomUUID(), name: trimmedName });
    return replaceProfileStore({
      profiles: [...activeProfileStore.profiles, profile],
      activeProfileId: profile.id
    });
  });
  ipcMain.handle("profiles:copy", (_event, profileId: string) => {
    const source = activeProfileStore.profiles.find(profile => profile.id === profileId);
    if (!source) throw new Error("Профиль не найден");
    const suffixes: Record<string, string> = {
      ru: "(копия)", en: "(copy)", es: "(copia)", pt: "(cópia)",
      ko: "(복사)", ja: "(コピー)", zh: "(副本)", pl: "(kopia)"
    };
    const copySuffix = ` ${suffixes[appSettings.language ?? "ru"] ?? suffixes.ru}`;
    const baseName = `${source.name.slice(0, 40 - copySuffix.length)}${copySuffix}`;
    let name = baseName;
    let numberSuffix = 2;
    while (activeProfileStore.profiles.some(profile => profile.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      name = `${source.name.slice(0, 30)} (${numberSuffix})`;
      numberSuffix += 1;
    }
    const profile = validateProfile({ ...source, id: randomUUID(), name });
    return replaceProfileStore({
      profiles: [...activeProfileStore.profiles, profile],
      activeProfileId: profile.id
    });
  });
  ipcMain.handle("profiles:delete", (_event, profileId: string) => {
    if (activeProfileStore.profiles.length <= 1) throw new Error("Нельзя удалить последний профиль");
    if (!activeProfileStore.profiles.some(profile => profile.id === profileId)) {
      throw new Error("Профиль не найден");
    }
    const profiles = activeProfileStore.profiles.filter(profile => profile.id !== profileId);
    return replaceProfileStore({
      profiles,
      activeProfileId: activeProfileStore.activeProfileId === profileId
        ? profiles[0].id
        : activeProfileStore.activeProfileId
    });
  });
  ipcMain.handle("profiles:export", async (_event, profileId: string) => {
    const profile = activeProfileStore.profiles.find(item => item.id === profileId);
    if (!profile) throw new Error("Профиль не найден");
    const saveDialogOptions = {
      title: "Экспорт профиля Anti-AFK",
      defaultPath: `${profile.name.replace(/[<>:"/\\|?*]/g, "_")}.json`,
      filters: [{ name: "Профиль Anti-AFK (JSON)", extensions: ["json"] }]
    };
    const { canceled, filePath } = mainWindow
      ? await dialog.showSaveDialog(mainWindow, saveDialogOptions)
      : await dialog.showSaveDialog(saveDialogOptions);
    if (canceled || !filePath) return false;
    try {
      fs.writeFileSync(filePath, JSON.stringify(exportProfile(profile), null, 2), "utf8");
      writeLog("info", `Экспортирован профиль «${profile.name}»`);
      return true;
    } catch (error) {
      writeLog("error", `Не удалось экспортировать профиль: ${getErrorMessage(error)}`);
      throw error;
    }
  });
  ipcMain.handle("profiles:import", async () => {
    const openDialogOptions = {
      title: "Импорт профиля Anti-AFK",
      properties: ["openFile"] as Array<"openFile">,
      filters: [{ name: "Профиль Anti-AFK (JSON)", extensions: ["json"] }]
    };
    const { canceled, filePaths } = mainWindow
      ? await dialog.showOpenDialog(mainWindow, openDialogOptions)
      : await dialog.showOpenDialog(openDialogOptions);
    if (canceled || !filePaths[0]) return null;
    try {
      const filePath = filePaths[0];
      if (fs.statSync(filePath).size > 64 * 1024) throw new Error("Файл профиля превышает 64 КБ");
      const profile = importProfile(readJsonFile(filePath));
      const confirmationOptions = {
        type: "question" as const,
        title: "Подтвердите импорт профиля",
        message: `Добавить профиль «${profile.name}»?`,
        detail: "Существующие профили не будут перезаписаны.",
        buttons: ["Импортировать", "Отмена"],
        defaultId: 0,
        cancelId: 1,
        noLink: true
      };
      const { response } = mainWindow
        ? await dialog.showMessageBox(mainWindow, confirmationOptions)
        : await dialog.showMessageBox(confirmationOptions);
      if (response !== 0) return null;
      const suffix = " (импорт)";
      let name = profile.name;
      let number = 2;
      while (activeProfileStore.profiles.some(item =>
        item.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
        const numberedSuffix = number === 2 ? suffix : ` (${number})`;
        name = `${profile.name.slice(0, 40 - numberedSuffix.length)}${numberedSuffix}`;
        number += 1;
      }
      const importedProfile = validateProfile({ ...profile, id: randomUUID(), name });
      const nextStore = replaceProfileStore({
        profiles: [...activeProfileStore.profiles, importedProfile],
        activeProfileId: importedProfile.id
      });
      writeLog("info", `Импортирован профиль «${importedProfile.name}»`);
      return nextStore;
    } catch (error) {
      writeLog("error", `Не удалось импортировать профиль: ${getErrorMessage(error)}`);
      throw error;
    }
  });
  ipcMain.handle("stats:list", () => sessionHistory);

  ipcMain.handle("minecraft:detect", async () => {
    try {
      knownMinecraftWindows = await detectMinecraftWindows();
      refreshInactiveConfig();
      return knownMinecraftWindows;
    } catch (error) {
      writeLog("error", `Не удалось найти окна Minecraft: ${getErrorMessage(error)}`);
      throw error;
    }
  });
  ipcMain.handle("afk:start", async (_event, config) => {
    let targets: MinecraftWindow[];
    try {
      targets = normalizeMinecraftTargets(config?.targets);
    } catch (error) {
      writeLog("warning", `Запуск отменён: ${getErrorMessage(error)}`);
      return { ok: false, message: getErrorMessage(error) };
    }
    const profile = activeProfileStore.profiles.find(item => item.id === config?.profileId);
    let interval: IntervalConfig;
    try {
      interval = normalizeInterval(config?.interval);
    } catch (error) {
      writeLog("warning", `Запуск отменён: ${getErrorMessage(error)}`);
      return { ok: false, message: getErrorMessage(error) };
    }
    if (targets.some(target => !knownMinecraftWindows.some(known =>
      known.id === target.id && known.pid === target.pid && known.hwnd === target.hwnd)) ||
      !profile || typeof config.profileName !== "string" ||
      !Array.isArray(config.actions) || !config.actions.length ||
      !config.actions.every((action: unknown) =>
        typeof action === "string" && allowedActions.has(action as ActionName))) {
      writeLog("warning", "Запуск отменён: не выбраны доступные окна Minecraft или действие");
      return { ok: false, message: "Обновите список окон Minecraft и выберите от одного до трёх окон и действие" };
    }
    if (runtime.running) return { ok: false, message: "Anti-AFK уже запущен" };
    return startRuntime({
      targets,
      profileId: profile.id,
      profileName: profile.name,
      actions: [...new Set(config.actions as ActionName[])],
      interval
    });
  });
  ipcMain.handle("afk:stop", stopRuntime);
  ipcMain.handle("afk:pause", togglePause);
  ipcMain.handle("overlay:close", closeOverlayWindow);
  ipcMain.handle("overlay:show", () => {
    if (runtime.running) showOverlayWindow();
  });
  ipcMain.handle("afk:status", () => runtime);
  ipcMain.handle("settings:save", (_event, value) => {
    try {
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new Error("Настройки имеют неверный формат");
      }
      const nextSettings = value as AppSettings;
      writeJsonAtomically(settingsPath, nextSettings);
      appSettings = nextSettings;
      refreshInactiveConfig();
      if (process.platform === "win32") {
        app.setLoginItemSettings({ openAtLogin: appSettings.launchAtStartup === true });
      }
      registerHotkeys();
      scheduleWindowScan();
      updateTrayMenu();
      publishOverlaySettings();
      writeLog("info", "Настройки сохранены");
    } catch (error) {
      writeLog("error", `Не удалось сохранить настройки: ${getErrorMessage(error)}`);
      throw error;
    }
  });
  ipcMain.handle("settings:load", () => {
    return appSettings;
  });
  ipcMain.handle("app:open-repository", async () => {
    try {
      await shell.openExternal("https://github.com/givekoll-sketch/Anti-AFK");
    } catch (error) {
      writeLog("error", `Не удалось открыть GitHub: ${getErrorMessage(error)}`);
      throw error;
    }
  });
  ipcMain.handle("app:open-telegram", async () => {
    try {
      await shell.openExternal("https://t.me/+bhbJN3fL9NQxZGIy");
      writeLog("info", "Открыта ссылка на новостной Telegram-канал");
    } catch (error) {
      writeLog("error", `Не удалось открыть Telegram: ${getErrorMessage(error)}`);
      throw error;
    }
  });

  if (app.isPackaged) {
    publishUpdate("checking", "Проверяем наличие обновлений…");
    const startupCheck = autoUpdater.checkForUpdates().catch(error => {
      publishUpdate("error", `Не удалось проверить обновления: ${getErrorMessage(error)}`);
    });
    let timeout: NodeJS.Timeout | undefined;
    await Promise.race([
      startupCheck,
      new Promise<void>(resolve => { timeout = setTimeout(resolve, 5000); })
    ]);
    if (timeout) clearTimeout(timeout);
  }

  if (app.isPackaged) {
    siosUpdateTimer = setInterval(() => {
      void autoUpdater.checkForUpdates().catch(error => {
        publishUpdate("error", `Sios не смог проверить обновления: ${getErrorMessage(error)}`);
      });
    }, 30 * 60 * 1000);
  }

  createWindow();
  createTray();
  scheduleWindowScan();
  registerHotkeys();
});

app.on("will-quit", () => {
  isQuitting = true;
  stopRuntime();
  if (timer) clearTimeout(timer);
  if (siosUpdateTimer) clearInterval(siosUpdateTimer);
  if (windowScanTimer) clearInterval(windowScanTimer);
  globalShortcut.unregisterAll();
  tray?.destroy();
  tray = null;
});
app.on("window-all-closed", () => {
  if (process.platform !== "darwin" && (appSettings.minimizeToTray !== true || isQuitting)) app.quit();
});
