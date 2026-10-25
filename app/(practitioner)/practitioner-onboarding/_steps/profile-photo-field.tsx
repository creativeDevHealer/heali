"use client";

import { useEffect, useId, useState } from "react";
import { useTranslations } from "next-intl";
import { Camera } from "lucide-react";
import Cropper, { type Area } from "react-easy-crop";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** What the upload route accepts; checked here too so a wrong file fails fast. */
const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_BYTES = 5 * 1024 * 1024;

/**
 * The therapist's profile photo — PRD §8.4 ("Image/logo", required) and
 * therapist note #53 (no photo, no publication).
 *
 * Uploads through /api/upload-avatar rather than a server action: that route
 * is the one place that validates the file, saves it on both the user and the
 * practitioner row, queues the uniform-background job (#55), and publishes an
 * approved therapist who was waiting only for a photo. Used by the onboarding
 * "About" step and by the profile page, so both behave the same.
 */
export function ProfilePhotoField({
  value,
  onUploaded,
  fallback,
  error,
  className,
}: {
  value: string | null;
  onUploaded: (url: string) => void;
  /** Shown inside the circle when there is no photo — usually initials. */
  fallback?: string;
  /** A validation message from the surrounding form. */
  error?: string;
  className?: string;
}) {
  const t = useTranslations("practitionerPlus.photo");
  const inputId = useId();
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [selected, setSelected] = useState<{ file: File; url: string } | null>(null);
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [cropArea, setCropArea] = useState<Area | null>(null);
  // The route overwrites one path per user, so the URL doesn't change between
  // uploads; a local stamp makes the browser show the new file straight away.
  const [version, setVersion] = useState(0);

  useEffect(() => {
    return () => { if (selected) URL.revokeObjectURL(selected.url); };
  }, [selected]);

  const choose = (file: File) => {
    setUploadError("");
    if (!ACCEPTED_TYPES.includes(file.type)) {
      setUploadError(t("wrongType"));
      return;
    }
    if (file.size > MAX_BYTES) {
      setUploadError(t("tooLarge", { mb: MAX_BYTES / (1024 * 1024) }));
      return;
    }
    setCrop({ x: 0, y: 0 });
    setZoom(1);
    setCropArea(null);
    setSelected({ file, url: URL.createObjectURL(file) });
  };

  const upload = async () => {
    if (!selected || !cropArea) return;
    setIsUploading(true);
    try {
      const image = new window.Image();
      image.src = selected.url;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = 640;
      canvas.height = 640;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Canvas unavailable");
      context.drawImage(image, cropArea.x, cropArea.y, cropArea.width, cropArea.height, 0, 0, 640, 640);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
      if (!blob) throw new Error("Crop failed");
      const file = new File([blob], "profile-photo.jpg", { type: "image/jpeg" });
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/upload-avatar", { method: "POST", body });
      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload?.url) {
        setUploadError(payload?.error ?? t("uploadFailed"));
        return;
      }
      setVersion(Date.now());
      onUploaded(payload.url as string);
      setSelected(null);
    } catch {
      setUploadError(t("uploadFailed"));
    } finally {
      setIsUploading(false);
    }
  };

  const shownError = uploadError || error;
  const src = value ? (version ? `${value}${value.includes("?") ? "&" : "?"}t=${version}` : value) : null;

  return (
    <div className={cn("flex items-center gap-4", className)}>
      {/* First in DOM = visual right in RTL: the photo, then its label. */}
      <label
        htmlFor={inputId}
        className={cn(
          "relative flex size-[96px] shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-full border bg-muted text-[24px] font-medium text-muted-foreground",
          shownError ? "border-destructive" : "border-border-input",
          isUploading && "cursor-wait"
        )}
      >
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt={t("previewAlt")} className="size-full object-cover" />
        ) : (
          <span aria-hidden>{fallback || <Camera className="size-7" />}</span>
        )}
        {isUploading && (
          <span className="absolute inset-0 flex items-center justify-center bg-black/40">
            <Spinner size="sm" className="border-white/30 border-t-white" />
          </span>
        )}
      </label>

      <div className="flex min-w-0 flex-col items-start gap-1">
        <span className="text-[15px] font-medium text-foreground">
          {t("label")} <span className="text-destructive">*</span>
        </span>
        <span className="text-[13px] text-muted-foreground">{t("hint")}</span>
        <label
          htmlFor={inputId}
          className="cursor-pointer text-[14px] font-medium text-primary hover:underline"
        >
          {value ? t("replace") : t("upload")}
        </label>
        <input
          id={inputId}
          type="file"
          accept={ACCEPTED_TYPES.join(",")}
          className="sr-only"
          disabled={isUploading}
          aria-invalid={Boolean(shownError)}
          onChange={(e) => {
            const file = e.target.files?.[0];
            // Cleared so picking the same file again still fires a change.
            e.target.value = "";
            if (file) choose(file);
          }}
        />
        {shownError && (
          <span role="alert" className="text-[13px] text-destructive">
            {shownError}
          </span>
        )}
      </div>
      <Dialog open={Boolean(selected)} onOpenChange={(open) => { if (!open && !isUploading) setSelected(null); }}>
        <DialogContent className="sm:max-w-[520px]" style={{ animation: "none" }}>
          <DialogHeader><DialogTitle>{t("cropTitle")}</DialogTitle></DialogHeader>
          {selected && (
            <>
              <div className="relative h-[min(52dvh,400px)] min-h-[260px] w-full overflow-hidden bg-[#1b2725]">
                <Cropper
                  image={selected.url}
                  crop={crop}
                  zoom={zoom}
                  aspect={1}
                  cropShape="round"
                  // The photo fills the circle from the start, like WhatsApp's
                  // crop; with "contain" it opened small inside a black frame
                  // on phones (client notes 2026-10-25).
                  objectFit="cover"
                  onCropChange={setCrop}
                  onZoomChange={setZoom}
                  onCropComplete={(_, pixels) => setCropArea(pixels)}
                />
              </div>
              <label className="flex items-center gap-3 text-[14px]">
                <span className="shrink-0">{t("zoom")}</span>
                <input type="range" min="1" max="3" step="0.01" value={zoom} onChange={(e) => setZoom(Number(e.target.value))} className="w-full accent-primary" />
              </label>
              {uploadError && <p role="alert" className="text-[13px] text-destructive">{uploadError}</p>}
              <div className="flex gap-3">
                <Button type="button" className="flex-1" onClick={() => void upload()} disabled={!cropArea || isUploading}>
                  {isUploading ? <Spinner size="sm" /> : t("saveCrop")}
                </Button>
                <Button type="button" variant="secondary" onClick={() => setSelected(null)} disabled={isUploading}>{t("cancelCrop")}</Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
