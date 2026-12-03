import { useState } from "react";
import {
  AttachmentRail,
  IconCloseMedium,
  IconDeliverDocRegular,
  IconImageRegular,
} from "@durable-agents/ui-primitives";

import { cn } from "../lib/cn.ts";
import { fileExtension, formatFileSize } from "../composer/chat-attachments.ts";
import type { ChatAttachment } from "../composer/chat-attachments.ts";
import { ChatImageLightbox } from "./chat-image-lightbox.tsx";
import styles from "./chat-attachment-rail.module.css";

/** Upload display state a carrier may report (upstream FileCard.tsx:18-19). ATTACH-1 is
    cancelled, so no DC carrier reports one today and `ready` is the default. */
type ChatAttachmentUploadState = "uploading" | "ready" | "error";

type ChatAttachmentRailProps = {
  attachments: ChatAttachment[];
  onRemove?: (id: string) => void;
  disabled?: boolean;
  uploadState?: ChatAttachmentUploadState;
  progress?: number;
};

function attachmentMeta(file: ChatAttachment): string {
  const size = file.size === undefined ? "" : formatFileSize(file.size);
  return [fileExtension(file.name), size].filter((part) => part !== "").join(" · ");
}

function RemoveControl({
  file,
  onRemove,
  disabled,
}: {
  file: ChatAttachment;
  onRemove?: ((id: string) => void) | undefined;
  disabled?: boolean | undefined;
}) {
  if (!onRemove || disabled) return null;
  return (
    <button
      type="button"
      className={styles.remove}
      onClick={() => onRemove(file.id)}
      aria-label={`Remove ${file.name}`}
    >
      <IconCloseMedium className={styles.removeGlyph} />
    </button>
  );
}

function ImageItem({
  file,
  onRemove,
  disabled,
}: {
  file: ChatAttachment;
  onRemove?: ((id: string) => void) | undefined;
  disabled?: boolean | undefined;
}) {
  const [open, setOpen] = useState(false);
  const dataUrl = file.dataUrl ?? "";
  return (
    <div className={styles.imageItem} data-attachment-kind="image" title={file.name}>
      <button
        type="button"
        className={styles.imageButton}
        aria-label={`View ${file.name} full size`}
        onClick={() => setOpen(true)}
      >
        <img src={dataUrl} alt="" className={styles.imageThumb} />
      </button>
      <RemoveControl file={file} onRemove={onRemove} disabled={disabled} />
      {open ? (
        <ChatImageLightbox src={dataUrl} alt={file.name} open onClose={() => setOpen(false)} />
      ) : null}
    </div>
  );
}

function FileItem({
  file,
  onRemove,
  disabled,
  uploadState,
  progress,
}: {
  file: ChatAttachment;
  onRemove?: ((id: string) => void) | undefined;
  disabled?: boolean | undefined;
  uploadState: ChatAttachmentUploadState;
  progress?: number | undefined;
}) {
  const meta =
    uploadState === "uploading"
      ? "Uploading…"
      : uploadState === "error"
        ? "Upload failed"
        : attachmentMeta(file);
  return (
    <div
      className={styles.card}
      data-attachment-kind="file"
      data-upload-state={uploadState}
      title={file.name}
    >
      <span className={styles.glyphBox} aria-hidden="true">
        {file.kind === "image" ? (
          <IconImageRegular className={styles.glyph} />
        ) : (
          <IconDeliverDocRegular className={styles.glyph} />
        )}
      </span>
      <span className={styles.body}>
        <span className={styles.name}>{file.name}</span>
        <span className={cn(styles.meta, uploadState === "error" && styles.metaFailed)}>
          {meta}
        </span>
      </span>
      {uploadState === "uploading" ? (
        <span className={styles.progressTrack} aria-hidden="true">
          <span
            className={styles.progressBar}
            style={
              progress === undefined
                ? undefined
                : { width: `${String(Math.min(1, Math.max(0, progress)) * 100)}%` }
            }
          />
        </span>
      ) : null}
      <RemoveControl file={file} onRemove={onRemove} disabled={disabled} />
    </div>
  );
}

export function ChatAttachmentRail({
  attachments,
  onRemove,
  disabled,
  uploadState = "ready",
  progress,
}: ChatAttachmentRailProps) {
  if (attachments.length === 0) return null;

  return (
    <AttachmentRail
      items={attachments}
      labels={{
        group: "Attachments",
        scrollLeft: "Scroll attachments left",
        scrollRight: "Scroll attachments right",
      }}
      renderItem={(file) =>
        file.kind === "image" && file.dataUrl ? (
          <ImageItem file={file} onRemove={onRemove} disabled={disabled} />
        ) : (
          <FileItem
            file={file}
            onRemove={onRemove}
            disabled={disabled}
            uploadState={uploadState}
            progress={progress}
          />
        )
      }
    />
  );
}
