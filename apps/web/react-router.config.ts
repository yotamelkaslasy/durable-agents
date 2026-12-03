import type { Config } from "@react-router/dev/config";

export default {
  // Runtime server rendering is ON for now. Set this to false to build a
  // static SPA instead; the route table works in both modes because no route
  // module uses a loader.
  ssr: true,
} satisfies Config;
