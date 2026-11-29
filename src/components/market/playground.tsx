"use client";

import { useRef, useState, useTransition } from "react";
import { Send } from "lucide-react";
import { useI18n } from "@/i18n/client";
import { api, errorMessage } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface Msg {
  role: "user" | "assistant";
  content: string;
  error?: boolean;
}

type RunResult = { output: { type: "text"; text: string } | { type: "json"; data: unknown } };

/**
 * Démonstration interactive : chaque message est réellement exécuté par l'IA
 * du créateur (connecteur configuré). Rien n'est simulé : en cas d'erreur du
 * fournisseur, l'erreur est affichée telle quelle.
 */
export function Playground({ endpoint, mode, hint }: { endpoint: string; mode: "playground" | "paid" | "owner"; hint: string }) {
  const { t } = useI18n();
  const [messages, setMessages] = useState<Msg[]>([]);
  const [pending, start] = useTransition();
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const send = (text: string) => {
    const history = [...messages.filter((m) => !m.error), { role: "user" as const, content: text }];
    setMessages((m) => [...m, { role: "user", content: text }]);
    start(async () => {
      const body: Record<string, unknown> = { messages: history.map(({ role, content }) => ({ role, content })) };
      if (mode === "playground") body.mode = "playground";
      const r = await api<RunResult>(endpoint, { body });
      if (!r.ok) {
        setMessages((m) => [...m, { role: "assistant", content: errorMessage(t, r.error.code, r.error.retryAfter), error: true }]);
        return;
      }
      const out = r.data.output;
      setMessages((m) => [...m, { role: "assistant", content: out.type === "text" ? out.text : JSON.stringify(out.data, null, 2) }]);
    });
  };

  return (
    <div className="flex flex-col rounded-lg border bg-card">
      <div className="flex max-h-[420px] min-h-40 flex-col gap-3 overflow-y-auto p-4" aria-live="polite">
        {messages.length === 0 && <p className="m-auto max-w-sm text-center text-xs text-muted-foreground">{hint}</p>}
        {messages.map((m, i) => (
          <div
            key={i}
            className={cn(
              "max-w-[85%] whitespace-pre-wrap rounded-lg px-3 py-2 text-sm leading-relaxed",
              m.role === "user" ? "self-end bg-foreground text-background" : m.error ? "self-start border-2 border-foreground font-medium" : "self-start border border-line-soft bg-muted",
            )}
          >
            {m.content}
          </div>
        ))}
        {pending && <div className="self-start rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">…</div>}
      </div>
      <form
        className="flex items-end gap-2 border-t p-3"
        onSubmit={(e) => {
          e.preventDefault();
          const v = inputRef.current?.value.trim();
          if (!v || pending) return;
          inputRef.current!.value = "";
          send(v);
        }}
      >
        <textarea
          ref={inputRef}
          rows={1}
          maxLength={8000}
          placeholder={t.product.prompt}
          className="max-h-32 min-h-10 flex-1 resize-y rounded-md border border-input bg-transparent px-3 py-2 text-sm focus-visible:border-ring focus-visible:outline-none"
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <Button type="submit" size="icon" disabled={pending} aria-label={t.product.send}>
          <Send />
        </Button>
      </form>
    </div>
  );
}
