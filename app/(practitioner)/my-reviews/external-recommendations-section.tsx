"use client";

import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { ImagePlus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { ExternalRecommendationLightbox } from "@/components/shared/external-recommendation-lightbox";
import {
  EXTERNAL_RECOMMENDATION_MAX_BYTES,
  EXTERNAL_RECOMMENDATION_TYPES,
  MAX_EXTERNAL_RECOMMENDATIONS,
  type ExternalRecommendation,
  type ExternalRecommendationStatus,
} from "@/lib/external-recommendations/constants";
import {
  deleteMyExternalRecommendation,
  fetchMyExternalRecommendations,
  type MyExternalRecommendations,
} from "./external-recommendations-actions";

const QUERY_KEY = ["my-external-recommendations"] as const;

/** A tile still on its way up shows the local preview with a spinner. */
type Item = ExternalRecommendation & { uploading?: boolean };
type Data = Omit<MyExternalRecommendations, "items"> & { items: Item[] };

const STATUS_STYLES: Record<ExternalRecommendationStatus, string> = {
  pending: "bg-[#fff4e0] text-[#a86500]",
  approved: "bg-[#e0ffed] text-[#0d8a27]",
  rejected: "bg-[#ffe0e2] text-destructive",
};

const STATUS_LABEL_KEYS: Record<ExternalRecommendationStatus, string> = {
  pending: "statusPending",
  approved: "statusApproved",
  rejected: "statusRejected",
};

/**
 * "Recommendations from elsewhere" on My reviews — client notes 2026-10-25.
 *
 * A new therapist has no Heali reviews yet, so they can upload up to ten
 * screenshots of recommendations received elsewhere. Each goes to admin
 * approval; approved ones appear on the public profile, apart from Heali's
 * verified reviews and without touching the rating.
 *
 * Upload and delete are optimistic: an upload shows its local preview at once
 * (with a spinner until the server has it), a delete removes the tile at once;
 * either comes back with an error toast if the server refuses.
 *
 * Before the migration has run the query reports `available: false` and the
 * whole section stays hidden.
 */
export function ExternalRecommendationsSection() {
  const t = useTranslations("practitioner.externalRecommendations");
  const tPractitioner = useTranslations("practitioner");
  const queryClient = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const { data, isLoading, isError, refetch } = useQuery<Data>({
    queryKey: QUERY_KEY,
    queryFn: fetchMyExternalRecommendations,
  });

  const patchItems = (patch: (items: Item[]) => Item[]) =>
    queryClient.setQueryData<Data>(QUERY_KEY, (old) => (old ? { ...old, items: patch(old.items) } : old));

  const { mutate: upload } = useMutation({
    mutationFn: async ({ file }: { file: File; tempId: string; previewUrl: string }) => {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/upload-external-recommendation", { method: "POST", body });
      const json = (await res.json().catch(() => ({}))) as { item?: ExternalRecommendation; error?: string };
      if (!res.ok || !json.item) throw new Error(json.error || t("uploadFailed"));
      return json.item;
    },
    onMutate: async ({ tempId, previewUrl }) => {
      await queryClient.cancelQueries({ queryKey: QUERY_KEY });
      patchItems((items) => [
        { id: tempId, status: "pending", url: previewUrl, createdAt: new Date().toISOString(), uploading: true },
        ...items,
      ]);
    },
    onError: (err, { tempId, previewUrl }) => {
      patchItems((items) => items.filter((i) => i.id !== tempId));
      URL.revokeObjectURL(previewUrl);
      toast.error(err instanceof Error ? err.message : t("uploadFailed"));
    },
    onSuccess: (item, { tempId, previewUrl }) => {
      // If the URL couldn't be signed, keep the local preview for this visit.
      const signed = Boolean(item.url);
      patchItems((items) => items.map((i) => (i.id === tempId ? { ...item, url: item.url || previewUrl } : i)));
      if (signed) URL.revokeObjectURL(previewUrl);
      toast.success(t("uploadedToast"));
    },
  });

  const { mutate: remove } = useMutation({
    mutationFn: async (id: string) => {
      const result = await deleteMyExternalRecommendation(id);
      if (!result.success) throw new Error(result.error ?? t("deleteFailed"));
    },
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: QUERY_KEY });
      const items = queryClient.getQueryData<Data>(QUERY_KEY)?.items ?? [];
      const index = items.findIndex((i) => i.id === id);
      patchItems((list) => list.filter((i) => i.id !== id));
      // Put back just this one on failure — a snapshot would also undo any
      // upload that finished in the meantime.
      return { removed: index >= 0 ? items[index] : undefined, index };
    },
    onError: (err, _id, ctx) => {
      if (ctx?.removed) {
        const removed = ctx.removed;
        patchItems((list) => {
          const next = [...list];
          next.splice(Math.min(ctx.index, next.length), 0, removed);
          return next;
        });
      }
      toast.error(err instanceof Error ? err.message : t("deleteFailed"));
    },
    onSuccess: () => toast.success(t("deletedToast")),
  });

  if (isLoading) return null;
  if (isError) {
    return (
      <section className="mt-10 flex flex-col items-start gap-2">
        <p className="text-[15px] text-muted-foreground">{t("loadError")}</p>
        <Button onClick={() => void refetch()} variant="secondary" className="bg-[#f4f7f7]">
          {tPractitioner("core.retry")}
        </Button>
      </section>
    );
  }
  if (!data?.available) return null;

  const items = data.items;
  const remaining = MAX_EXTERNAL_RECOMMENDATIONS - items.length;
  const viewable = items.filter((i) => !i.uploading && i.url);
  const hasRejected = items.some((i) => i.status === "rejected");

  const handleFiles = (fileList: FileList | null) => {
    const files = Array.from(fileList ?? []);
    if (fileInput.current) fileInput.current.value = "";
    if (files.length === 0) return;

    if (files.length > remaining) {
      toast.error(t("tooManySelected", { remaining, max: MAX_EXTERNAL_RECOMMENDATIONS }));
    }
    files.slice(0, Math.max(remaining, 0)).forEach((file, i) => {
      // The route checks the bytes; this only saves a pointless upload.
      if (!(EXTERNAL_RECOMMENDATION_TYPES as readonly string[]).includes(file.type)) {
        toast.error(t("unsupportedType", { name: file.name }));
        return;
      }
      if (file.size > EXTERNAL_RECOMMENDATION_MAX_BYTES) {
        toast.error(t("fileTooLarge", { name: file.name, maxMb: EXTERNAL_RECOMMENDATION_MAX_BYTES / (1024 * 1024) }));
        return;
      }
      upload({ file, tempId: `temp-${Date.now()}-${i}`, previewUrl: URL.createObjectURL(file) });
    });
  };

  return (
    <section className="mt-10" aria-labelledby="external-recommendations-title">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id="external-recommendations-title" className="text-[20px] font-semibold text-black">
          {t("title")}
        </h2>
        <span className="text-[14px] text-muted-foreground">
          {t("counter", { count: items.length, max: MAX_EXTERNAL_RECOMMENDATIONS })}
        </span>
      </div>
      <p className="mb-4 text-[15px] leading-6 text-muted-foreground">{t("description")}</p>

      <input
        ref={fileInput}
        type="file"
        accept={EXTERNAL_RECOMMENDATION_TYPES.join(",")}
        multiple
        className="hidden"
        onChange={(e) => handleFiles(e.target.files)}
      />
      <Button
        type="button"
        onClick={() => fileInput.current?.click()}
        disabled={remaining <= 0}
        className="w-full bg-accent text-black hover:bg-accent/90 sm:w-auto"
      >
        <ImagePlus className="me-1 size-4" aria-hidden />
        {remaining <= 0 ? t("limitReachedShort") : t("upload")}
      </Button>
      <p className="mt-2 text-[13px] text-muted-foreground">
        {t("fileHint", { maxMb: EXTERNAL_RECOMMENDATION_MAX_BYTES / (1024 * 1024) })}
      </p>

      {items.length > 0 ? (
        <ul className="mt-4 grid grid-cols-3 gap-2 sm:grid-cols-4 sm:gap-3">
          {items.map((item) => (
            <li key={item.id} className="flex min-w-0 flex-col gap-1.5">
              <div className="relative aspect-[3/4] overflow-hidden rounded-[10px] border border-border bg-muted">
                <button
                  type="button"
                  disabled={item.uploading || !item.url}
                  onClick={() => setLightboxIndex(viewable.findIndex((v) => v.id === item.id))}
                  aria-label={t("enlarge")}
                  className="block size-full"
                >
                  {item.url && (
                    // Signed URLs of a private bucket; see the lightbox.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={item.url}
                      alt=""
                      loading="lazy"
                      className={`size-full object-cover object-top ${item.uploading ? "opacity-50" : ""}`}
                    />
                  )}
                </button>
                {item.uploading ? (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <Spinner size="sm" />
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmId(item.id)}
                    aria-label={t("delete")}
                    className="absolute top-1 end-1 flex size-8 items-center justify-center rounded-full bg-white/90 text-destructive shadow-sm hover:bg-white"
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </button>
                )}
              </div>
              <span
                className={`self-start rounded-full px-2 py-0.5 text-[11px] leading-4 sm:text-[12px] ${STATUS_STYLES[item.status]}`}
              >
                {item.uploading ? t("statusUploading") : t(STATUS_LABEL_KEYS[item.status])}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-4 rounded-[12px] border border-dashed border-border bg-white p-4 text-center text-[14px] text-muted-foreground">
          {t("empty")}
        </p>
      )}

      {hasRejected && <p className="mt-3 text-[13px] text-muted-foreground">{t("rejectedHint")}</p>}

      <ConfirmDialog
        open={confirmId !== null}
        onOpenChange={(open) => !open && setConfirmId(null)}
        title={t("deleteConfirmTitle")}
        description={t("deleteConfirmDescription")}
        confirmLabel={t("delete")}
        destructive
        onConfirm={() => {
          if (confirmId) remove(confirmId);
          setConfirmId(null);
        }}
      />
      <ExternalRecommendationLightbox images={viewable} index={lightboxIndex} onIndexChange={setLightboxIndex} />
    </section>
  );
}
