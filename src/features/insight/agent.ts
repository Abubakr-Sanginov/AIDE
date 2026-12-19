import { useAi } from "@/stores/ai";
import { useUi } from "@/stores/ui";

export type HandOff = "sent" | "busy" | "no-agent";

/** Передать задачу агенту: открыть чат, включить режим агента и отправить. Ничего не отправляет, пока агент отвечает. */
export function handOffToAgent(prompt: string): HandOff {
  const ai = useAi.getState();
  if (ai.streaming) return "busy";
  if (!ai.hasKey || !ai.model) return "no-agent";
  useUi.setState({ rightPanelVisible: true, rightTab: "chat" });
  ai.setMode("agent");
  // Если send() не сможет начать, причина появится в чате (ai.error) — там пользователь и смотрит.
  void useAi.getState().send(prompt);
  return "sent";
}
