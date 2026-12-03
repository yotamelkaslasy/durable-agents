import * as React from "react";
import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "../../lib/cn.ts";
import { Tooltip, TooltipContent, TooltipTrigger } from "@durable-agents/ui-primitives";
import clsx from "clsx";
import {
  persistSidebarOpen as persistSidebarOpenCookie,
  persistSidebarWidth as persistSidebarWidthCookie,
} from "./sidebar-first-paint.ts";
import styles from "./sidebar.module.css";

const SIDEBAR_OPEN_KEY = "da-sidebar-open";
const SIDEBAR_WIDTH_KEY = "da-sidebar-width";

function writeStored(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // The rail still moves this visit when storage refuses the write.
  }
}

const SIDEBAR_WIDTH = "280px";
const SIDEBAR_WIDTH_ICON = "3rem";
/** Collapsed column the frame reserves: the 3rem icon rail plus the inset
 *  variant's 1rem inline padding (sidebar.module.css `.gapFloating`). */
const SIDEBAR_WIDTH_COLLAPSED = "4rem";
const SIDEBAR_WIDTH_MIN = "264px";
const SIDEBAR_WIDTH_MAX = "420px";
const SIDEBAR_RESIZE_DRAG_THRESHOLD = 5;
const SIDEBAR_RESIZE_COLLAPSE_SLACK = 48;
const SIDEBAR_KEYBOARD_SHORTCUT = "b";

type SidebarWidthUnit = "rem" | "px";

function parseSidebarWidth(
  width: string | null | undefined,
): { px: number; unit: SidebarWidthUnit } | null {
  if (!width) return null;
  const match = width.trim().match(/^(\d+(?:\.\d+)?)(rem|px)$/);
  if (!match) return null;
  const value = Number.parseFloat(match[1] ?? "");
  if (!Number.isFinite(value) || value <= 0) return null;
  const unit = match[2] as SidebarWidthUnit;
  return { px: unit === "rem" ? value * 16 : value, unit };
}

function formatSidebarWidth(px: number, unit: SidebarWidthUnit) {
  if (unit === "px") return `${Math.round(px)}px`;
  return `${Math.round((px / 16) * 10) / 10}rem`;
}

/** Clamp a stored width into the frame's contract range, in px. */
function clampSidebarWidth(width: string | null | undefined, fallback = SIDEBAR_WIDTH) {
  const parsed = parseSidebarWidth(width) ??
    parseSidebarWidth(fallback) ?? { px: 280, unit: "px" as const };
  const min = parseSidebarWidth(SIDEBAR_WIDTH_MIN)?.px ?? 264;
  const max = parseSidebarWidth(SIDEBAR_WIDTH_MAX)?.px ?? 420;
  return formatSidebarWidth(Math.max(min, Math.min(max, parsed.px)), "px");
}

/** The open state: what the rail's readers need, and it changes only on a toggle. */
type SidebarStateProps = {
  state: "expanded" | "collapsed";
  open: boolean;
  setOpen: (open: boolean) => void;
  toggleSidebar: () => void;
};

/**
 * The rail's geometry: it changes on every pointer move of a drag, so it is a context of its
 * own. Folding the width into the open-state context re-rendered every reader of that state —
 * the whole session tree — once per drag frame.
 */
type SidebarRailProps = {
  width: string;
  setWidth: (width: string) => void;
  isDraggingRail: boolean;
  setIsDraggingRail: (dragging: boolean) => void;
  wrapperRef: React.RefObject<HTMLDivElement | null>;
};

const SidebarStateContext = React.createContext<SidebarStateProps | null>(null);
const SidebarRailContext = React.createContext<SidebarRailProps | null>(null);

function useSidebar() {
  const context = React.useContext(SidebarStateContext);
  if (!context) {
    throw new Error("useSidebar must be used within a SidebarProvider.");
  }

  return context;
}

function useSidebarRail() {
  const context = React.useContext(SidebarRailContext);
  if (!context) {
    throw new Error("useSidebarRail must be used within a SidebarProvider.");
  }

  return context;
}

