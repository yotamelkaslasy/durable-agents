import { RedirectTo } from "../components/redirect-to.tsx";

/** The root address opens the chat. */
export default function HomeRedirect() {
  return <RedirectTo to="/dashboard/chat" />;
}
