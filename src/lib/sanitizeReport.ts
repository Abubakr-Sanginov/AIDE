// Отчёт о сбое, которым можно поделиться: без имени пользователя в путях, почты, ключей и параметров адресов.

export function sanitizeReport(text: string): string {
  return (
    text
      // C:\Users\name\…, /home/name/…, /Users/name/…, в том числе в file:///C:/Users/name
      .replace(/([A-Za-z]:[\\/]+Users[\\/]+)[^\\/\r\n"'<>|:]+/gi, "$1<user>")
      .replace(/(\/(?:home|Users)\/)(?!<user>)[^/\s\r\n"':]+/g, "$1<user>")
      .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "<email>")
      .replace(/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{8,}/g, "<key>")
      .replace(/\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{10,}/g, "<key>")
      .replace(/\bAKIA[0-9A-Z]{16}\b/g, "<key>")
      .replace(/\bAIza[0-9A-Za-z_-]{30,}/g, "<key>")
      .replace(/\b(Bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 <key>")
      .replace(/\b(api[_-]?key|token|secret|password)(["']?\s*[:=]\s*["']?)[^\s"',&;]{4,}/gi, "$1$2<hidden>")
      .replace(/(https?:\/\/[^\s"'?#]+)\?[^\s"'#]*/g, "$1?<query>")
  );
}