function SidebarProvider({
  defaultOpen = true,
  open: openProp,
  onOpenChange: setOpenProp,
  defaultWidth = SIDEBAR_WIDTH,
  width: widthProp,
  onWidthChange,
  onDraggingChange,
  className,
  style,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  defaultWidth?: string;
  width?: string;
  onWidthChange?: (width: string) => void;
  onDraggingChange?: (dragging: boolean) => void;
}) {
  const [widthState, setWidthState] = React.useState(() => clampSidebarWidth(defaultWidth));
  const [draggingState, setDraggingState] = React.useState(false);
  const wrapperRef = React.useRef<HTMLDivElement>(null);

  // The frame owns the resolved track width, so a controlled provider reports
  // every drag frame upward instead of owning a width of its own.
  const width = widthProp ?? widthState;
  const setWidth = React.useCallback(
    (next: string) => {
      if (onWidthChange) onWidthChange(next);
      else setWidthState(next);
    },
    [onWidthChange],
  );
  const setIsDraggingRail = React.useCallback(
    (dragging: boolean) => {
      setDraggingState(dragging);
      onDraggingChange?.(dragging);
    },
    [onDraggingChange],
  );
  const isDraggingRail = draggingState;

  const [_open, _setOpen] = React.useState(defaultOpen);
  const open = openProp ?? _open;
  const setOpen = React.useCallback(
    (value: boolean | ((value: boolean) => boolean)) => {
      const openState = typeof value === "function" ? value(open) : value;
      if (setOpenProp) {
        setOpenProp(openState);
      } else {
        _setOpen(openState);
      }

      writeStored(SIDEBAR_OPEN_KEY, String(openState));
      // The server cannot read localStorage; the cookie mirrors the same state for the first paint.
      persistSidebarOpenCookie(openState);
    },
    [setOpenProp, open],
  );

  const toggleSidebar = React.useCallback(() => setOpen((open) => !open), [setOpen]);

  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === SIDEBAR_KEYBOARD_SHORTCUT && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        toggleSidebar();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [toggleSidebar]);

  const state = open ? "expanded" : "collapsed";

  const stateValue = React.useMemo<SidebarStateProps>(
    () => ({ state, open, setOpen, toggleSidebar }),
    [state, open, setOpen, toggleSidebar],
  );
  const railValue = React.useMemo<SidebarRailProps>(
    () => ({ width, setWidth, isDraggingRail, setIsDraggingRail, wrapperRef }),
    [width, setWidth, isDraggingRail, setIsDraggingRail],
  );

  return (
    <SidebarStateContext.Provider value={stateValue}>
      <SidebarRailContext.Provider value={railValue}>
        <div
          data-slot="sidebar-wrapper"
          data-dragging={isDraggingRail || undefined}
          style={
            {
              "--sidebar-width-icon": SIDEBAR_WIDTH_ICON,
              ...style,
              "--sidebar-width": width,
            } as React.CSSProperties
          }
          className={cn(clsx(styles.groupSidebarWrapper, "group/sidebar-wrapper"), className)}
          {...props}
          ref={wrapperRef}
        >
          {children}
        </div>
      </SidebarRailContext.Provider>
    </SidebarStateContext.Provider>
  );
}

function Sidebar({
  side = "left",
  variant = "sidebar",
  collapsible = "offcanvas",
  className,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  side?: "left" | "right";
  variant?: "sidebar" | "floating" | "inset";
  collapsible?: "offcanvas" | "icon" | "none";
}) {
  const { state } = useSidebar();

  if (collapsible === "none") {
    return (
      <div data-slot="sidebar" className={cn(styles.sidebarRoot, className)} {...props}>
        {children}
      </div>
    );
  }

  return (
    <div
      className={clsx(styles.groupPeerSidebar, "group peer")}
      data-state={state}
      data-collapsible={state === "collapsed" ? collapsible : ""}
      data-variant={variant}
      data-side={side}
      data-slot="sidebar"
    >
      {/* This is what handles the sidebar gap on desktop */}
      <div
        data-slot="sidebar-gap"
        className={cn(
          styles.relativeSidebarWidth,
          styles.gapOffcanvas,
          styles.rotate,
          variant === "floating" || variant === "inset"
            ? styles.gapFloating
            : styles.sidebarWidthIcon,
        )}
      />
      <div
        data-slot="sidebar-container"
        data-side={side}
        className={cn(
          styles.fixedRail,
          variant === "floating" || variant === "inset"
            ? styles.containerFloating
            : styles.containerIcon,
          className,
        )}
        {...props}
      >
        <div data-sidebar="sidebar" data-slot="sidebar-inner" className={styles.sidebarInner}>
          {children}
        </div>
      </div>
    </div>
  );
}

function persistSidebarWidth(width: string) {
  writeStored(SIDEBAR_WIDTH_KEY, width);
  // The cookie is the server-readable mirror of the same width, in whole px.
  const px = parseSidebarWidth(width)?.px;
  if (px !== undefined) persistSidebarWidthCookie(px);
}

function setPointerCaptureSafe(target: HTMLElement, pointerId: number) {
  if (typeof target.setPointerCapture !== "function") return;
  try {
    target.setPointerCapture(pointerId);
  } catch {}
}

function releasePointerCaptureSafe(target: HTMLElement, pointerId: number) {
  if (typeof target.releasePointerCapture !== "function") return;
  if (typeof target.hasPointerCapture === "function" && !target.hasPointerCapture(pointerId))
    return;
  try {
    target.releasePointerCapture(pointerId);
  } catch {}
}

