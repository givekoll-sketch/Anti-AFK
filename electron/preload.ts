import { contextBridge, ipcRenderer } from "electron";
import type { ActionName, AppSettings, Profile, ProfileStore, RuntimeStatus, SessionStats, StartConfig, MinecraftWindow } from "./shared";

contextBridge.exposeInMainWorld("antiAfk", {
  detectWindows: () => ipcRenderer.invoke("minecraft:detect"),
  onWindowsChanged: (callback: (windows: MinecraftWindow[]) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, windows: MinecraftWindow[]) => callback(windows);
    ipcRenderer.on("minecraft:windows-changed", listener);
    return () => ipcRenderer.removeListener("minecraft:windows-changed", listener);
  },
  start: (config: StartConfig) => ipcRenderer.invoke("afk:start", config),
  stop: () => ipcRenderer.invoke("afk:stop"),
  pause: () => ipcRenderer.invoke("afk:pause"),
  getStatus: () => ipcRenderer.invoke("afk:status"),
  saveSettings: (settings: AppSettings) => ipcRenderer.invoke("settings:save", settings),
  loadSettings: () => ipcRenderer.invoke("settings:load"),
  onSettings: (callback: (settings: AppSettings) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, settings: AppSettings) => callback(settings);
    ipcRenderer.on("settings:updated", listener);
    return () => ipcRenderer.removeListener("settings:updated", listener);
  },
  getProfiles: () => ipcRenderer.invoke("profiles:list"),
  selectProfile: (profileId: string) => ipcRenderer.invoke("profiles:select", profileId),
  saveProfile: (profile: Profile) => ipcRenderer.invoke("profiles:save", profile),
  createProfile: (name: string) => ipcRenderer.invoke("profiles:create", name),
  renameProfile: (profileId: string, name: string) => ipcRenderer.invoke("profiles:rename", profileId, name),
  copyProfile: (profileId: string) => ipcRenderer.invoke("profiles:copy", profileId),
  deleteProfile: (profileId: string) => ipcRenderer.invoke("profiles:delete", profileId),
  exportProfile: (profileId: string) => ipcRenderer.invoke("profiles:export", profileId),
  importProfile: () => ipcRenderer.invoke("profiles:import"),
  getSessions: () => ipcRenderer.invoke("stats:list"),
  checkUpdates: () => ipcRenderer.invoke("updates:check"),
  getUpdateState: () => ipcRenderer.invoke("updates:state"),
  downloadUpdate: () => ipcRenderer.invoke("updates:download"),
  installUpdate: () => ipcRenderer.invoke("updates:install"),
  openRepository: () => ipcRenderer.invoke("app:open-repository"),
  openTelegram: () => ipcRenderer.invoke("app:open-telegram"),
  getLogs: () => ipcRenderer.invoke("logs:list"),
  clearLogs: () => ipcRenderer.invoke("logs:clear"),
  getPluginCatalog: () => ipcRenderer.invoke("plugins:catalog"),
  getPlugins: () => ipcRenderer.invoke("plugins:list"),
  installPlugin: (pluginId: string) => ipcRenderer.invoke("plugins:install", pluginId),
  setPluginEnabled: (pluginId: string, enabled: boolean) => ipcRenderer.invoke("plugins:set-enabled", pluginId, enabled),
  removePlugin: (pluginId: string) => ipcRenderer.invoke("plugins:remove", pluginId),
  closeOverlay: () => ipcRenderer.invoke("overlay:close"),
  showOverlay: () => ipcRenderer.invoke("overlay:show"),
  onStatus: (callback: (status: RuntimeStatus) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, status: RuntimeStatus) => callback(status);
    ipcRenderer.on("afk:status-changed", listener);
    return () => ipcRenderer.removeListener("afk:status-changed", listener);
  },
  onUpdate: (callback: (state: UpdateState) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: UpdateState) => callback(state);
    ipcRenderer.on("updates:state", listener);
    return () => ipcRenderer.removeListener("updates:state", listener);
  },
  onLog: (callback: (entry: AppLogEntry) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, entry: AppLogEntry) => callback(entry);
    ipcRenderer.on("logs:entry", listener);
    return () => ipcRenderer.removeListener("logs:entry", listener);
  }
});

export type { ActionName, AppSettings, IntervalConfig, MinecraftWindow, Profile, ProfileStore, RuntimeStatus, SessionStats, StartConfig } from "./shared";
export type UpdateState = {
  status: "idle" | "checking" | "available" | "latest" | "downloading" | "downloaded" | "error";
  message: string;
  version?: string;
};
export type AppLogEntry = { timestamp: string; level: "info" | "warning" | "error"; message: string };
export type PluginManifest = {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  actions: ActionName[];
};
export type InstalledPlugin = PluginManifest & { enabled: boolean };
export type CatalogPlugin = PluginManifest & { downloadUrl: string };

declare global {
  interface Window {
    antiAfk: {
      detectWindows: () => Promise<MinecraftWindow[]>;
      onWindowsChanged: (callback: (windows: MinecraftWindow[]) => void) => () => void;
      start: (config: StartConfig) => Promise<{ ok: boolean; message: string }>;
      stop: () => Promise<void>;
      pause: () => Promise<void>;
      getStatus: () => Promise<RuntimeStatus>;
      saveSettings: (settings: AppSettings) => Promise<void>;
      loadSettings: () => Promise<any>;
      onSettings: (callback: (settings: AppSettings) => void) => () => void;
      getProfiles: () => Promise<ProfileStore>;
      selectProfile: (profileId: string) => Promise<ProfileStore>;
      saveProfile: (profile: Profile) => Promise<ProfileStore>;
      createProfile: (name: string) => Promise<ProfileStore>;
      renameProfile: (profileId: string, name: string) => Promise<ProfileStore>;
      copyProfile: (profileId: string) => Promise<ProfileStore>;
      deleteProfile: (profileId: string) => Promise<ProfileStore>;
      exportProfile: (profileId: string) => Promise<boolean>;
      importProfile: () => Promise<ProfileStore | null>;
      getSessions: () => Promise<SessionStats[]>;
      checkUpdates: () => Promise<void>;
      getUpdateState: () => Promise<UpdateState>;
      downloadUpdate: () => Promise<void>;
      installUpdate: () => Promise<void>;
      openRepository: () => Promise<void>;
      openTelegram: () => Promise<void>;
      getLogs: () => Promise<AppLogEntry[]>;
      clearLogs: () => Promise<void>;
      getPluginCatalog: () => Promise<{ plugins: CatalogPlugin[]; installed: InstalledPlugin[]; warning?: string }>;
      getPlugins: () => Promise<InstalledPlugin[]>;
      installPlugin: (pluginId: string) => Promise<InstalledPlugin[]>;
      setPluginEnabled: (pluginId: string, enabled: boolean) => Promise<InstalledPlugin[]>;
      removePlugin: (pluginId: string) => Promise<InstalledPlugin[]>;
      closeOverlay: () => Promise<void>;
      showOverlay: () => Promise<void>;
      onStatus: (callback: (status: RuntimeStatus) => void) => () => void;
      onUpdate: (callback: (state: UpdateState) => void) => () => void;
      onLog: (callback: (entry: AppLogEntry) => void) => () => void;
    };
  }
}
