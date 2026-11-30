import { useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import { call, copy } from "./lib";
import { t } from "./i18n";

function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(__[^_\n]+__)|(\*[^*\n]+\*)|(\[[^\]\n]+\]\((https?:\/\/[^\s)]+)\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = `${keyBase}-${i++}`;
    const s = m[0];
    if (m[1]) out.push(<code key={k} className="border border-line-soft bg-muted px-1 font-mono text-[0.85em]">{s.slice(1, -1)}</code>);
    else if (m[2] || m[3]) out.push(<strong key={k}>{s.slice(2, -2)}</strong>);
    else if (m[4]) out.push(<em key={k}>{s.slice(1, -1)}</em>);
    else if (m[5]) {
      const label = s.slice(1, s.indexOf("]"));
      const url = m[6]!;
      out.push(
        <button key={k} title={url} className="underline underline-offset-2" onClick={() => void call("app:open", { url }).catch(() => undefined)}>
          {label}
        </button>,
      );
    }
    last = m.index + s.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="my-2 border border-foreground">
      <div className="flex items-center justify-between border-b border-line-soft px-3 py-1 text-xs text-muted-foreground">
        <span className="font-mono">{lang || t("code", "code")}</span>
        <button
          className="flex items-center gap-1 hover:text-foreground"
          onClick={async () => {
            await copy(code);
            setDone(true);
            setTimeout(() => setDone(false), 1500);
          }}
        >
          {done ? <Check className="size-3" aria-hidden /> : <Copy className="size-3" aria-hidden />} {done ? t("Copié", "Copied") : t("Copier", "Copy")}
        </button>
      </div>
      <pre className="selectable overflow-x-auto p-3 font-mono text-xs leading-relaxed">{code}</pre>
    </div>
  );
}

export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let k = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const fence = /^\s*```\s*([\w+-]*)\s*$/.exec(line);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i]!)) body.push(lines[i++]!);
      i++;
      blocks.push(<CodeBlock key={k++} lang={fence[1] ?? ""} code={body.join("\n")} />);
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      blocks.push(<p key={k} className={`mt-2 font-semibold ${h[1]!.length <= 2 ? "text-base" : ""}`}>{inline(h[2]!, `h${k++}`)}</p>);
      i++;
      continue;
    }
    if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
      const ordered = /^\s*\d+[.)]\s+/.test(line);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i]!)) items.push(lines[i++]!.replace(/^\s*([-*+]|\d+[.)])\s+/, ""));
      const key = k++;
      blocks.push(
        ordered ? (
          <ol key={key} className="my-1 list-decimal pl-5">{items.map((it, j) => <li key={j}>{inline(it, `l${key}-${j}`)}</li>)}</ol>
        ) : (
          <ul key={key} className="my-1 list-disc pl-5">{items.map((it, j) => <li key={j}>{inline(it, `l${key}-${j}`)}</li>)}</ul>
        ),
      );
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !/^\s*```/.test(lines[i]!) && !/^(#{1,4})\s+/.test(lines[i]!) && !/^\s*([-*+]|\d+[.)])\s+/.test(lines[i]!)) para.push(lines[i++]!);
    const key = k++;
    blocks.push(<p key={key} className="my-1 whitespace-pre-wrap">{inline(para.join("\n"), `p${key}`)}</p>);
  }
  return <>{blocks}</>;
}
