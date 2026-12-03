import { useCallback, useMemo, useState } from "react";
import type { ReactNode } from "react";

type ChatOptionPopupStatus = "pending" | "ready" | "failed";

export type ChatOptionPopupOption = {
  id: string;
  label: string;
  /** Leading artwork; the caller owns its size and tone. */
  icon?: ReactNode;
  /** A short superscript after the label. */
  badge?: string;
  detail?: string;
  /** The heading this row renders under; groups keep first-occurrence order. */
  group?: string;
  /** The row the popup marks as the current value. */
  active?: boolean;
};

type ChatOptionPopupGroup = { label: string | undefined; options: ChatOptionPopupOption[] };

export type ChatOptionPopupInput = {
  options: ChatOptionPopupOption[];
  status?: ChatOptionPopupStatus;
  /** A load or settle failure, rendered in the shell's alert strip. */
  error?: string | null;
  /** The caller's own in-flight flag; the controller never invents one. */
  submitting?: boolean;
  /**
   * Settle the highlighted row. Returning a promise keeps the card open and
   * shows `applying` until it resolves; returning nothing closes it at once, so
   * a synchronous caller keeps its immediate dismissal.
   */
  onSelect: (option: ChatOptionPopupOption) => void | Promise<void>;
  onRetry?: () => void;
};

export type ChatOptionPopupController = {
  open: boolean;
  status: ChatOptionPopupStatus;
  error: string | null;
  submitting: boolean;
  search: string;
  /** The filtered rows, in display order and in the order the highlight walks them. */
  options: ChatOptionPopupOption[];
  groups: ChatOptionPopupGroup[];
  active: number;
  setOpen: (open: boolean) => void;
  setSearch: (search: string) => void;
  move: (delta: number) => void;
  highlight: (index: number) => void;
  select: (index: number) => void;
  retry: () => void;
};

type OpenState = {
  open: boolean;
  search: string;
  error: string | null;
};

const CLOSED: OpenState = { open: false, search: "", error: null };

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Local substring filter over the label and the detail; the caller is never re-queried. */
function filterOptions(options: ChatOptionPopupOption[], search: string): ChatOptionPopupOption[] {
  const query = search.trim().toLowerCase();
  if (query.length === 0) return options;
  return options.filter(
    (option) =>
      option.label.toLowerCase().includes(query) ||
      (option.detail?.toLowerCase().includes(query) ?? false),
  );
}

/** Rows grouped by their own `group`, in first-occurrence order, without reordering rows. */
function groupOptions(options: ChatOptionPopupOption[]): ChatOptionPopupGroup[] {
  const groups = new Map<string | undefined, ChatOptionPopupGroup>();
  for (const option of options) {
    const existing = groups.get(option.group);
    if (existing === undefined)
      groups.set(option.group, { label: option.group, options: [option] });
    else existing.options.push(option);
  }
  return [...groups.values()];
}

export function useChatOptionPopup({
  options,
  status = "ready",
  error = null,
  submitting = false,
  onSelect,
  onRetry,
}: ChatOptionPopupInput): ChatOptionPopupController {
  const [state, setState] = useState<OpenState>(CLOSED);
  const [stored, setStored] = useState<number | null>(null);
  // True only while an async settle is outstanding. It belongs to the controller
  // so `applying` cannot be a branch nothing ever reaches.
  const [settling, setSettling] = useState(false);

  const rows = useMemo(() => filterOptions(options, state.search), [options, state.search]);
  const groups = useMemo(() => groupOptions(rows), [rows]);
  const current = rows.findIndex((option) => option.active === true);
  const active =
    stored !== null && stored >= 0 && stored < rows.length ? stored : current === -1 ? 0 : current;

  const settle = useCallback(
    (option: ChatOptionPopupOption) => {
      setState((currentState) => ({ ...currentState, error: null }));
      const close = () => {
        setSettling(false);
        setState(CLOSED);
        setStored(null);
      };
      const fail = (settleError: unknown) => {
        setSettling(false);
        setState((currentState) => ({ ...currentState, error: errorText(settleError) }));
      };
      let result: void | Promise<void>;
      setSettling(true);
      try {
        result = onSelect(option);
      } catch (settleError) {
        fail(settleError);
        return;
      }
      if (result === undefined) {
        close();
        return;
      }
      void Promise.resolve(result).then(close, fail);
    },
    [onSelect],
  );

  const setOpen = useCallback((open: boolean) => {
    setState(open ? { ...CLOSED, open: true } : CLOSED);
    setStored(null);
  }, []);

  const setSearch = useCallback((search: string) => {
    setState((currentState) => (currentState.open ? { ...currentState, search } : currentState));
    setStored(0);
  }, []);

  const move = useCallback(
    (delta: number) => {
      if (rows.length === 0) return;
      setStored((active + delta + rows.length) % rows.length);
    },
    [active, rows.length],
  );

  const highlight = useCallback(
    (index: number) => {
      if (index < 0 || index >= rows.length || index === active) return;
      setStored(index);
    },
    [active, rows.length],
  );

  const select = useCallback(
    (index: number) => {
      const option = rows[index];
      if (option === undefined) return;
      settle(option);
    },
    [rows, settle],
  );

  const retry = useCallback(() => {
    setState((currentState) => ({ ...currentState, error: null }));
    onRetry?.();
  }, [onRetry]);

  return {
    open: state.open,
    status,
    error: state.error ?? error,
    submitting: settling || submitting,
    search: state.search,
    options: rows,
    groups,
    active,
    setOpen,
    setSearch,
    move,
    highlight,
    select,
    retry,
  };
}
