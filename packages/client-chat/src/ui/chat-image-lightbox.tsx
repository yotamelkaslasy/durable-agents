import { useCallback, useState } from "react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { IconCloseMedium, IconDownloadRegular } from "@durable-agents/ui-primitives";
import clsx from "clsx";

import { cn } from "../lib/cn.ts";
import styles from "./chat-image-lightbox.module.css";

type ChatImageLightboxProps = {
  src: string;
  alt?: string | undefined;
  thumbnail?: boolean;
  className?: string | undefined;
  /** Hosted by a gallery frame: no trigger button renders and the caller owns `open`. */
  open?: boolean;
  onClose?: () => void;
};

export function ChatImageLightbox({
  src,
  alt = "Attached image",
  thumbnail = true,
  className,
  open: hostedOpen,
  onClose,
}: ChatImageLightboxProps) {
  const [unhostedOpen, setUnhostedOpen] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const hosted = hostedOpen !== undefined;
  const open = hosted ? hostedOpen : unhostedOpen;

  const close = useCallback(() => {
    if (hosted) onClose?.();
    else setUnhostedOpen(false);
  }, [hosted, onClose]);

  const handleDownload = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      setDownloading(true);
      void (async () => {
        let objectUrl: string | null = null;
        try {
          const response = await fetch(src);
          const blob = await response.blob();
          objectUrl = URL.createObjectURL(blob);
          const anchor = document.createElement("a");
          anchor.href = objectUrl;
          anchor.download = alt || "image";
          document.body.appendChild(anchor);
          anchor.click();
          document.body.removeChild(anchor);
        } catch {
          const w = window.open(src, "_blank");
          if (w === null) {
            const anchor = document.createElement("a");
            anchor.href = src;
            anchor.target = "_blank";
            anchor.rel = "noopener noreferrer";
            document.body.appendChild(anchor);
            anchor.click();
            document.body.removeChild(anchor);
          }
        } finally {
          if (objectUrl !== null) URL.revokeObjectURL(objectUrl);
          setDownloading(false);
        }
      })();
    },
    [src, alt],
  );

  return (
    <>
      {hosted ? null : (
        <button
          type="button"
          className={cn(
            clsx(styles.groupImageRelative, "group/image"),
            thumbnail ? styles.thumbnail : styles.expandedFrame,
            className,
          )}
          onClick={() => setUnhostedOpen(true)}
          aria-label={`View ${alt || "image"} full size`}
        >
          <img
            src={src}
            alt={alt || ""}
            className={thumbnail ? styles.objectCover : styles.expandedImage}
            loading="lazy"
          />
          <span className={styles.expandHint}>Click to expand</span>
        </button>
      )}

      <DialogPrimitive.Root
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) close();
        }}
      >
        <DialogPrimitive.Portal>
          <DialogPrimitive.Popup className={styles.lightbox} onClick={close}>
            <DialogPrimitive.Title className="daSrOnly">
              {alt || "Image viewer"}
            </DialogPrimitive.Title>
            <DialogPrimitive.Description className="daSrOnly">
              Full-size image viewer.
            </DialogPrimitive.Description>
            <button type="button" className={styles.closeButton} onClick={close} aria-label="Close">
              <IconCloseMedium className={styles.closeIcon} />
            </button>
            <button
              type="button"
              className={styles.downloadButton}
              onClick={handleDownload}
              disabled={downloading}
              aria-label="Download image"
            >
              <IconDownloadRegular className={styles.downloadIcon} />
              {downloading ? "Downloading…" : "Download"}
            </button>
            <img
              src={src}
              alt={alt || ""}
              className={styles.lightboxImage}
              onClick={(e) => e.stopPropagation()}
            />
          </DialogPrimitive.Popup>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </>
  );
}
