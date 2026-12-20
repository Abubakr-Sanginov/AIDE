import type React from "react";
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { CircleNotch as Loader2 } from "@phosphor-icons/react";
import { useI18n } from "@/i18n";
import { isRuLike } from "@/i18n/ruLike";
import { useRemote, type RemoteStatus } from "@/features/remote/bridge";
import { Btn, Row, Section } from "@/features/settings/SettingsPanel";

const INSTALL = "winget install Cloudflare.cloudflared";

function Qr({ qr }: { qr: NonNullable<RemoteStatus["qr"]> }) {
  const cells: React.ReactElement[] = [];
  qr.rows.forEach((row, y) => [...row].forEach((c, x) => c === "1" && cells.push(<rect key={`${x}-${y}`} x={x + 2} y={y + 2} width="1" height="1" />)));
  const side = qr.size + 4;
  return (
    <svg viewBox={`0 0 ${side} ${side}`} width="180" height="180" role="img" aria-label="QR" shapeRendering="crispEdges" className="rounded-lg bg-white">
      <g fill="#000">{cells}</g>
    </svg>
  );
}

export function RemoteControlSection() {
  const { lang } = useI18n();
  const ru = isRuLike(lang);
  const status = useRemote((s) => s.status);
  const refresh = useRemote((s) => s.refresh);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // The tunnel address and the connected device show up a little later.
  useEffect(() => {
    if (!status?.running) return;
    const id = window.setInterval(() => void refresh().catch(() => {}), 2000);
    return () => window.clearInterval(id);
  }, [status?.running, refresh]);

  const run = (command: string) => {
    setBusy(true);
    setError("");
    void invoke(command)
      .then(refresh)
      .catch((e) => setError(String(e)))
      .finally(() => setBusy(false));
  };
  const link = status?.remoteUrl ?? status?.localUrl ?? "";

  return (
    <Section title={ru ? "Удалённое управление" : "Remote control"}>
      <Row
        title={ru ? "Управлять агентом с другого устройства" : "Control the agent from another device"}
        hint={
          ru
            ? "Откройте чат с телефона или другого компьютера: читать ответы, писать агенту, отвечать на запросы разрешений. Каждое новое устройство нужно подтвердить в окне на этом компьютере. Агент действует по правилам разрешений, выбранным здесь: при «Полном доступе» сообщения с удалённого устройства игнорируются, пока не включён терминал. Чтение файлов и терминал включаются отдельно ниже. Телефон в той же сети подключается по локальному адресу (QR ниже); туннель Cloudflare (нужен cloudflared) открывает доступ из любой сети — включайте его только когда нужно."
            : "Open the chat from a phone or another computer: read answers, write to the agent, answer permission requests. Every new device has to be confirmed in a window on this computer. The agent follows the permission mode chosen here: in “Full access” messages from the remote device are ignored unless the terminal is switched on. Reading files and the terminal are separate switches below. A phone on the same network connects over the local address (QR below); a Cloudflare tunnel (needs cloudflared) opens access from any network — switch it on only when needed."
        }
      >
        <div className="space-y-2 text-[12.5px] text-ink-300">
          {!status?.running ? (
            <Btn variant="primary" disabled={busy} onClick={() => run("remote_start")}>
              {busy ? <Loader2 size={13} className="animate-spin" /> : null}
              {ru ? "Включить" : "Switch on"}
            </Btn>
          ) : (
            <>
              {status.tunnel === "missing" && (
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-amber-200">
                    {ru ? "cloudflared не найден, доступно только на этом компьютере и локальной сети. Установите и попробуйте ещё раз:" : "cloudflared was not found, so it works on this computer and the local network only. Install it and try again:"}
                    <code className="mt-1 block select-all rounded-lg bg-ink-950/60 px-2.5 py-1.5 font-mono text-[12px]">{INSTALL}</code>
                  </p>
                  <Btn disabled={busy} onClick={() => run("remote_start")}>{ru ? "Попробовать ещё раз" : "Try again"}</Btn>
                </div>
              )}
              {status.tunnel === "starting" && <p>{ru ? "Туннель запускается…" : "The tunnel is starting…"}</p>}
              {status.device ? (
                <p className="text-teal-200">{ru ? "Подключено: " : "Connected: "}{status.device}</p>
              ) : status.locked ? (
                <p className="text-amber-200">{ru ? "Слишком много неверных кодов. Выдайте новый код." : "Too many wrong codes. Issue a new code."}</p>
              ) : (
                <p>{ru ? "Отсканируйте код или откройте ссылку на устройстве, затем подтвердите здесь." : "Scan the code or open the link on the device, then confirm here."}</p>
              )}
              {!status.device && status.qr && <Qr qr={status.qr} />}
              {!status.device && link && <code className="block select-all break-all rounded-lg bg-ink-950/60 px-2.5 py-1.5 font-mono text-[11.5px]">{link}</code>}
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={status.allowFiles} onChange={(e) => void invoke("remote_set_access", { files: e.target.checked, terminal: status.allowTerminal }).then(refresh)} />
                {ru ? "Разрешить читать файлы проекта (кроме секретов)" : "Allow reading project files (secrets excluded)"}
              </label>
              <label className={"flex items-center gap-2 " + (status.allowTerminal ? "text-amber-200" : "")}>
                <input type="checkbox" checked={status.allowTerminal} onChange={(e) => void invoke("remote_set_access", { files: status.allowFiles, terminal: e.target.checked }).then(refresh)} />
                {ru ? "Разрешить терминал: устройство сможет выполнять любые команды на этом компьютере" : "Allow the terminal: the device will be able to run any command on this computer"}
              </label>
              <div className="flex flex-wrap gap-2">
                {!status.device && <Btn disabled={busy} onClick={() => run("remote_new_code")}>{ru ? "Новый код" : "New code"}</Btn>}
                {status.device && <Btn variant="danger" disabled={busy} onClick={() => run("remote_disconnect")}>{ru ? "Отключить устройство" : "Disconnect the device"}</Btn>}
                <Btn variant="danger" disabled={busy} onClick={() => run("remote_stop")}>{ru ? "Выключить" : "Switch off"}</Btn>
              </div>
            </>
          )}
          {error && <p role="alert" className="break-words text-red-400">{error}</p>}
        </div>
      </Row>
    </Section>
  );
}
