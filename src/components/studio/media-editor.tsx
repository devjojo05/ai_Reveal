"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Trash2 } from "lucide-react";
import { useI18n } from "@/i18n/client";
import { api, errorMessage } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { Alert, Input } from "@/components/ui/primitives";

interface Media {
  kind: "IMAGE" | "VIDEO";
  url: string;
  alt?: string;
}

/** Galerie d'images et de vidéos d'un produit (URL https hébergées par le créateur ou un stockage objet). */
export function MediaEditor({ productId, initial }: { productId: string; initial: Media[] }) {
  const { t } = useI18n();
  const S = t.studio;
  const router = useRouter();
  const [items, setItems] = useState<Media[]>(initial);
  const [draft, setDraft] = useState<Media>({ kind: "IMAGE", url: "", alt: "" });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  return (
    <div className="flex flex-col gap-4">
      {msg && <Alert tone={msg.ok ? "success" : "danger"}>{msg.text}</Alert>}
      <ul className="flex flex-col gap-2">
        {items.map((m, i) => (
          <li key={`${m.url}-${i}`} className="flex items-center gap-3 rounded-md border p-2 text-sm">
            <span className="w-14 text-xs text-muted-foreground">{m.kind === "VIDEO" ? S.video : S.image}</span>
            <span className="min-w-0 flex-1 truncate font-mono text-xs">{m.url}</span>
            <Button type="button" variant="ghost" size="icon" aria-label="Supprimer" onClick={() => setItems(items.filter((_, j) => j !== i))}>
              <Trash2 />
            </Button>
          </li>
        ))}
      </ul>
      <div className="grid gap-2 sm:grid-cols-[110px_1fr_1fr_auto]">
        <select value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as Media["kind"] })} className="h-10 rounded-md border border-input bg-card px-2 text-sm" aria-label={S.mediaKind}>
          <option value="IMAGE">{S.image}</option>
          <option value="VIDEO">{S.video}</option>
        </select>
        <Input value={draft.url} onChange={(e) => setDraft({ ...draft, url: e.target.value })} placeholder={S.mediaUrl} type="url" />
        <Input value={draft.alt} onChange={(e) => setDraft({ ...draft, alt: e.target.value })} placeholder={S.alt} maxLength={200} />
        <Button
          type="button"
          variant="outline"
          disabled={!draft.url.startsWith("https://") || items.length >= 12}
          onClick={() => {
            setItems([...items, { ...draft, alt: draft.alt || undefined }]);
            setDraft({ kind: draft.kind, url: "", alt: "" });
          }}
        >
          {S.addMedia}
        </Button>
      </div>
      <div>
        <Button
          type="button"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await api(`/api/v1/studio/products/${productId}/media`, { method: "PUT", body: items as unknown as Record<string, unknown> });
              setMsg(r.ok ? { ok: true, text: S.saved } : { ok: false, text: errorMessage(t, r.error.code) });
              if (r.ok) router.refresh();
            })
          }
        >
          {S.saveMedia}
        </Button>
      </div>
    </div>
  );
}
