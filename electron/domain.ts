import type { ActionName, IntervalConfig, MinecraftWindow, Profile, SessionStats } from "./shared";

export const MIN_INTERVAL_MS = 5000;
export const MAX_INTERVAL_MS = 2147480000;
export const MAX_MINECRAFT_WINDOWS = 3;
export const PROFILE_SCHEMA_VERSION = 1;
const allowedActions = new Set<ActionName>(["camera", "jump", "walk"]);

export type ProfileExport = { schemaVersion: number; profile: Profile };

export function normalizeMinecraftTargets(value: unknown): MinecraftWindow[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_MINECRAFT_WINDOWS) {
    throw new Error(`Выберите от 1 до ${MAX_MINECRAFT_WINDOWS} окон Minecraft`);
  }
  const seenPids = new Set<number>();
  return value.map((item, index) => {
    if (!item || typeof item !== "object") {
      throw new Error(`Окно Minecraft №${index + 1} имеет неверный формат`);
    }
    const target = item as Record<string, unknown>;
    if (typeof target.pid !== "number" || !Number.isInteger(target.pid) || target.pid <= 0 ||
      typeof target.id !== "string" || target.id !== String(target.pid) ||
      typeof target.title !== "string" || !target.title ||
      typeof target.processName !== "string" || !target.processName ||
      typeof target.hwnd !== "string" || !/^[1-9]\d*$/.test(target.hwnd) ||
      seenPids.has(target.pid)) {
      throw new Error(`Окно Minecraft №${index + 1} имеет неверный формат`);
    }
    seenPids.add(target.pid);
    return {
      id: target.id,
      title: target.title,
      processName: target.processName,
      pid: target.pid,
      hwnd: target.hwnd
    };
  });
}

export function normalizeInterval(value: unknown): IntervalConfig {
  if (!value || typeof value !== "object") throw new Error("Интервал имеет неверный формат");
  const interval = value as Record<string, unknown>;
  if (interval.mode === "fixed") {
    const intervalMs = interval.intervalMs;
    if (typeof intervalMs !== "number" || !Number.isSafeInteger(intervalMs) ||
      intervalMs < MIN_INTERVAL_MS || intervalMs > MAX_INTERVAL_MS) {
      throw new Error("Фиксированный интервал должен быть от 5 секунд до допустимого максимума");
    }
    return { mode: "fixed", intervalMs };
  }
  if (interval.mode === "random") {
    const minMs = interval.minMs;
    const maxMs = interval.maxMs;
    if (typeof minMs !== "number" || typeof maxMs !== "number" ||
      !Number.isSafeInteger(minMs) || !Number.isSafeInteger(maxMs) ||
      minMs < MIN_INTERVAL_MS || maxMs > MAX_INTERVAL_MS || minMs > maxMs) {
      throw new Error("Проверьте границы случайного интервала");
    }
    return { mode: "random", minMs, maxMs };
  }
  throw new Error("Неизвестный режим интервала");
}

export function chooseIntervalMs(interval: IntervalConfig, random = Math.random): number {
  const normalized = normalizeInterval(interval);
  if (normalized.mode === "fixed") return normalized.intervalMs;
  return normalized.minMs + Math.floor(random() * (normalized.maxMs - normalized.minMs + 1));
}

export function validateProfile(value: unknown): Profile {
  if (!value || typeof value !== "object") throw new Error("Профиль имеет неверный формат");
  const profile = value as Record<string, unknown>;
  if (typeof profile.id !== "string" || !/^[a-zA-Z0-9-]{1,64}$/.test(profile.id)) {
    throw new Error("Некорректный идентификатор профиля");
  }
  if (typeof profile.name !== "string" || !profile.name.trim() || profile.name.trim().length > 40) {
    throw new Error("Имя профиля должно содержать от 1 до 40 символов");
  }
  if (!Array.isArray(profile.actions) || profile.actions.length === 0 ||
    !profile.actions.every(action => typeof action === "string" && allowedActions.has(action as ActionName))) {
    throw new Error("В профиле должно быть выбрано хотя бы одно допустимое действие");
  }
  return {
    id: profile.id,
    name: profile.name.trim(),
    actions: [...new Set(profile.actions as ActionName[])],
    interval: normalizeInterval(profile.interval)
  };
}

export function exportProfile(value: unknown): ProfileExport {
  return { schemaVersion: PROFILE_SCHEMA_VERSION, profile: validateProfile(value) };
}

export function recordSuccessfulActions(
  current: SessionStats,
  targetId: string,
  actions: ActionName[],
  timestamp = Date.now()
): SessionStats {
  const actionCounts = { ...current.actionCounts };
  for (const action of actions) actionCounts[action] += 1;
  const clientStats = (current.clientStats ?? []).map(client => {
    if (client.targetId !== targetId) return client;
    const clientActionCounts = { ...client.actionCounts };
    for (const action of actions) clientActionCounts[action] += 1;
    return { ...client, actionCounts: clientActionCounts, lastActionAt: timestamp };
  });
  return {
    ...current,
    actionCounts,
    clientStats
  };
}

export function recordCompletedCycle(current: SessionStats): SessionStats {
  return { ...current, cycles: current.cycles + 1 };
}

export function recordActionFailure(current: SessionStats, targetId?: string): SessionStats {
  return {
    ...current,
    errors: current.errors + 1,
    clientStats: (current.clientStats ?? []).map(client =>
      client.targetId === targetId ? { ...client, errors: client.errors + 1 } : client)
  };
}

export function importProfile(value: unknown): Profile {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Файл профиля имеет неверный формат");
  }
  const document = value as Record<string, unknown>;
  if (Object.keys(document).some(key => key !== "schemaVersion" && key !== "profile")) {
    throw new Error("Файл профиля содержит неизвестные поля");
  }
  if (document.schemaVersion !== PROFILE_SCHEMA_VERSION) {
    throw new Error("Версия схемы профиля не поддерживается");
  }
  if (!document.profile || typeof document.profile !== "object" || Array.isArray(document.profile)) {
    throw new Error("Файл профиля не содержит профиль");
  }
  const profile = document.profile as Record<string, unknown>;
  if (Object.keys(profile).some(key => !["id", "name", "actions", "interval"].includes(key))) {
    throw new Error("Профиль содержит неизвестные поля");
  }
  return validateProfile(profile);
}

export function migrateLegacyProfile(settings: unknown): Profile {
  const saved = settings && typeof settings === "object"
    ? settings as Record<string, unknown>
    : {};
  const actions = Array.isArray(saved.actions)
    ? saved.actions.filter((action): action is ActionName =>
      typeof action === "string" && allowedActions.has(action as ActionName))
    : [];
  const value = Number(saved.interval);
  const multiplier = saved.unit === "seconds" ? 1000 : saved.unit === "hours" ? 3600000 : 60000;
  const intervalMs = Math.min(MAX_INTERVAL_MS, Math.max(MIN_INTERVAL_MS,
    Number.isFinite(value) && value > 0 ? Math.round(value * multiplier) : 300000));
  return {
    id: "default",
    name: "По умолчанию",
    actions: actions.length ? [...new Set(actions)] : ["camera", "jump"],
    interval: { mode: "fixed", intervalMs }
  };
}
