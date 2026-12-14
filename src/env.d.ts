import type { AppSettings, MinecraftWindow, Profile, ProfileStore, RuntimeStatus, SessionStats, StartConfig } from "../electron/shared";

export {};

type ActionName = "camera" | "jump" | "walk";
type UpdateState = {
  status: "idle" | "checking" | "available" | "latest" | "downloading" | "downloaded" | "error";
  message: string;
  version?: string;
};
type AppLogEntry = { timestamp: string; level: "info" | "warning" | "error"; message: string };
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
