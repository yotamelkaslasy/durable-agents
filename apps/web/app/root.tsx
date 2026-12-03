import {
  isRouteErrorResponse,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  useLoaderData,
  type LoaderFunctionArgs,
} from "react-router";
import { useEffect, useSyncExternalStore } from "react";
import { Toaster } from "sonner";

import { TooltipProvider } from "@durable-agents/ui-primitives";
import {
  DA_DARK_THEME_ATTRIBUTE,
  DA_GLASS_ATTRIBUTE,
  DA_THEME_ATTRIBUTE,
  resolveThemeId,
  themeMode,
} from "@durable-agents/ui-theme";
import "@durable-agents/ui-theme/index.css";

import { ClientProvider } from "./client.tsx";
import styles from "./root.module.css";
import "./style.css";
import {
  chatWidthFirstPaintFromCookieHeader,
  clampStoredWidth,
  persistChatWidthFirstPaint,
  readChatWidthFirstPaint,
  readChatWidthPreference,
  subscribeChatWidth,
} from "@durable-agents/client-chat";
import {
  persistThemeFirstPaint,
  readDevicePixelRatio,
  readGlassPreference,
  readSystemDark,
  readThemeFirstPaint,
  readThemePreference,
  subscribeDevicePixelRatio,
  subscribeGlass,
  subscribeSystemDark,
  subscribeTheme,
  themeFirstPaintFromCookieHeader,
  type ThemeFirstPaint,
} from "./theme.ts";

export const meta = () => [{ title: "Durable agents" }];

/**
 * What the document shell must know before the client can read storage: the theme's
 * first paint and the saved content width. Both are cookie mirrors — React renders the
 * resolved values on `<html>` and stays the shell's only writer (decision D1, 2026-10-25:
 * there is no pre-hydration script for the width either).
 */
export interface RootFirstPaint extends ThemeFirstPaint {
  /** The stored content width in px, or null for the default column. */
  readonly contentWidth: number | null;
}

export function loader({ request }: LoaderFunctionArgs): RootFirstPaint {
  if (typeof document === "undefined") {
    const cookie = request.headers.get("Cookie");
    return {
      ...themeFirstPaintFromCookieHeader(cookie),
      contentWidth: chatWidthFirstPaintFromCookieHeader(cookie),
    };
  }
  // A client navigation cannot read the forbidden `Cookie` request header; the
  // document's own cookie jar is the same jar the shell mirrors into.
  return { ...readThemeFirstPaint(), contentWidth: readChatWidthFirstPaint() };
}

/**
 * Sonner resolves `system` itself; a palette id pins the mode, and it must not read
 * `matchMedia` during SSR.
 */
function ThemedToaster() {
  const preference = useSyncExternalStore(
    subscribeTheme,
    readThemePreference,
    () => "system" as const,
  );
  return (
    <Toaster
      richColors
      position="top-center"
      theme={preference === "system" ? "system" : themeMode(preference, false)}
      closeButton
    />
  );
}

export function Layout({ children }: { children: React.ReactNode }) {
  const firstPaint = useLoaderData<typeof loader>();
  // The server snapshots are the loader's serialized hint, so the server HTML and the
  // hydration render agree. After hydration the stores take over; a stored preference
  // the mirror has not caught up with repaints as an ordinary update, not a mismatch.
  const themePreference = useSyncExternalStore(
    subscribeTheme,
    readThemePreference,
    () => firstPaint.theme,
  );
  const glassPreference = useSyncExternalStore(
    subscribeGlass,
    readGlassPreference,
    () => firstPaint.glass,
  );
  const contentWidth = useSyncExternalStore(
    subscribeChatWidth,
    readChatWidthPreference,
    () => firstPaint.contentWidth,
  );
  const systemDark = useSyncExternalStore(
    subscribeSystemDark,
    readSystemDark,
    () => firstPaint.theme === "catppuccin-frappe",
  );
  const devicePixelRatio = useSyncExternalStore(
    subscribeDevicePixelRatio,
    readDevicePixelRatio,
    () => 1,
  );

  const mode = themeMode(themePreference, systemDark);
  const theme = resolveThemeId(themePreference, systemDark);

  // Mirror the resolved paint for the next reload's server render. Cookie writes are
  // an external-system sync: they never touch the document React owns.
  useEffect(() => {
    persistThemeFirstPaint({ theme, glass: glassPreference });
  }, [theme, glassPreference]);

  // The width mirror has the same shape: the loader cookie is the server snapshot, the
  // `localStorage` record is the client authority, and a commit or reset repaints the
  // attribute through React. The shell renders the variable; a pre-hydration script
  // would be a second writer of this same `style` attribute (the defect D1 removed).
  useEffect(() => {
    persistChatWidthFirstPaint(contentWidth);
  }, [contentWidth]);

  const style = {
    colorScheme: mode,
    "--da-dpr": `${devicePixelRatio}`,
    ...(contentWidth === null
      ? {}
      : { "--chat-user-width": `${clampStoredWidth(contentWidth)}px` }),
  } as React.CSSProperties;

  const themeAttributes = {
    [DA_THEME_ATTRIBUTE]: theme,
    [DA_DARK_THEME_ATTRIBUTE]: mode === "dark" ? "" : undefined,
    [DA_GLASS_ATTRIBUTE]: glassPreference ? "" : undefined,
    style,
  };

  return (
    <html lang="en" {...themeAttributes}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <Meta />
        <Links />
      </head>
      <body>
        {children}
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  return (
    <TooltipProvider>
      <ClientProvider>
        <Outlet />
        <ThemedToaster />
      </ClientProvider>
    </TooltipProvider>
  );
}

export function ErrorBoundary({ error }: { error: unknown }) {
  let message = "Oops!";
  let details = "An unexpected error occurred.";
  let stack: string | undefined;

  if (isRouteErrorResponse(error)) {
    message = error.status === 404 ? "404" : "Error";
    details =
      error.status === 404 ? "The requested page could not be found." : error.statusText || details;
  } else if (import.meta.env.DEV && error instanceof Error) {
    details = error.message;
    stack = error.stack;
  }

  return (
    <main className={styles.errorPage}>
      <h1 className={styles.heading}>{message}</h1>
      <p className={styles.details}>{details}</p>
      {stack ? (
        <pre className={styles.stack}>
          <code>{stack}</code>
        </pre>
      ) : null}
    </main>
  );
}
