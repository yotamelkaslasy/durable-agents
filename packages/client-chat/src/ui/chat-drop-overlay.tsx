import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IconUploadRegular } from "@durable-agents/ui-primitives";

import {
  ATTACHMENT_MAX_FILES,
  ATTACHMENT_MAX_IMAGE_BYTES,
  ATTACHMENT_MAX_IMAGE_EDGE,
  ATTACHMENT_MAX_TEXT_BYTES,
  ATTACHMENT_MAX_TOTAL_BYTES,
  formatFileSize,
} from "../composer/chat-attachments.ts";
import styles from "./chat-drop-overlay.module.css";

const DROP_TARGET = "[data-composer-surface]";

const DROP_LIMITS_TEXT = `Up to ${ATTACHMENT_MAX_FILES} files · images ≤ ${formatFileSize(ATTACHMENT_MAX_IMAGE_BYTES)} and ≤ ${ATTACHMENT_MAX_IMAGE_EDGE} px each (${formatFileSize(ATTACHMENT_MAX_TOTAL_BYTES)} total) · text ≤ ${formatFileSize(ATTACHMENT_MAX_TEXT_BYTES)}`;

type DropAcceptance = { ok: true } | { ok: false; reason: string };

/** Why a drop never reached intake: the owner refused it, or it held a directory. */
type DropRejection = "blocked" | "directory";

export type ChatDropOverlayProps = {
  onFiles: (files: FileList) => void;
  canAccept?: DropAcceptance;
  onRejected?: (files: FileList, reason: DropRejection) => void;
};

type ComposerRect = { top: number; left: number; width: number; height: number };

/** The `File` a directory drop yields is indistinguishable from an empty file, so the
    entry API is the only source of that fact; a browser without it reports none. */
function droppedDirectories(dataTransfer: DataTransfer, files: readonly File[]): ReadonlySet<File> {
  const directories = new Set<File>();
  let fileIndex = 0;
  for (const item of dataTransfer.items ?? []) {
    if (item.kind !== "file") continue;
    const file = files[fileIndex++];
    if (typeof item.webkitGetAsEntry !== "function") continue;
    if (item.webkitGetAsEntry()?.isDirectory !== true) continue;
    if (file !== undefined) directories.add(file);
  }
  return directories;
}

function measureComposer(): ComposerRect | null {
  const target = document.querySelector(DROP_TARGET);
  if (!(target instanceof HTMLElement)) return null;
  const box = target.getBoundingClientRect();
  return { top: box.top, left: box.left, width: box.width, height: box.height };
}

export function ChatDropOverlay({
  onFiles,
  canAccept = { ok: true },
  onRejected,
}: ChatDropOverlayProps) {
  const [active, setActive] = useState(false);
  const [target, setTarget] = useState<ComposerRect | null>(null);
  const dragDepth = useRef(0);
  const intake = useRef(onFiles);
  const acceptance = useRef(canAccept);
  const rejected = useRef(onRejected);
  useEffect(() => {
    intake.current = onFiles;
    acceptance.current = canAccept;
    rejected.current = onRejected;
  }, [onFiles, canAccept, onRejected]);

  useEffect(() => {
    const reset = () => {
      dragDepth.current = 0;
      setActive(false);
    };
    const fileTransfer = (event: DragEvent): DataTransfer | null => {
      const transfer = event.dataTransfer;
      return transfer && transfer.types.includes("Files") ? transfer : null;
    };
    const overComposer = (event: DragEvent): boolean => {
      const target = event.target;
      return target instanceof Element && target.closest(DROP_TARGET) !== null;
    };
    const onDragEnter = (event: DragEvent) => {
      if (!fileTransfer(event)) return;
      event.preventDefault();
      dragDepth.current += 1;
      setActive(true);
    };
    const onDragOver = (event: DragEvent) => {
      const transfer = fileTransfer(event);
      if (!transfer) return;
      event.preventDefault();
      transfer.dropEffect = acceptance.current.ok && overComposer(event) ? "copy" : "none";
    };
    const onDragLeave = (event: DragEvent) => {
      if (!fileTransfer(event)) return;
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setActive(false);
      const leftViewport =
        event.clientX <= 0 ||
        event.clientY <= 0 ||
        event.clientX >= window.innerWidth ||
        event.clientY >= window.innerHeight;
      if (
        (event.target === document.documentElement || event.target === document.body) &&
        leftViewport
      )
        reset();
    };
    const onDrop = (event: DragEvent) => {
      const transfer = fileTransfer(event);
      if (!transfer) return;
      event.preventDefault();
      const accepted = overComposer(event);
      const files = transfer.files;
      const directories = droppedDirectories(transfer, [...files]);
      reset();
      if (!accepted) return;
      if (!acceptance.current.ok) {
        rejected.current?.(files, "blocked");
        return;
      }
      // One directory refuses the batch: intake has no per-file refusal, and the empty
      // File a directory yields would otherwise be read as an empty document.
      if (directories.size > 0) {
        rejected.current?.(files, "directory");
        return;
      }
      intake.current(files);
    };
    const onDragEnd = () => reset();

    document.addEventListener("dragenter", onDragEnter);
    document.addEventListener("dragover", onDragOver);
    document.addEventListener("dragleave", onDragLeave);
    document.addEventListener("drop", onDrop);
    window.addEventListener("dragend", onDragEnd);
    return () => {
      document.removeEventListener("dragenter", onDragEnter);
      document.removeEventListener("dragover", onDragOver);
      document.removeEventListener("dragleave", onDragLeave);
      document.removeEventListener("drop", onDrop);
      window.removeEventListener("dragend", onDragEnd);
    };
  }, []);

  useEffect(() => {
    if (!active) return;
    const measure = () => setTarget(measureComposer());
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [active]);

  if (!active) return null;

  return createPortal(
    <div data-chat-drop-overlay="" className={styles.overlay} role="status">
      {target ? (
        <div
          data-chat-drop-target=""
          aria-hidden="true"
          className={styles.spotlight}
          style={{ top: target.top, left: target.left, width: target.width, height: target.height }}
        />
      ) : (
        <div aria-hidden="true" className={styles.scrim} />
      )}
      <div className={styles.card}>
        <span className={styles.glyphBox} aria-hidden="true">
          <IconUploadRegular className={styles.glyph} />
        </span>
        <p className={styles.title}>
          {canAccept.ok ? "Drop files onto the composer" : canAccept.reason}
        </p>
        {canAccept.ok ? <p className={styles.limits}>{DROP_LIMITS_TEXT}</p> : null}
      </div>
    </div>,
    document.body,
  );
}
