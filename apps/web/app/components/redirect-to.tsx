import { useEffect } from "react";
import { useNavigate } from "react-router";

/**
 * A route that owns no screen: it forwards the reader to another address. The
 * replace keeps the forwarded address out of the history, so Back leaves the
 * section rather than bouncing through the redirect again.
 */
export function RedirectTo({ to }: { to: string }) {
  const navigate = useNavigate();
  useEffect(() => {
    void navigate(to, { replace: true });
  }, [navigate, to]);
  return null;
}