function SidebarRail({
  className,
  enableDrag = true,
  ...props
}: React.ComponentProps<"button"> & {
  enableDrag?: boolean;
}) {
  const { toggleSidebar, state } = useSidebar();
  const { width, setWidth, setIsDraggingRail } = useSidebarRail();
  const dragRef = React.useRef<{
    pointerId: number | null;
    startX: number;
    startWidthPx: number;
    dragging: boolean;
    collapsed: boolean;
    side: "left" | "right";
    lastWidth: string;
    previousBodyCursor: string;
    previousBodyUserSelect: string;
  }>({
    pointerId: null,
    startX: 0,
    startWidthPx: 0,
    dragging: false,
    collapsed: false,
    side: "left",
    lastWidth: width,
    previousBodyCursor: "",
    previousBodyUserSelect: "",
  });

  const restoreBody = React.useCallback(() => {
    document.body.style.cursor = dragRef.current.previousBodyCursor;
    document.body.style.userSelect = dragRef.current.previousBodyUserSelect;
  }, []);

  const finishInteraction = React.useCallback(
    (target: HTMLButtonElement, pointerId: number, shouldToggle: boolean) => {
      const drag = dragRef.current;
      if (drag.pointerId !== pointerId) return;

      releasePointerCaptureSafe(target, pointerId);
      drag.pointerId = null;

      if (drag.dragging) {
        setWidth(drag.lastWidth);
        persistSidebarWidth(drag.lastWidth);
        setIsDraggingRail(false);
        restoreBody();
        drag.dragging = false;
        return;
      }

      if (shouldToggle) toggleSidebar();
    },
    [restoreBody, setIsDraggingRail, setWidth, toggleSidebar],
  );

  React.useEffect(
    () => () => {
      if (dragRef.current.dragging) restoreBody();
    },
    [restoreBody],
  );

  return (
    <button
      data-sidebar="rail"
      data-slot="sidebar-rail"
      aria-label="Resize Sidebar"
      tabIndex={-1}
      title="Drag to resize, click to toggle"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        const side =
          event.currentTarget.closest("[data-side]")?.getAttribute("data-side") === "right"
            ? "right"
            : "left";
        dragRef.current = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startWidthPx: state === "collapsed" ? 0 : (parseSidebarWidth(width)?.px ?? 256),
          dragging: false,
          collapsed: state === "collapsed",
          side,
          lastWidth: width,
          previousBodyCursor: document.body.style.cursor,
          previousBodyUserSelect: document.body.style.userSelect,
        };
        setPointerCaptureSafe(event.currentTarget, event.pointerId);
        event.preventDefault();
      }}
      onPointerMove={(event) => {
        const drag = dragRef.current;
        if (drag.pointerId !== event.pointerId || !enableDrag) return;

        const deltaX = event.clientX - drag.startX;
        if (!drag.dragging && Math.abs(deltaX) < SIDEBAR_RESIZE_DRAG_THRESHOLD) return;

        const signedDelta = drag.side === "right" ? -deltaX : deltaX;
        const rawWidth = drag.startWidthPx + signedDelta;
        const minPx = parseSidebarWidth(SIDEBAR_WIDTH_MIN)?.px ?? 224;
        const maxPx = parseSidebarWidth(SIDEBAR_WIDTH_MAX)?.px ?? 420;

        const startedDragging = !drag.dragging;
        if (startedDragging) {
          drag.dragging = true;
          setIsDraggingRail(true);
          document.body.style.cursor = "col-resize";
          document.body.style.userSelect = "none";
        }

        if (!drag.collapsed && rawWidth < minPx - SIDEBAR_RESIZE_COLLAPSE_SLACK) {
          toggleSidebar();
          drag.collapsed = true;
          drag.startWidthPx = 0;
          drag.startX = event.clientX;
          return;
        }

        if (drag.collapsed && rawWidth > SIDEBAR_RESIZE_COLLAPSE_SLACK) {
          toggleSidebar();
          drag.collapsed = false;
          drag.startWidthPx = minPx;
          drag.startX = event.clientX;
        }

        if (drag.collapsed) return;

        const nextWidth = formatSidebarWidth(Math.max(minPx, Math.min(maxPx, rawWidth)), "px");
        drag.lastWidth = nextWidth;
        setWidth(nextWidth);
      }}
      onPointerUp={(event) => finishInteraction(event.currentTarget, event.pointerId, true)}
      onPointerCancel={(event) => finishInteraction(event.currentTarget, event.pointerId, false)}
      onLostPointerCapture={(event) =>
        finishInteraction(event.currentTarget, event.pointerId, false)
      }
      className={cn(
        styles.sidebarResizeEdge,
        styles.resizeHandle,
        styles.cursorEResize,
        styles.railOffcanvas,
        styles.right,
        styles.left,
        className,
      )}
      {...props}
    />
  );
}

