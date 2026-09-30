"use client";

import { useRef, useState } from "react";
import Image from "next/image";
import { useTranslations } from "next-intl";
import { ImagePlus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { RichTextEditor } from "@/components/shared/rich-text-editor";

export interface ArticleFormValues {
  title: string;
  content: string;
  categoryId: string;
  /** Admin only — the therapist the article is attributed to. */
  practitionerId: string;
  backgroundImageUrl: string;
}

export const EMPTY_ARTICLE_FORM: ArticleFormValues = {
  title: "",
  content: "",
  categoryId: "",
  practitionerId: "",
  backgroundImageUrl: "",
};

/** Mirrors /api/upload-article-image, so a wrong file is refused before upload. */
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const IMAGE_MAX_BYTES = 5 * 1024 * 1024;

/**
 * The article editor — create and edit, for the therapist (PRD §11.2) and the
 * admin (Figma §37.2). One form so the two can't drift apart; the labels come
 * from each caller's own namespace, the image field's from `contentPlus`.
 *
 * Mount it only while open: the form state is seeded from `initial` once, so
 * each open starts from the article being edited (or an empty form).
 */
export function ArticleFormDialog({
  heading,
  submitLabel,
  note,
  initial,
  categories,
  practitioners,
  labels,
  isSaving,
  onClose,
  onSubmit,
}: {
  heading: string;
  submitLabel: string;
  /** Shown above the form — e.g. that a live article's edit needs approval. */
  note?: string;
  initial: ArticleFormValues;
  categories: { id: string; name: string }[];
  /** Pass to show the "assign to therapist" picker (admin). */
  practitioners?: { id: string; name: string }[];
  labels: {
    category: string;
    selectPlaceholder: string;
    title: string;
    typeHere: string;
    content: string;
    practitioner?: string;
    practitionerPlaceholder?: string;
  };
  isSaving: boolean;
  onClose: () => void;
  onSubmit: (values: ArticleFormValues) => void;
}) {
  const t = useTranslations("contentPlus.articles");
  const tCommon = useTranslations("common");
  const [values, setValues] = useState<ArticleFormValues>(initial);
  const [isUploading, setIsUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const set = <K extends keyof ArticleFormValues>(key: K, value: ArticleFormValues[K]) =>
    setValues((prev) => ({ ...prev, [key]: value }));

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    if (!IMAGE_TYPES.includes(file.type)) {
      toast.error(t("imageWrongType"));
      return;
    }
    if (file.size > IMAGE_MAX_BYTES) {
      toast.error(t("imageTooLarge"));
      return;
    }
    setIsUploading(true);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/upload-article-image", { method: "POST", body });
      const json = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!res.ok || !json.url) {
        toast.error(json.error ?? t("imageUploadFailed"));
        return;
      }
      set("backgroundImageUrl", json.url);
    } catch {
      toast.error(t("imageUploadFailed"));
    } finally {
      setIsUploading(false);
      // Same file picked again after a failure should still fire onChange.
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const selectClass = "h-[50px] rounded-[10px] border border-border-input bg-white px-3 text-[14px]";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="article-form-heading"
        className="max-h-[90vh] w-full max-w-[636px] overflow-y-auto rounded-[20px] bg-white p-6 md:p-8"
      >
        <div className="mb-6 flex items-center justify-between">
          <h2 id="article-form-heading" className="text-[26px] font-bold text-black md:text-[30px]">
            {heading}
          </h2>
          <button type="button" onClick={onClose} aria-label={tCommon("close")}>
            <X className="size-6 text-muted-foreground" aria-hidden />
          </button>
        </div>

        {note && (
          <p className="mb-5 rounded-[10px] bg-[#f4f7f7] p-3 text-[14px] text-foreground">{note}</p>
        )}

        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-1">
            <label htmlFor="article-category" className="text-[16px] text-black">{labels.category}</label>
            <select
              id="article-category"
              value={values.categoryId}
              onChange={(e) => set("categoryId", e.target.value)}
              className={selectClass}
            >
              <option value="">{labels.selectPlaceholder}</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>

          {practitioners && labels.practitioner && (
            <div className="flex flex-col gap-1">
              <label htmlFor="article-practitioner" className="text-[16px] text-black">{labels.practitioner}</label>
              <select
                id="article-practitioner"
                value={values.practitionerId}
                onChange={(e) => set("practitionerId", e.target.value)}
                className={selectClass}
              >
                <option value="">{labels.practitionerPlaceholder ?? labels.selectPlaceholder}</option>
                {practitioners.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </div>
          )}

          <div className="flex flex-col gap-1">
            <label htmlFor="article-title" className="text-[16px] text-black">{labels.title}</label>
            <Input
              id="article-title"
              value={values.title}
              onChange={(e) => set("title", e.target.value)}
              placeholder={labels.typeHere}
              maxLength={200}
            />
          </div>

          {/* The card image and the article's hero image. */}
          <div className="flex flex-col gap-2">
            <span className="text-[16px] text-black">{t("imageLabel")}</span>
            {values.backgroundImageUrl ? (
              <div className="relative h-[180px] w-full overflow-hidden rounded-[12px] bg-muted">
                <Image src={values.backgroundImageUrl} alt="" fill className="object-cover" sizes="636px" />
              </div>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept={IMAGE_TYPES.join(",")}
                className="hidden"
                onChange={(e) => void handleFile(e.target.files?.[0])}
              />
              <Button
                type="button"
                variant="secondary"
                className="bg-[#f4f7f7]"
                disabled={isUploading}
                onClick={() => fileRef.current?.click()}
              >
                {isUploading ? (
                  <Spinner size="sm" />
                ) : (
                  <>
                    <ImagePlus className="me-1 size-4" aria-hidden />
                    {values.backgroundImageUrl ? t("imageReplace") : t("imageUpload")}
                  </>
                )}
              </Button>
              {values.backgroundImageUrl && !isUploading && (
                <Button
                  type="button"
                  variant="ghost"
                  className="text-destructive"
                  onClick={() => set("backgroundImageUrl", "")}
                >
                  <Trash2 className="me-1 size-4" aria-hidden />
                  {t("imageRemove")}
                </Button>
              )}
              <span className="text-[13px] text-muted-foreground">{t("imageHint")}</span>
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <span className="text-[16px] text-black">{labels.content}</span>
            {/* No `placeholder` prop — the editor falls back to its own
                translated placeholder, which a hardcoded prop would shadow. */}
            <RichTextEditor value={values.content} onChange={(html) => set("content", html)} />
          </div>

          <Button
            type="button"
            onClick={() => onSubmit(values)}
            disabled={isSaving || isUploading}
            className="h-[48px] w-full bg-accent text-[16px] text-black"
          >
            {isSaving ? <Spinner size="sm" /> : submitLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
