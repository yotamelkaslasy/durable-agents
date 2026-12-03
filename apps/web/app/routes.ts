import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("./routes/home.tsx"),
  route("dashboard", "./routes/dashboard/route.tsx", [
    index("./routes/dashboard/index.tsx"),
    route("chat", "./routes/dashboard/chat/index.tsx"),
    route("chat/:sessionId", "./routes/dashboard/chat/$sessionId.tsx"),
    route("schedule", "./routes/dashboard/schedule/route.tsx", [
      index("./routes/dashboard/schedule/index.tsx"),
      route("new", "./routes/dashboard/schedule/new.tsx"),
      route(":taskId", "./routes/dashboard/schedule/$taskId.tsx"),
    ]),
    route("settings", "./routes/dashboard/settings/route.tsx", [
      index("./routes/dashboard/settings/index.tsx"),
      // The hub and Appearance do not read settings; the host-backed
      // pages each wrap their page in the one SettingsProvider.
      route("general", "./routes/dashboard/settings/general/index.tsx"),
      route("agent-loop", "./routes/dashboard/settings/agent-loop/index.tsx"),
      route("subagents", "./routes/dashboard/settings/subagents/index.tsx"),
      route("shell", "./routes/dashboard/settings/shell/index.tsx"),
      route("terminal-jobs", "./routes/dashboard/settings/terminal-jobs/index.tsx"),
      route("context", "./routes/dashboard/settings/context/index.tsx"),
      route("references", "./routes/dashboard/settings/references/index.tsx"),
      route("memory", "./routes/dashboard/settings/memory/index.tsx"),
      route("sandbox", "./routes/dashboard/settings/sandbox/index.tsx"),
      route("lsp", "./routes/dashboard/settings/lsp/index.tsx"),
      route("appearance", "./routes/dashboard/settings/appearance/index.tsx"),
    ]),
  ]),
  route("*", "./routes/not-found.tsx"),
] satisfies RouteConfig;