function SidebarInset({ className, ...props }: React.ComponentProps<"main">) {
  return (
    <main data-slot="sidebar-inset" className={cn(styles.contentArea, className)} {...props} />
  );
}

function SidebarHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-header"
      data-sidebar="header"
      className={cn(styles.sidebarSection, className)}
      {...props}
    />
  );
}

function SidebarFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-footer"
      data-sidebar="footer"
      className={cn(styles.sidebarSection, className)}
      {...props}
    />
  );
}

function SidebarContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-content"
      data-sidebar="content"
      className={cn(styles.scrollerFlex, className)}
      {...props}
    />
  );
}

function SidebarGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-group"
      data-sidebar="group"
      className={cn(styles.sidebarGroup, className)}
      {...props}
    />
  );
}

function SidebarGroupLabel({
  className,
  render,
  ...props
}: useRender.ComponentProps<"div"> & React.ComponentProps<"div">) {
  return useRender({
    defaultTagName: "div",
    props: mergeProps<"div">(
      {
        className: cn(styles.sidebarGroupTrigger, className),
      },
      props,
    ),
    render,
    state: {
      slot: "sidebar-group-label",
      sidebar: "group-label",
    },
  });
}

function SidebarMenu({ className, ...props }: React.ComponentProps<"ul">) {
  return (
    <ul
      data-slot="sidebar-menu"
      data-sidebar="menu"
      className={cn(styles.menuList, className)}
      {...props}
    />
  );
}

function SidebarMenuItem({ className, ...props }: React.ComponentProps<"li">) {
  return (
    <li
      data-slot="sidebar-menu-item"
      data-sidebar="menu-item"
      className={cn(clsx(styles.groupMenuItem, "group/menu-item"), className)}
      {...props}
    />
  );
}

const sidebarMenuButtonVariants = cva(
  clsx(styles.menuButton, "peer/menu-button group/menu-button"),
  {
    variants: {
      variant: {
        default: styles.accentHover,
        outline: styles.outlineVariant,
      },
      size: {
        default: styles.sizeDefault,
        sm: styles.menuButtonSm,
        lg: styles.menuButtonLg,
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

function SidebarMenuButton({
  render,
  isActive = false,
  variant = "default",
  size = "default",
  tooltip,
  className,
  ...props
}: useRender.ComponentProps<"button"> &
  React.ComponentProps<"button"> & {
    isActive?: boolean;
    tooltip?: string | React.ComponentProps<typeof TooltipContent>;
  } & VariantProps<typeof sidebarMenuButtonVariants>) {
  const { state } = useSidebar();
  const comp = useRender({
    defaultTagName: "button",
    props: mergeProps<"button">(
      {
        className: cn(sidebarMenuButtonVariants({ variant, size }), className),
      },
      props,
    ),
    render: !tooltip ? (
      render
    ) : render ? (
      <TooltipTrigger render={render} />
    ) : (
      (props) => <TooltipTrigger {...props} />
    ),
    state: {
      slot: "sidebar-menu-button",
      sidebar: "menu-button",
      size,
      active: isActive,
    },
  });

  if (!tooltip) {
    return comp;
  }

  if (typeof tooltip === "string") {
    tooltip = {
      children: tooltip,
    };
  }

  return (
    <Tooltip>
      {comp}
      <TooltipContent side="right" align="center" hidden={state !== "collapsed"} {...tooltip} />
    </Tooltip>
  );
}

function SidebarMenuSub({ className, ...props }: React.ComponentProps<"ul">) {
  return (
    <ul
      data-slot="sidebar-menu-sub"
      data-sidebar="menu-sub"
      className={cn(styles.sidebarMenuSub, className)}
      {...props}
    />
  );
}

function SidebarMenuSubItem({ className, ...props }: React.ComponentProps<"li">) {
  return (
    <li
      data-slot="sidebar-menu-sub-item"
      data-sidebar="menu-sub-item"
      className={cn(clsx(styles.groupMenuSub, "group/menu-sub-item"), className)}
      {...props}
    />
  );
}

function SidebarMenuSubButton({
  render,
  size = "md",
  isActive = false,
  className,
  ...props
}: useRender.ComponentProps<"a"> &
  React.ComponentProps<"a"> & {
    size?: "sm" | "md";
    isActive?: boolean;
  }) {
  return useRender({
    defaultTagName: "a",
    props: mergeProps<"a">(
      {
        className: cn(styles.sidebarMenuButton, className),
      },
      props,
    ),
    render,
    state: {
      slot: "sidebar-menu-sub-button",
      sidebar: "menu-sub-button",
      size,
      active: isActive,
    },
  });
}

export {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  SidebarRail,
  clampSidebarWidth,
  parseSidebarWidth,
  useSidebar,
  SIDEBAR_WIDTH_COLLAPSED,
};
