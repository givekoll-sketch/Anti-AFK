import { useEffect, useState } from "react";
import { Clock3, Pause, Square, X } from "lucide-react";
import { translate, type Language, type LocaleKey } from "./locales";
import type { RuntimeStatus } from "../electron/shared";
import "./overlay.css";

export default function Overlay() {
  const [status, setStatus] = useState<RuntimeStatus>({
    running: true,
    paused: false,
    message: "Подготавливаем таймер",
    lastActionAt: null as number | null,
    nextActionAt: null as number | null,
    intervalMs: 300000,
    profileName: null,
    sessionStats: null
  });
  const [now, setNow] = useState(Date.now());
  const [language, setLanguage] = useState<Language>("ru");
  const [opacity, setOpacity] = useState(80);
  const [size, setSize] = useState<"compact" | "normal" | "large">("normal");
  const [overlayStyle, setOverlayStyle] = useState<"glass" | "minimal" | "hud" | "wide">("glass");

  useEffect(() => {
    document.documentElement.dataset.overlay = "true";
    void window.antiAfk.getStatus().then(setStatus);
    void window.antiAfk.loadSettings().then(settings => {
      if (settings?.language && ["ru", "en", "es", "pt", "ko", "ja", "zh", "pl"].includes(settings.language)) {
        setLanguage(settings.language);
      }
      if (typeof settings?.overlayOpacity === "number" && Number.isFinite(settings.overlayOpacity)) {
        setOpacity(Math.min(100, Math.max(35, settings.overlayOpacity)));
      }
      if (["compact", "normal", "large"].includes(settings?.overlaySize)) setSize(settings.overlaySize);
      if (["glass", "minimal", "hud", "wide"].includes(settings?.overlayStyle)) setOverlayStyle(settings.overlayStyle);
      if (typeof settings?.animations === "boolean") {
        document.documentElement.dataset.animations = String(settings.animations);
      }
    }).catch(error => console.error("Не удалось загрузить настройки таймера:", error));
    const offStatus = window.antiAfk.onStatus(setStatus);
    const offSettings = window.antiAfk.onSettings(settings => {
      if (settings.language) setLanguage(settings.language);
      if (typeof settings.overlayOpacity === "number" && Number.isFinite(settings.overlayOpacity)) {
        setOpacity(Math.min(100, Math.max(35, settings.overlayOpacity)));
      }
      if (settings.overlaySize) setSize(settings.overlaySize);
      if (["glass", "minimal", "hud", "wide"].includes(settings.overlayStyle)) setOverlayStyle(settings.overlayStyle);
      if (typeof settings.animations === "boolean") {
        document.documentElement.dataset.animations = String(settings.animations);
      }
    });
    const tick = window.setInterval(() => setNow(Date.now()), 250);
    return () => {
      document.documentElement.dataset.overlay = "false";
      window.clearInterval(tick);
      offStatus();
      offSettings();
    };
  }, []);

  const secondsLeft = status.nextActionAt
    ? Math.max(0, Math.ceil((status.nextActionAt - now) / 1000))
    : null;
  const timer = secondsLeft === null
    ? "--:--"
    : `${Math.floor(secondsLeft / 60).toString().padStart(2, "0")}:${(secondsLeft % 60).toString().padStart(2, "0")}`;
  const progress = secondsLeft === null
    ? 0
    : Math.max(0, Math.min(100, (secondsLeft * 1000 / Math.max(status.intervalMs, 1000)) * 100));
  const statusKeys: Record<string, LocaleKey> = {
    "Подготовка управления": "statusPreparing",
    "Ожидание выполнения": "statusWaiting",
    "Выполняются действия Minecraft": "actions",
    "Окно потеряло фокус или не удалось его активировать": "statusFocusLost",
    "Действие выполнено": "statusActive",
    "Не удалось выполнить действие": "statusError",
    "Окно Minecraft больше недоступно — ввод остановлен, выберите окно заново": "statusTargetLost",
    "Ожидание запуска": "statusIdle",
    "Сессия приостановлена": "paused",
    "Сессия остановлена": "notRunning",
    "Windows отклонила ввод. Запустите Anti-AFK с теми же правами, что и Minecraft.": "statusElevation"
  };
  const statusKey = statusKeys[status.message];
  const executingAction = status.message.startsWith("Выполняется: ")
    ? status.message.slice("Выполняется: ".length)
    : null;
  const actionKeys: Record<string, LocaleKey> = {
    "Поворот камеры": "camera", "Прыжок": "jump", "Ходьба": "walk"
  };
  let statusLabel = status.message;
  if (executingAction) {
    statusLabel = translate(language, "statusExecuting", {
      action: translate(language, actionKeys[executingAction] ?? "actions")
    });
  } else if (status.message.startsWith("Не удалось отправить ввод")) {
    statusLabel = `${translate(language, "statusInputError")}: ${status.message.slice("Не удалось отправить ввод".length).trim()}`;
  } else if (status.message.startsWith("Не удалось выполнить цикл:")) {
    statusLabel = `${translate(language, "statusError")}: ${status.message.slice("Не удалось выполнить цикл:".length).trim()}`;
  } else if (status.message.startsWith("Windows отклонила ввод")) {
    statusLabel = translate(language, "statusElevation");
  } else if (status.message.includes("окно потеряло фокус")) {
    statusLabel = translate(language, "statusFocusLost");
  } else if (status.message.includes("закрыто или заменено") ||
    status.message.startsWith("Окно недоступно: ") ||
    status.message.startsWith("Окно Minecraft недоступно")) {
    statusLabel = status.message.startsWith("Окно недоступно: ")
      ? translate(language, "statusTargetPartial", {
        window: status.message.slice("Окно недоступно: ".length).replace(/\. Остальные клиенты продолжают работу\.?$/, "")
      })
      : translate(language, "statusTargetLost");
  } else if (statusKey) {
    statusLabel = translate(language, statusKey);
  }

  return (
    <main className={`action-overlay overlay-${size} overlay-style-${overlayStyle}`} style={{ opacity: opacity / 100 }} aria-label="Таймер Anti-AFK">
      <header className="overlay-header">
        <span><span className={`overlay-led ${status.paused ? "paused" : status.running && status.lastActionAt !== null ? "active" : ""}`} />ANTI-AFK</span>
        <strong className="overlay-profile">{status.profileName ?? ""}</strong>
        <button className="overlay-close" onClick={() => void window.antiAfk.closeOverlay()} aria-label={translate(language, "closeTimer")}>
          <X size={14} />
        </button>
      </header>
      <div className="overlay-timer">
        <Clock3 size={18} />
        <strong>{status.paused ? translate(language, "overlayPaused") : timer}</strong>
        <span>{status.paused ? translate(language, "overlayPaused") : translate(language, "timeToAction")}</span>
      </div>
      <div className="overlay-progress"><span style={{ width: `${progress}%` }} /></div>
      <div className="overlay-message">{statusLabel || translate(language, "preparingTimer")}</div>
      <div className="overlay-controls">
        <button onClick={() => void window.antiAfk.pause()} disabled={!status.running} aria-label={translate(language, status.paused ? "resume" : "pause")}>
          <Pause size={12}/>{translate(language, status.paused ? "resume" : "pause")}
        </button>
        <button onClick={() => void window.antiAfk.stop()} disabled={!status.running} aria-label={translate(language, "stop")}>
          <Square size={11}/>{translate(language, "stop")}
        </button>
      </div>
    </main>
  );
}
