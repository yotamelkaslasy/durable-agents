import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, it, vi } from "vite-plus/test";
vi.mock("./session-title.ts", () => ({
  useOpenSession: () => ({
    sessionId: undefined,
    title: undefined,
    attention: { unread: false, needsInput: false, working: false },
  }),
}));
import { DocumentTitle } from "./document-title.tsx";
it("titles nested schedule routes through the existing document owner", () => {
  render(
    <MemoryRouter initialEntries={["/dashboard/schedule/new"]}>
      <DocumentTitle />
    </MemoryRouter>,
  );
  expect(document.title).toContain("Schedule");
});
