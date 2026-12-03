import { RedirectTo } from "../../components/redirect-to.tsx";

/** The dashboard index opens the chat. */
export default function DashboardIndexRedirect() {
  return <RedirectTo to="/dashboard/chat" />;
}
