import { useLayoutEffect, useRef } from "react";
import type { ReactNode } from "react";
import { IconStackRegular, TextShimmer } from "@durable-agents/ui-primitives";

import { cn } from "../lib/cn.ts";
import { useProcessScroll } from "../hooks/use-process-scroll.ts";
import { useStableLiveActivityLabel } from "../hooks/use-stable-live-activity-label.ts";
import { activityMeta, activityTitle } from "@durable-agents/client-transcript";
import type { GroupSummary, ProcessGroup } from "@durable-agents/client-transcript";
import type { ChatPresentationPolicy } from "@durable-agents/client-transcript";
import { ChatAccordion, useAccordionBody, useRowDisclosure } from "./chat-accordion.tsx";
import shimmerStyles from "./chat-row-shimmer.module.css";
import styles from "./chat-process-group.module.css";

export type ChatProcessGroupProps = {
  group: ProcessGroup;
  summary: GroupSummary | undefined;
  policy: ChatPresentationPolicy;
  /** The group belongs to the open, running Turn. */
  running?: boolean;
  persistKey?: string | undefined;
  /** A pending approval holds the group open. */
  attention?: boolean;
  children: ReactNode;
  className?: string | undefined;
};

export function ChatProcessGroup({
  group,
  summary,
  policy,
  running = false,
  persistKey,
  attention = false,
  children,
  className,
}: ChatProcessGroupProps) {
  const activity = summary?.activity;
  const desired = activity
    ? {
        title: activityTitle(activity, policy.liveProcessDetail),
        meta: activityMeta(activity, summary?.steps),
      }
    : { title: "Process", meta: `${group.members.length} steps` };
  const shown = useStableLiveActivityLabel(desired, activity?.running ?? false);
  const title = shown.title;
  const meta = shown.meta;
  const failed = (activity?.failed ?? 0) > 0;
  // Headers are always on under 'collapsed', only in historical Turns under
  // 'history', and never under 'none'.
  const grouped =
    policy.stepGrouping === "collapsed" || (policy.stepGrouping === "history" && !running);
  // One owner for this group's open state: the row's own disclosure seat (the store when
  // the group is keyed), read here so the header and the scrollport cannot disagree. The
  // split this replaces — the accordion reading the store, this component keeping a
  // `useState` — rendered a restored-open group above a hook that believed it was shut.
  const { open, setOpen } = useRowDisclosure(persistKey);
  // A process run lives inside the whole-Turn fold's body. When that fold is closed the
  // run is hidden, so its own open state must not keep its body in layout: a hidden run
  // with an open group used to leave the group's full content in the transcript's
  // scroll height. The reader's choice is still in the store and returns with the fold.
  const fold = useAccordionBody();
  const foldOpen = fold === null || fold.open;
  const expanded = (attention || open) && foldOpen;
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const { edges, events, initialize } = useProcessScroll(bodyRef, contentRef, expanded, grouped);
  // A body that becomes a scrollport seeds its position once per open: a running group
  // starts at its live tail, a settled one at the top. `grouped` is in the key because a
  // mode change remounts the body, and the seed is a fact about this element; a manual
  // close then open seeds again, and a forced-open (`attention`) group seeds once.
  const seeded = useRef(false);
  // A conversation switch keeps this component mounted while the key it reads changes, and
  // the body under it belongs to the other conversation: its seed is a fresh fact.
  useLayoutEffect(() => {
    seeded.current = false;
  }, [persistKey]);
  useLayoutEffect(() => {
    if (!grouped || !expanded) {
      seeded.current = false;
      return;
    }
    if (seeded.current) return;
    seeded.current = true;
    initialize(activity?.running === true ? "bottom" : "top");
  }, [activity?.running, expanded, grouped, initialize, persistKey]);
  const bodyClassName = cn(
    styles.body,
    grouped && edges.canScrollUp ? styles.fadeTop : undefined,
    grouped && edges.canScrollDown ? styles.fadeBottom : undefined,
  );
  const members = (
    <div ref={contentRef} className={styles.content}>
      {children}
    </div>
  );
  const head = (
    <TextShimmer
      active={activity?.running === true}
      className={shimmerStyles.wide}
      contentClassName={shimmerStyles.content}
    >
      <span className={cn(styles.title, activity?.running ? styles.titleRunning : undefined)}>
        {title}
      </span>
      {meta === "" ? null : (
        <>
          <span className={styles.sep} data-shimmer-decoration="" aria-hidden="true" />
          <span
            className={cn(styles.meta, failed ? styles.metaFailed : undefined)}
            data-chat-group-meta=""
          >
            {meta}
          </span>
        </>
      )}
    </TextShimmer>
  );

  return (
    <section
      className={cn(styles.group, className)}
      data-chat-process-group={group.key}
      data-turn={group.turn}
    >
      {grouped ? (
        <ChatAccordion
          forceOpen={attention && foldOpen}
          open={open && foldOpen}
          icon={<IconStackRegular />}
          className={styles.accordion}
          bodyIndent="none"
          findable
          bodyRef={bodyRef}
          bodyProps={events}
          onOpenChange={setOpen}
          {...(bodyClassName === undefined ? {} : { contentClassName: bodyClassName })}
          trigger={head}
        >
          {members}
        </ChatAccordion>
      ) : (
        /* Ungrouped (detailed while the Turn runs, and verbose): no header and no cap,
           so the scrollport never attaches here. */
        <div className={cn(styles.body, styles.expandedBody)} data-chat-group-body="">
          {members}
        </div>
      )}
    </section>
  );
}
