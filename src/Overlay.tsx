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
    "Ожидаем фокус Minecraft — переключитесь в игру": "statusWaitingFocus",
    "Запущено — ожидаем фокус Minecraft": "statusWaitingFocus",
    "Действие выполнено": "statusActive",
    "Не удалось выполнить действие": "statusError",
    "Окно Minecraft больше недоступно — выберите его заново": "statusTargetLost",
    "Ожидание запуска": "statusIdle",
    "Пауза": "paused",
    "Работа продолжена": "working",
    "Остановлено": "notRunning"
  };
  const statusKey = statusKeys[status.message];
  const statusLabel = statusKey ? translate(language, statusKey) : status.message;

  return (
    <main className={`action-overlay overlay-${size}`} style={{ opacity: opacity / 100 }} aria-label="Таймер Anti-AFK">
      <header className="overlay-header">
        <span><span className={`overlay-led ${status.paused ? "paused" : ""}`} />ANTI-AFK</span>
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
