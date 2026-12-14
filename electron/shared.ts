export type ActionName = "camera" | "jump" | "walk";

export type IntervalConfig =
  | { mode: "fixed"; intervalMs: number }
  | { mode: "random"; minMs: number; maxMs: number };

export type Profile = {
  id: string;
  name: string;
  actions: ActionName[];
  interval: IntervalConfig;
};

export type ProfileStore = {
  profiles: Profile[];
  activeProfileId: string;
};

export type SessionStats = {
  id: string;
  profileName: string;
  startedAt: number;
  endedAt: number | null;
  cycles: number;
  actionCounts: Record<ActionName, number>;
  errors: number;
  clientStats?: ClientSessionStats[];
};

export type ClientSessionStats = {
  targetId: string;
  clientNumber: number;
  actionCounts: Record<ActionName, number>;
  errors: number;
  lastActionAt?: number;
};

export type RuntimeStatus = {
  running: boolean;
  paused: boolean;
  message: string;
  lastActionAt: number | null;
  nextActionAt: number | null;
  intervalMs: number;
  profileName: string | null;
  sessionStats: SessionStats | null;
  targetStatuses?: TargetRuntimeStatus[];
};

export type TargetRuntimeStatus = {
  id: string;
  title: string;
  state: "waiting" | "preparing" | "active" | "unfocused" | "unavailable" | "error";
  message?: string;
};

export type StartConfig = {
  targets: MinecraftWindow[];
  profileId: string;
  profileName: string;
  actions: ActionName[];
  interval: IntervalConfig;
};

export type MinecraftWindow = { id: string; title: string; processName: string; pid: number; hwnd: string };

export type AppSettings = {
  theme?: "dark" | "light" | "midnight" | "ocean" | "forest" | "sunset" | "rose" | "amethyst";
  language?: "ru" | "en" | "es" | "pt" | "ko" | "ja" | "zh" | "pl" | "fr" | "de" | "tr" | "uk" | "it" | "nl";
  style?: "default" | "minecraft" | "oled" | "nether" | "end" | "aurora" | "forest" | "ocean" | "sunset" | "graphite";
  animations?: boolean;
  animationLevel?: number;
  hotkeys?: { start: string; stop: string; pause: string };
  lowResourceMode?: boolean;
  showActivityLog?: boolean;
  overlayX?: number;
  overlayY?: number;
  selected?: string;
  selectedWindows?: string[];
  skipUpdateWarning?: boolean;
  minimizeToTray?: boolean;
  launchAtStartup?: boolean;
  overlayOpacity?: number;
  overlaySize?: "compact" | "normal" | "large";
  overlayStyle?: "glass" | "minimal" | "hud" | "wide";
  [key: string]: unknown;
};
