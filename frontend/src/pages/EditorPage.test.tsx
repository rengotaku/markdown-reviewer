import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, waitFor, fireEvent, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Routes, Route, useLocation } from "react-router-dom";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { EditorPage } from "./EditorPage";
import { useOpenFiles } from "@/hooks/useOpenFiles";
import { useRecentOpened } from "@/hooks/useRecentOpened";
import { useUIStore } from "@/hooks/useUIStore";
import { useToast } from "@/hooks/useToast";
import { useConfirm } from "@/hooks/useConfirm";
import { useEditorInstance } from "@/hooks/useEditorInstance";
import { useEditorPrefs } from "@/hooks/useEditorPrefs";
import { CommentHighlight } from "@/components/tiptap/extensions/CommentHighlight";
import { AiEditMarks } from "@/components/tiptap/extensions/AiEditMarks";
import { DiffGutter } from "@/components/tiptap/extensions/DiffGutter";
import { LineNumberGutter } from "@/components/tiptap/extensions/LineNumberGutter";
import type { CommentJSON } from "@/api";
import type { AgentActivity } from "@/hooks/useAgentStatus";

vi.mock("@/components/tiptap/TiptapEditor", () => ({
  TiptapEditor: () => <div data-testid="tiptap-editor" />,
}));

// #438: a test may rewrite what the agent poll reports; by default it passes
// the real hook's value through.
const agentOverride = vi.hoisted(() => ({
  current: null as null | ((a: AgentActivity) => AgentActivity),
}));
vi.mock("@/hooks/useAgentStatus", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/hooks/useAgentStatus")>();
  return {
    ...actual,
    useAgentStatus: (...args: Parameters<typeof actual.useAgentStatus>) => {
      const real = actual.useAgentStatus(...args);
      return agentOverride.current ? agentOverride.current(real) : real;
    },
  };
});

// Matches the /api/config mock handler's review_roots[0].name.
const DEFAULT_ROOT = "mock-root";

/** Renders the URL pathname + search string so tests can assert URL state
 *  via the DOM. */
function LocationProbe() {
  const loc = useLocation();
  return (
    <>
      <span data-testid="loc-pathname">{loc.pathname}</span>
      <span data-testid="loc-search">{loc.search}</span>
    </>
  );
}

function renderPage(initialPath = `/${DEFAULT_ROOT}`) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialPath]}>
        <Routes>
          <Route
            path="/:root/*"
            element={
              <>
                <EditorPage />
                <LocationProbe />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

/** #394: the status filter is three icon toggles; this is the group. */
function statusCombobox(): HTMLElement {
  return screen.getByTestId("comment-status-filter");
}

/** Switches the filter to すべて and returns its toggle, whose accessible name
 *  reads "すべて（N 件）を表示". Throws until the pane has rendered, so it works
 *  inside waitFor. */
function allStatusOption(): HTMLElement {
  const all = screen.getByTestId("comment-filter-all");
  if (all.getAttribute("aria-pressed") !== "true") fireEvent.click(all);
  return all;
}

describe("EditorPage comment pane open/close (#389)", () => {
  afterEach(() => {
    localStorage.clear();
    useUIStore.setState({ isCommentPaneOpen: true });
  });

  beforeEach(() => {
    localStorage.clear();
    useUIStore.setState({ isCommentPaneOpen: true });
    useOpenFiles.setState({ files: [], activeIdByRoot: {} });
  });

  async function openReadme() {
    const user = userEvent.setup();
    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-README.md")).toBeInTheDocument()
    );
    await user.click(screen.getByTestId("sidebar-file-README.md"));
    await screen.findByTestId("comment-pane");
    return user;
  }

  it("1. is open right after a file is opened with no saved value; the old rail stays gone", async () => {
    await openReadme();
    expect(screen.getByTestId("comment-pane-close")).toBeInTheDocument();
    expect(screen.queryByTestId("comment-pane-open")).not.toBeInTheDocument();
    expect(screen.queryByTestId("editor-toggle-comments")).not.toBeInTheDocument();
    expect(screen.queryByTestId("comment-rail")).not.toBeInTheDocument();
  });

  it("2 and 3. close hides the pane and shows the open icon; open shows the pane again", async () => {
    const user = await openReadme();
    expect(screen.getByTestId("comment-pane")).toBeVisible();

    await user.click(screen.getByTestId("comment-pane-close"));
    expect(screen.getByTestId("comment-pane")).not.toBeVisible();
    expect(screen.getByTestId("comment-pane-open")).toBeInTheDocument();
    expect(screen.queryByTestId("comment-rail")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("comment-pane-open"));
    expect(screen.getByTestId("comment-pane")).toBeVisible();
    expect(screen.queryByTestId("comment-pane-open")).not.toBeInTheDocument();
  });

  it("4. no badge on the open icon when there are no unresolved comments", async () => {
    const user = await openReadme();
    await user.click(screen.getByTestId("comment-pane-close"));
    expect(screen.getByTestId("comment-pane-open")).toBeInTheDocument();
    expect(screen.queryByTestId("comment-pane-open-badge")).not.toBeInTheDocument();
  });

  it("6. a saved closed state is restored on load", async () => {
    localStorage.setItem(
      "markdown-reviewer-ui",
      JSON.stringify({ state: { isCommentPaneOpen: false }, version: 1 })
    );
    await useUIStore.persist.rehydrate();
    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-README.md")).toBeInTheDocument()
    );
    await userEvent.setup().click(screen.getByTestId("sidebar-file-README.md"));
    expect(await screen.findByTestId("comment-pane-open")).toBeInTheDocument();
    expect(screen.getByTestId("comment-pane")).not.toBeVisible();
  });

  it("7. both icons have no text, an aria-label and a tooltip", async () => {
    const user = await openReadme();

    const close = screen.getByTestId("comment-pane-close");
    expect(close).toHaveTextContent("");
    expect(close).toHaveAttribute("aria-label", "コメントを閉じる");
    // Look the tooltip up by its text: the sidebar file's tooltip from
    // opening README.md may still be in the DOM, so "the first tooltip" can
    // be that one.
    await user.hover(close);
    expect(
      await screen.findByRole("tooltip", { name: "コメントを閉じる" })
    ).toBeInTheDocument();
    await user.unhover(close);

    await user.click(close);
    const open = screen.getByTestId("comment-pane-open");
    expect(open).toHaveAttribute("aria-label", "コメントを開く");
    await user.hover(open);
    expect(
      await screen.findByRole("tooltip", { name: "コメントを開く" })
    ).toBeInTheDocument();
  });
});

describe("EditorPage", () => {
  beforeEach(() => {
    localStorage.clear();
    useOpenFiles.setState({ files: [], activeIdByRoot: {} });
    useToast.setState({ toasts: [] });
    useConfirm.setState({ pending: null, queue: [] });
    useRecentOpened.setState({ entries: [] });
  });

  it("records an opened file in the Recently history (#228)", async () => {
    const user = userEvent.setup();
    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-README.md")).toBeInTheDocument()
    );

    await user.click(screen.getByTestId("sidebar-file-README.md"));
    await waitFor(() =>
      expect(
        useRecentOpened
          .getState()
          .listForRoot("mock-root")
          .map((e) => e.path)
      ).toEqual(["README.md"])
    );
  });

  it("shows the empty-state placeholder when no file is active", () => {
    renderPage();
    expect(screen.getByTestId("editor-empty-state")).toHaveTextContent("ファイルを選択");
    expect(screen.queryByTestId("tiptap-editor")).not.toBeInTheDocument();
  });

  it("shows the top-level file tree once /api/dirs resolves", async () => {
    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-README.md")).toBeInTheDocument()
    );
  });

  it("mounts the TiptapEditor once a file becomes active", async () => {
    const user = userEvent.setup();
    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-README.md")).toBeInTheDocument()
    );
    await user.click(screen.getByTestId("sidebar-file-README.md"));
    await waitFor(() => expect(screen.getByTestId("tiptap-editor")).toBeInTheDocument());
    expect(screen.queryByTestId("editor-empty-state")).not.toBeInTheDocument();
  });

  it("opens the file specified by the URL path (/{root}/{path}) on mount", async () => {
    renderPage(`/${DEFAULT_ROOT}/docs/intro.md`);

    await waitFor(() => {
      expect(screen.getByTestId("editor-active-path")).toHaveTextContent("docs/intro.md");
    });
    const opened = useOpenFiles.getState().files.find((f) => f.path === "docs/intro.md");
    expect(opened).toBeDefined();
  });

  it("opens the file specified by an encoded splat (%2F) the same as a raw-slash path", async () => {
    renderPage(`/${DEFAULT_ROOT}/${encodeURIComponent("docs/intro.md")}`);

    await waitFor(() => {
      expect(screen.getByTestId("editor-active-path")).toHaveTextContent("docs/intro.md");
    });
    const opened = useOpenFiles.getState().files.find((f) => f.path === "docs/intro.md");
    expect(opened).toBeDefined();
  });

  it("opens a file whose name contains a literal % without throwing (codex review: no double-decode)", async () => {
    // react-router's useParams already percent-decodes the splat segment;
    // re-decoding that already-decoded value with decodeURIComponent throws
    // URIError: URI malformed ("% d" isn't a valid escape) and used to crash
    // the whole render. Regression test for the double-decode bug.
    const { http, HttpResponse } = await import("msw");
    const { server } = await import("@/test/mocks/server");
    server.use(
      http.get("http://localhost:8080/api/files/*", () =>
        HttpResponse.json({
          path: "100% done.md",
          content: "# 100% done",
          modified: "2026-01-01T00:00:00Z",
          created: "2026-01-01T00:00:00Z",
          sha: "abc",
        })
      )
    );

    renderPage(`/${DEFAULT_ROOT}/${encodeURIComponent("100% done.md")}`);

    await waitFor(() => {
      expect(screen.getByTestId("editor-active-path")).toHaveTextContent("100% done.md");
    });
    const opened = useOpenFiles.getState().files.find((f) => f.path === "100% done.md");
    expect(opened).toBeDefined();
  });

  it("opens a file whose name contains a literal %xx-looking sequence (report%20final.md) without corruption (#236 codex review round 2: fact-locking, not a fix)", async () => {
    // codex round 2 claimed react-router double-decodes params, so a file
    // literally named "report%20final.md" (the 5 chars '%','2','0' are part
    // of the name, not an escaped space) would come out wrong. Round 1's
    // empirical test of useParams() (and the "100% done.md" case above)
    // already showed the hook decodes exactly once — this test locks that
    // fact against the *actual* URL a real caller produces: the same
    // encodeURIComponent used by buildCommentDeepLink / the tab-sync effect
    // (encodeURIComponent("report%20final.md") -> "report%2520final.md").
    // If this ever goes red, react-router's decode behavior changed and the
    // double-decode claim needs to be revisited — see the coordinator
    // instruction for round 2.
    const { http, HttpResponse } = await import("msw");
    const { server } = await import("@/test/mocks/server");
    server.use(
      http.get("http://localhost:8080/api/files/*", () =>
        HttpResponse.json({
          path: "report%20final.md",
          content: "# report",
          modified: "2026-01-01T00:00:00Z",
          created: "2026-01-01T00:00:00Z",
          sha: "abc",
        })
      )
    );

    renderPage(`/${DEFAULT_ROOT}/${encodeURIComponent("report%20final.md")}`);

    await waitFor(() => {
      expect(screen.getByTestId("editor-active-path")).toHaveTextContent(
        "report%20final.md"
      );
    });
    const opened = useOpenFiles
      .getState()
      .files.find((f) => f.path === "report%20final.md");
    expect(opened).toBeDefined();
  });

  it("syncs the active tab path to the URL", async () => {
    const user = userEvent.setup();
    renderPage();

    // Open README.md — URL should pick it up as the path.
    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-README.md")).toBeInTheDocument()
    );
    await user.click(screen.getByTestId("sidebar-file-README.md"));
    await waitFor(() => {
      expect(screen.getByTestId("loc-pathname")).toHaveTextContent(
        `/${DEFAULT_ROOT}/README.md`
      );
    });

    // Open a second file via the sidebar and ensure the URL switches to it.
    await user.click(screen.getByTestId("sidebar-dir-docs"));
    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-docs/intro.md")).toBeInTheDocument()
    );
    await user.click(screen.getByTestId("sidebar-file-docs/intro.md"));
    await waitFor(() => {
      expect(screen.getByTestId("loc-pathname").textContent).toBe(
        `/${DEFAULT_ROOT}/${encodeURIComponent("docs/intro.md")}`
      );
    });
  });

  it("preserves an unrelated query param (filter) while syncing the path", async () => {
    const user = userEvent.setup();
    renderPage(`/${DEFAULT_ROOT}?filter=docs`);

    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-README.md")).toBeInTheDocument()
    );
    await user.click(screen.getByTestId("sidebar-file-README.md"));

    await waitFor(() => {
      expect(screen.getByTestId("loc-pathname")).toHaveTextContent(
        `/${DEFAULT_ROOT}/README.md`
      );
      expect(screen.getByTestId("loc-search")).toHaveTextContent("filter=docs");
    });
  });

  it("opens a server file when clicked and shows its path in the header", async () => {
    const user = userEvent.setup();
    renderPage();

    await waitFor(() =>
      expect(screen.getByTestId("sidebar-dir-docs")).toBeInTheDocument()
    );
    await user.click(screen.getByTestId("sidebar-dir-docs"));
    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-docs/intro.md")).toBeInTheDocument()
    );

    await user.click(screen.getByTestId("sidebar-file-docs/intro.md"));

    await waitFor(() => {
      expect(screen.getByTestId("editor-active-path")).toHaveTextContent("docs/intro.md");
    });

    const opened = useOpenFiles.getState().files.find((f) => f.path === "docs/intro.md");
    expect(opened).toBeDefined();
    expect(opened?.markdown).toContain("mock content");
  });

  it("autosaves instead of prompting when switching away from a dirty file", async () => {
    const user = userEvent.setup();
    renderPage();

    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-README.md")).toBeInTheDocument()
    );

    // Open README, then make it dirty
    await user.click(screen.getByTestId("sidebar-file-README.md"));
    await waitFor(() => {
      const active = useOpenFiles.getState().files.find((f) => f.path === "README.md");
      expect(active).toBeDefined();
    });
    useOpenFiles.getState().updateActiveMarkdown("mock-root", "edited content");
    useOpenFiles
      .getState()
      .markFileUserEdited(useOpenFiles.getState().activeIdByRoot["mock-root"]!);

    // Expand docs/ and switch to a different file
    await user.click(screen.getByTestId("sidebar-dir-docs"));
    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-docs/intro.md")).toBeInTheDocument()
    );
    await user.click(screen.getByTestId("sidebar-file-docs/intro.md"));

    // #280: the switch flushes the buffer to disk instead of asking whether to
    // discard it — with autosave on, the edits are on their way to disk anyway,
    // so a discard prompt has nothing left to offer.
    await waitFor(() => {
      const readme = useOpenFiles.getState().files.find((f) => f.path === "README.md");
      expect(readme?.isDirty).toBe(false);
      expect(readme?.savedMarkdown).toBe("edited content");
    });
    expect(screen.queryByText("未保存の変更があります")).not.toBeInTheDocument();

    const active = useOpenFiles
      .getState()
      .files.find((f) => f.id === useOpenFiles.getState().activeIdByRoot["mock-root"]);
    expect(active?.path).toBe("docs/intro.md");
  });

  it("saves the active file via PUT and clears the dirty flag", async () => {
    const user = userEvent.setup();
    renderPage();

    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-README.md")).toBeInTheDocument()
    );
    await user.click(screen.getByTestId("sidebar-file-README.md"));
    await waitFor(() =>
      expect(screen.getByTestId("editor-active-path")).toHaveTextContent("README.md")
    );

    useOpenFiles.getState().updateActiveMarkdown("mock-root", "new content");
    useOpenFiles
      .getState()
      .markFileUserEdited(useOpenFiles.getState().activeIdByRoot["mock-root"]!);
    expect(
      useOpenFiles
        .getState()
        .files.find((f) => f.id === useOpenFiles.getState().activeIdByRoot["mock-root"])!
        .isDirty
    ).toBe(true);

    await user.click(screen.getByTestId("editor-file-menu"));
    await user.click(screen.getByTestId("editor-save"));

    await waitFor(() => {
      const active = useOpenFiles
        .getState()
        .files.find((f) => f.id === useOpenFiles.getState().activeIdByRoot["mock-root"])!;
      expect(active.isDirty).toBe(false);
    });
    expect(useToast.getState().toasts[0]?.severity).toBe("success");
  });

  it("copies the raw markdown of the active file to the clipboard", async () => {
    // userEvent.setup() installs its own navigator.clipboard stub, so spy on
    // that stub's writeText (created here) rather than pre-defining our own.
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText");
    renderPage();

    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-README.md")).toBeInTheDocument()
    );
    await user.click(screen.getByTestId("sidebar-file-README.md"));
    await waitFor(() =>
      expect(screen.getByTestId("editor-active-path")).toHaveTextContent("README.md")
    );

    await user.click(screen.getByTestId("editor-file-menu"));
    await user.click(screen.getByTestId("editor-copy-markdown"));

    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith("# README.md\n\nmock content")
    );
    expect(useToast.getState().toasts.some((t) => t.severity === "success")).toBe(true);
  });

  it("copies the `mr comments <abs-path>` review command for the active file", async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText");
    renderPage();

    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-README.md")).toBeInTheDocument()
    );
    await user.click(screen.getByTestId("sidebar-file-README.md"));
    await waitFor(() =>
      expect(screen.getByTestId("editor-active-path")).toHaveTextContent("README.md")
    );

    await user.click(screen.getByTestId("editor-copy-review-command"));

    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith("mr comments '/tmp/mock-root/README.md'")
    );
    expect(useToast.getState().toasts.some((t) => t.severity === "success")).toBe(true);
  });

  it("neither sends nor copies when the path holds a control character", async () => {
    const { http, HttpResponse } = await import("msw");
    const { server } = await import("@/test/mocks/server");
    let sent = false;
    server.use(
      http.get("http://localhost:8080/api/config", () =>
        HttpResponse.json({
          review_root_name: "works",
          review_root: "/tmp/mock\rroot",
          review_roots: [{ name: "works", path: "/tmp/mock\rroot" }],
        })
      ),
      http.post("http://localhost:8080/api/agents/send/*", () => {
        sent = true;
        return HttpResponse.json({ sent: true });
      })
    );
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText");
    renderPage();
    await user.click(await screen.findByTestId("sidebar-file-README.md"));
    await waitFor(() =>
      expect(screen.getByTestId("editor-active-path")).toHaveTextContent("README.md")
    );
    await user.click(screen.getByTestId("editor-copy-review-command"));
    await waitFor(() =>
      expect(
        useToast.getState().toasts.some((t) => t.message.includes("制御文字"))
      ).toBe(true)
    );
    expect(sent).toBe(false);
    expect(writeText).not.toHaveBeenCalled();
  });

  it("sends the review command after creating the revision, without copying", async () => {
    const { http, HttpResponse } = await import("msw");
    const { server } = await import("@/test/mocks/server");
    const events: string[] = [];
    server.use(
      http.post("http://localhost:8080/api/revisions/*", () => {
        events.push("revision");
        return HttpResponse.json({ created: false });
      }),
      http.post("http://localhost:8080/api/agents/send/*", () => {
        events.push("send");
        return HttpResponse.json({ sent: true, session_name: "unit" });
      })
    );
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText");
    renderPage();
    await user.click(await screen.findByTestId("sidebar-file-README.md"));
    await waitFor(() =>
      expect(screen.getByTestId("editor-active-path")).toHaveTextContent("README.md")
    );
    await user.click(screen.getByTestId("editor-copy-review-command"));
    await waitFor(() => expect(events).toEqual(["revision", "send"]));
    await waitFor(() =>
      expect(
        useToast.getState().toasts.some((t) => t.message.includes("送信しました"))
      ).toBe(true)
    );
    expect(writeText).not.toHaveBeenCalled();
  });

  it("counts open comments written after the send as unsent (#366)", async () => {
    const { http, HttpResponse } = await import("msw");
    const { server } = await import("@/test/mocks/server");
    const open = (id: string): CommentJSON => ({
      id,
      scope: "global",
      author: "kishira",
      body: id,
      status: "open",
      context: null,
      orphan: false,
    });
    let comments: CommentJSON[] = [open("c1"), open("c2")];
    server.use(
      http.get("http://localhost:8080/api/stat/*", () =>
        HttpResponse.json({
          path: "README.md",
          root: "mock-root",
          modified: "2026-05-20T00:00:00Z",
          created: "2026-05-19T00:00:00Z",
          state: "review",
          hasOpenComments: true,
        })
      ),
      http.get("http://localhost:8080/api/comments/*", () =>
        HttpResponse.json({
          file: "README.md",
          root: "mock-root",
          summary: { total: comments.length, by_scope: {}, by_status: {} },
          comments,
        })
      ),
      http.post("http://localhost:8080/api/revisions/*", () =>
        HttpResponse.json({ created: false })
      ),
      http.post("http://localhost:8080/api/agents/send/*", () =>
        HttpResponse.json({ sent: true, session_name: "unit" })
      )
    );
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByTestId("sidebar-file-README.md"));
    await waitFor(() =>
      expect(allStatusOption()).toHaveAccessibleName(`全部（2 件）を表示`)
    );
    // Nothing is known about what the AI has read before the first send.
    expect(screen.queryByTestId("editor-unsent-count")).toBeNull();

    await user.click(screen.getByTestId("editor-copy-review-command"));
    await waitFor(() =>
      expect(screen.getByTestId("editor-agent-sent-count")).toHaveTextContent("送信 2 件")
    );
    expect(screen.queryByTestId("editor-unsent-count")).toBeNull();

    comments = [...comments, open("c3")];
    await user.click(screen.getByTestId("comment-pane-refresh"));
    await waitFor(() =>
      expect(screen.getByTestId("editor-unsent-count")).toHaveTextContent("未送信 1")
    );
    expect(screen.getByTestId("editor-agent-sent-count")).toHaveTextContent("送信 2 件");
  });

  it("keeps a comment written while the send is in flight unsent (#366)", async () => {
    const { http, HttpResponse } = await import("msw");
    const { server } = await import("@/test/mocks/server");
    const open = (id: string): CommentJSON => ({
      id,
      scope: "global",
      author: "kishira",
      body: id,
      status: "open",
      context: null,
      orphan: false,
    });
    let comments: CommentJSON[] = [open("c1"), open("c2")];
    let releaseSend = () => {};
    const sendHeld = new Promise<void>((resolve) => {
      releaseSend = resolve;
    });
    server.use(
      http.get("http://localhost:8080/api/stat/*", () =>
        HttpResponse.json({
          path: "README.md",
          root: "mock-root",
          modified: "2026-05-20T00:00:00Z",
          created: "2026-05-19T00:00:00Z",
          state: "review",
          hasOpenComments: true,
        })
      ),
      http.get("http://localhost:8080/api/comments/*", () =>
        HttpResponse.json({
          file: "README.md",
          root: "mock-root",
          summary: { total: comments.length, by_scope: {}, by_status: {} },
          comments,
        })
      ),
      http.post("http://localhost:8080/api/revisions/*", () =>
        HttpResponse.json({ created: false })
      ),
      http.post("http://localhost:8080/api/agents/send/*", async () => {
        await sendHeld;
        return HttpResponse.json({ sent: true, session_name: "unit" });
      })
    );
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByTestId("sidebar-file-README.md"));
    await waitFor(() =>
      expect(allStatusOption()).toHaveAccessibleName(`全部（2 件）を表示`)
    );

    await user.click(screen.getByTestId("editor-copy-review-command"));
    comments = [...comments, open("c3")];
    await user.click(screen.getByTestId("comment-pane-refresh"));
    await waitFor(() =>
      expect(allStatusOption()).toHaveAccessibleName(`全部（3 件）を表示`)
    );
    releaseSend();

    await waitFor(() =>
      expect(screen.getByTestId("editor-agent-sent-count")).toHaveTextContent("送信 2 件")
    );
    expect(screen.getByTestId("editor-unsent-count")).toHaveTextContent("未送信 1");
  });

  it.each([403, 404, 500])(
    "copies without retrying when direct send returns HTTP %s",
    async (status) => {
      const { http, HttpResponse } = await import("msw");
      const { server } = await import("@/test/mocks/server");
      let requests = 0;
      server.use(
        http.post("http://localhost:8080/api/agents/send/*", () => {
          requests++;
          return HttpResponse.json({ error: "unavailable" }, { status });
        })
      );
      const user = userEvent.setup();
      const writeText = vi.spyOn(navigator.clipboard, "writeText");
      renderPage();
      await user.click(await screen.findByTestId("sidebar-file-README.md"));
      await waitFor(() =>
        expect(screen.getByTestId("editor-active-path")).toHaveTextContent("README.md")
      );
      await user.click(screen.getByTestId("editor-copy-review-command"));
      await waitFor(() =>
        expect(writeText).toHaveBeenCalledWith("mr comments '/tmp/mock-root/README.md'")
      );
      expect(requests).toBe(1);
    }
  );

  it("displays REVIEW_ROOT basename in the sidebar header (from /api/config)", async () => {
    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId("sidebar-review-root")).toHaveTextContent("mock-root")
    );
  });

  it("add-comment button shows a toast when no text is selected", async () => {
    const user = userEvent.setup();
    renderPage();

    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-README.md")).toBeInTheDocument()
    );
    await user.click(screen.getByTestId("sidebar-file-README.md"));

    // No selection: the button is disabled, so clicking it via .click() won't do
    // anything. Force-click ensures we can verify the disabled state instead.
    const btn = screen.getByTestId("editor-add-comment") as HTMLButtonElement;
    expect(btn).toBeDisabled();
  });

  it("sidebar toggle button hides and shows the sidebar", async () => {
    const user = userEvent.setup();
    renderPage();

    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-README.md")).toBeInTheDocument()
    );

    await user.click(screen.getByLabelText("close sidebar"));
    expect(screen.queryByTestId("sidebar-file-README.md")).not.toBeInTheDocument();

    await user.click(screen.getByLabelText("open sidebar"));
    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-README.md")).toBeInTheDocument()
    );
  });

  it("shows a placeholder when no file is selected", () => {
    renderPage();
    expect(screen.getByTestId("editor-active-path")).toHaveTextContent(
      "ファイルが選択されていません"
    );
    // #143: no active file → the version badge has nothing to show.
    expect(screen.queryByTestId("editor-active-version")).not.toBeInTheDocument();
  });

  it("shows v1 for a draft file with no saved revisions (#143)", async () => {
    const user = userEvent.setup();
    renderPage();

    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-README.md")).toBeInTheDocument()
    );
    await user.click(screen.getByTestId("sidebar-file-README.md"));

    // Default mock /api/stat returns state: "draft" → revisions stays [].
    await waitFor(() =>
      expect(screen.getByTestId("editor-active-version")).toHaveTextContent("v1")
    );
  });

  it("shows v{newest id + 1} for a file under review (#143)", async () => {
    const user = userEvent.setup();
    const { http, HttpResponse } = await import("msw");
    const { server } = await import("@/test/mocks/server");
    server.use(
      http.get("http://localhost:8080/api/stat/*", () =>
        HttpResponse.json({
          path: "README.md",
          root: "mock-root",
          modified: "2026-05-20T00:00:00Z",
          created: "2026-05-19T00:00:00Z",
          state: "review",
          hasOpenComments: false,
        })
      ),
      http.get("http://localhost:8080/api/revisions/*", ({ request }) => {
        const url = new URL(request.url);
        const id = url.searchParams.get("id");
        // getRevision (single-snapshot fetch, used to resolve versionReady)
        // hits this same route with an `id` query param — mirror the
        // default handler's shape so its content isn't undefined.
        if (id) {
          return HttpResponse.json({
            id,
            ts: "2026-05-20T00:00:00Z",
            author: "ai",
            content: "# README.md\n\nprevious content",
          });
        }
        return HttpResponse.json({
          path: "README.md",
          root: "mock-root",
          // ListRevisions returns newest-first: r-002 (newest) then r-001.
          revisions: [
            { id: "r-002", ts: "2026-05-20T00:00:00Z", author: "ai" },
            { id: "r-001", ts: "2026-05-19T00:00:00Z", author: "ai" },
          ],
        });
      })
    );

    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-README.md")).toBeInTheDocument()
    );
    await user.click(screen.getByTestId("sidebar-file-README.md"));

    // Newest retained revision is r-002 → the currently displayed content is
    // one past that, v3.
    await waitFor(() =>
      expect(screen.getByTestId("editor-active-version")).toHaveTextContent("v3")
    );
  });

  it("keeps the version number correct past the MaxRevisions=20 trim (#143 codex review)", async () => {
    const user = userEvent.setup();
    const { http, HttpResponse } = await import("msw");
    const { server } = await import("@/test/mocks/server");
    server.use(
      http.get("http://localhost:8080/api/stat/*", () =>
        HttpResponse.json({
          path: "README.md",
          root: "mock-root",
          modified: "2026-05-20T00:00:00Z",
          created: "2026-05-19T00:00:00Z",
          state: "review",
          hasOpenComments: false,
        })
      ),
      http.get("http://localhost:8080/api/revisions/*", ({ request }) => {
        const url = new URL(request.url);
        const id = url.searchParams.get("id");
        // getRevision (single-snapshot fetch, used to resolve versionReady)
        // hits this same route with an `id` query param — mirror the
        // default handler's shape so its content isn't undefined.
        if (id) {
          return HttpResponse.json({
            id,
            ts: "2026-05-20T00:00:00Z",
            author: "ai",
            content: "# README.md\n\nprevious content",
          });
        }
        return HttpResponse.json({
          path: "README.md",
          root: "mock-root",
          // history.jsonl was trimmed to MaxRevisions=20, but nextID() derives
          // from the max retained id, so the id keeps climbing past 20 —
          // revisions.length alone (here 1) would wrongly report v2.
          revisions: [{ id: "r-021", ts: "2026-05-20T00:00:00Z", author: "ai" }],
        });
      })
    );

    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-README.md")).toBeInTheDocument()
    );
    await user.click(screen.getByTestId("sidebar-file-README.md"));

    await waitFor(() =>
      expect(screen.getByTestId("editor-active-version")).toHaveTextContent("v22")
    );
  });

  it("falls back to revisions.length + 1 when the newest revision id fails to parse (#143)", async () => {
    const user = userEvent.setup();
    const { http, HttpResponse } = await import("msw");
    const { server } = await import("@/test/mocks/server");
    server.use(
      http.get("http://localhost:8080/api/stat/*", () =>
        HttpResponse.json({
          path: "README.md",
          root: "mock-root",
          modified: "2026-05-20T00:00:00Z",
          created: "2026-05-19T00:00:00Z",
          state: "review",
          hasOpenComments: false,
        })
      ),
      http.get("http://localhost:8080/api/revisions/*", ({ request }) => {
        const url = new URL(request.url);
        const id = url.searchParams.get("id");
        // getRevision (single-snapshot fetch, used to resolve versionReady)
        // hits this same route with an `id` query param — mirror the
        // default handler's shape so its content isn't undefined.
        if (id) {
          return HttpResponse.json({
            id,
            ts: "2026-05-20T00:00:00Z",
            author: "ai",
            content: "# README.md\n\nprevious content",
          });
        }
        return HttpResponse.json({
          path: "README.md",
          root: "mock-root",
          revisions: [
            { id: "weird", ts: "2026-05-20T00:00:00Z", author: "ai" },
            { id: "r-001", ts: "2026-05-19T00:00:00Z", author: "ai" },
          ],
        });
      })
    );

    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-README.md")).toBeInTheDocument()
    );
    await user.click(screen.getByTestId("sidebar-file-README.md"));

    // Newest id ("weird") doesn't parse → falls back to length + 1 = 3.
    await waitFor(() =>
      expect(screen.getByTestId("editor-active-version")).toHaveTextContent("v3")
    );
  });

  it("does not show a version badge while the initial stat fetch is in flight (#143 round 3)", async () => {
    const user = userEvent.setup();
    const { http, HttpResponse } = await import("msw");
    const { server } = await import("@/test/mocks/server");
    // Hold the stat response until the assertion below has run. A fixed delay
    // raced the click under a loaded test run and let stat resolve first.
    let releaseStat = () => {};
    const statGate = new Promise<void>((resolve) => {
      releaseStat = resolve;
    });
    server.use(
      http.get("http://localhost:8080/api/stat/*", async () => {
        await statGate;
        return HttpResponse.json({
          path: "README.md",
          root: "mock-root",
          modified: "2026-05-20T00:00:00Z",
          created: "2026-05-19T00:00:00Z",
          state: "draft",
          hasOpenComments: false,
        });
      })
    );

    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-README.md")).toBeInTheDocument()
    );
    await user.click(screen.getByTestId("sidebar-file-README.md"));

    // The stat fetch is still in flight — versionReady hasn't resolved yet,
    // so the badge must not render a guessed version (#143 round 3).
    expect(screen.queryByTestId("editor-active-version")).not.toBeInTheDocument();
    releaseStat();

    // Once stat resolves (draft, no history), v1 is exact and shows up.
    await waitFor(() =>
      expect(screen.getByTestId("editor-active-version")).toHaveTextContent("v1")
    );
  });

  it("keeps the version badge hidden when listRevisions fails after a successful stat (#143 round 3)", async () => {
    const user = userEvent.setup();
    const { http, HttpResponse } = await import("msw");
    const { server } = await import("@/test/mocks/server");
    server.use(
      http.get("http://localhost:8080/api/stat/*", () =>
        HttpResponse.json({
          path: "README.md",
          root: "mock-root",
          modified: "2026-05-20T00:00:00Z",
          created: "2026-05-19T00:00:00Z",
          state: "review",
          hasOpenComments: false,
        })
      ),
      http.get("http://localhost:8080/api/revisions/*", () =>
        HttpResponse.json({ error: "boom" }, { status: 500 })
      )
    );

    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-README.md")).toBeInTheDocument()
    );
    await user.click(screen.getByTestId("sidebar-file-README.md"));

    // Give the failed stat/listRevisions chain plenty of time to settle —
    // the catch branch degrades reviewState to "draft" (editor stays usable)
    // but must not guess a version, unlike an actual draft file (#143
    // round 3).
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.queryByTestId("editor-active-version")).not.toBeInTheDocument();
  });

  it("clears the previous file's version badge the instant the active tab changes (#143 round 3)", async () => {
    const user = userEvent.setup();
    const { http, HttpResponse } = await import("msw");
    const { server } = await import("@/test/mocks/server");
    server.use(
      http.get("http://localhost:8080/api/stat/*", ({ request }) => {
        const url = new URL(request.url);
        const path = url.pathname.replace(/^\/api\/stat\//, "");
        return HttpResponse.json({
          path,
          root: "mock-root",
          modified: "2026-05-20T00:00:00Z",
          created: "2026-05-19T00:00:00Z",
          state: path === "README.md" ? "review" : "draft",
          hasOpenComments: false,
        });
      }),
      http.get("http://localhost:8080/api/revisions/*", ({ request }) => {
        const url = new URL(request.url);
        const id = url.searchParams.get("id");
        if (id) {
          return HttpResponse.json({
            id,
            ts: "2026-05-20T00:00:00Z",
            author: "ai",
            content: "# README.md\n\nprevious content",
          });
        }
        return HttpResponse.json({
          path: "README.md",
          root: "mock-root",
          revisions: [{ id: "r-002", ts: "2026-05-20T00:00:00Z", author: "ai" }],
        });
      })
    );

    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-README.md")).toBeInTheDocument()
    );
    await user.click(screen.getByTestId("sidebar-file-README.md"));
    await waitFor(() =>
      expect(screen.getByTestId("editor-active-version")).toHaveTextContent("v3")
    );

    await user.click(screen.getByTestId("sidebar-dir-docs"));
    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-docs/intro.md")).toBeInTheDocument()
    );
    await user.click(screen.getByTestId("sidebar-file-docs/intro.md"));

    // #143 round 3: switching the active tab must never let the previous
    // file's version linger, even for a single frame — the render-time
    // reset (not an effect) clears versionReady synchronously on file-key
    // change.
    expect(screen.queryByTestId("editor-active-version")).not.toHaveTextContent("v3");
  });

  it("fetches a newly-listed revision's content even after versionReady has already resolved (#143 round 4 regression)", async () => {
    // Regression guard: an earlier version of the revContents-fetch effect
    // gated its entire body on `!versionReady`, so once the badge resolved
    // once it stopped fetching content for any revision that showed up
    // later (e.g. a SyncExternalEdit-appended revision discovered by the
    // reviewRefresh poll while the tab stays open). That silently broke both
    // the diff gutter's baseline search and computeDisplayVersion (which
    // then saw `newestRevisionContent === undefined` and guessed `+1`).
    const user = userEvent.setup();
    const { http, HttpResponse } = await import("msw");
    const { server } = await import("@/test/mocks/server");

    class MockEventSource {
      static instances: MockEventSource[] = [];
      url: string;
      onopen: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onmessage: ((e: MessageEvent<string>) => void) | null = null;
      closed = false;
      constructor(url: string) {
        this.url = url;
        MockEventSource.instances.push(this);
      }
      emitMessage(data: unknown) {
        this.onmessage?.({ data: JSON.stringify(data) } as MessageEvent<string>);
      }
      close() {
        this.closed = true;
      }
    }
    vi.stubGlobal("EventSource", MockEventSource);

    try {
      // listRevisions starts with a single revision; a second one is added
      // server-side partway through the test to simulate an out-of-band
      // append.
      let revisionList = [{ id: "r-001", ts: "2026-05-19T00:00:00Z", author: "ai" }];
      const fetchedRevisionIds: string[] = [];
      server.use(
        http.get("http://localhost:8080/api/stat/*", () =>
          HttpResponse.json({
            path: "README.md",
            root: "mock-root",
            modified: "2026-05-20T00:00:00Z",
            created: "2026-05-19T00:00:00Z",
            state: "review",
            hasOpenComments: false,
          })
        ),
        http.get("http://localhost:8080/api/revisions/*", ({ request }) => {
          const url = new URL(request.url);
          const id = url.searchParams.get("id");
          if (id) {
            fetchedRevisionIds.push(id);
            return HttpResponse.json({
              id,
              ts: "2026-05-20T00:00:00Z",
              author: "ai",
              content: "# README.md\n\nprevious content",
            });
          }
          return HttpResponse.json({
            path: "README.md",
            root: "mock-root",
            revisions: revisionList,
          });
        })
      );

      renderPage();
      await waitFor(() =>
        expect(screen.getByTestId("sidebar-file-README.md")).toBeInTheDocument()
      );
      await user.click(screen.getByTestId("sidebar-file-README.md"));

      // versionReady resolves off the single r-001 revision, fetching its
      // content once.
      await waitFor(() =>
        expect(screen.getByTestId("editor-active-version")).toHaveTextContent("v2")
      );
      expect(fetchedRevisionIds).toEqual(["r-001"]);

      // A second revision appears server-side. Simulate the reviewRefresh
      // poll's out-of-band discovery via an SSE `comments` event naming the
      // (still) active, still-open file — this re-fetches stat + listRevisions
      // without switching tabs (so versionReady stays true throughout).
      revisionList = [
        { id: "r-002", ts: "2026-05-21T00:00:00Z", author: "ai" },
        { id: "r-001", ts: "2026-05-19T00:00:00Z", author: "ai" },
      ];
      const instance = MockEventSource.instances[0];
      instance.emitMessage({ kind: "comments", root: "mock-root", path: "README.md" });

      // #143 round 4: even though versionReady already resolved to true
      // above, the newly-listed r-002's content must still be fetched.
      await waitFor(() => expect(fetchedRevisionIds).toContain("r-002"));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("hides the version badge while a newly-listed revision's content is still in flight, even though versionReady is already true (#143 round 5 codex review)", async () => {
    // Regression guard: displayVersion used to gate on `versionReady` alone.
    // Once true (from an earlier newest revision), it never resets to
    // false, so a later revision whose content hasn't arrived yet (or whose
    // fetch fails outright) fell through to `newestRevisionContent ===
    // undefined`, which computeDisplayVersion treats as "not matching" — a
    // silently wrong (and, on fetch failure, permanently stuck) `+1`.
    const user = userEvent.setup();
    const { http, HttpResponse } = await import("msw");
    const { server } = await import("@/test/mocks/server");

    class MockEventSource {
      static instances: MockEventSource[] = [];
      url: string;
      onopen: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onmessage: ((e: MessageEvent<string>) => void) | null = null;
      closed = false;
      constructor(url: string) {
        this.url = url;
        MockEventSource.instances.push(this);
      }
      emitMessage(data: unknown) {
        this.onmessage?.({ data: JSON.stringify(data) } as MessageEvent<string>);
      }
      close() {
        this.closed = true;
      }
    }
    vi.stubGlobal("EventSource", MockEventSource);

    try {
      let revisionList = [{ id: "r-001", ts: "2026-05-19T00:00:00Z", author: "ai" }];
      // Stalls r-002's getRevision call indefinitely (until the test
      // releases it) so its content stays "not yet fetched".
      const release: { current: () => void } = { current: () => {} };
      const r002Gate = new Promise<void>((resolve) => {
        release.current = resolve;
      });

      server.use(
        http.get("http://localhost:8080/api/stat/*", () =>
          HttpResponse.json({
            path: "README.md",
            root: "mock-root",
            modified: "2026-05-20T00:00:00Z",
            created: "2026-05-19T00:00:00Z",
            state: "review",
            hasOpenComments: false,
          })
        ),
        http.get("http://localhost:8080/api/revisions/*", async ({ request }) => {
          const url = new URL(request.url);
          const id = url.searchParams.get("id");
          if (id === "r-002") {
            await r002Gate;
            return HttpResponse.json({
              id,
              ts: "2026-05-21T00:00:00Z",
              author: "ai",
              // Matches the current buffer exactly (the external-edit-sync
              // path) — no `+1` once this actually lands.
              content: "# README.md\n\nmock content",
            });
          }
          if (id) {
            return HttpResponse.json({
              id,
              ts: "2026-05-20T00:00:00Z",
              author: "ai",
              content: "# README.md\n\nprevious content",
            });
          }
          return HttpResponse.json({
            path: "README.md",
            root: "mock-root",
            revisions: revisionList,
          });
        })
      );

      renderPage();
      await waitFor(() =>
        expect(screen.getByTestId("sidebar-file-README.md")).toBeInTheDocument()
      );
      await user.click(screen.getByTestId("sidebar-file-README.md"));

      // versionReady resolves off the single r-001 revision (content
      // mismatches the current buffer → `+1` → v2).
      await waitFor(() =>
        expect(screen.getByTestId("editor-active-version")).toHaveTextContent("v2")
      );

      // A newer revision (r-002) appears server-side; its content fetch is
      // stalled by the gate above.
      revisionList = [
        { id: "r-002", ts: "2026-05-21T00:00:00Z", author: "ai" },
        { id: "r-001", ts: "2026-05-19T00:00:00Z", author: "ai" },
      ];
      const instance = MockEventSource.instances[0];
      instance.emitMessage({ kind: "comments", root: "mock-root", path: "README.md" });

      // #143 round 5: the badge must disappear (not keep showing the stale
      // v2, and not guess a wrong v3) while r-002's content is still in
      // flight.
      await waitFor(() =>
        expect(screen.queryByTestId("editor-active-version")).not.toBeInTheDocument()
      );

      release.current();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("shows the correct version once the newly-listed revision's content arrives, without a false +1 (#143 round 5 codex review)", async () => {
    const user = userEvent.setup();
    const { http, HttpResponse } = await import("msw");
    const { server } = await import("@/test/mocks/server");

    class MockEventSource {
      static instances: MockEventSource[] = [];
      url: string;
      onopen: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onmessage: ((e: MessageEvent<string>) => void) | null = null;
      closed = false;
      constructor(url: string) {
        this.url = url;
        MockEventSource.instances.push(this);
      }
      emitMessage(data: unknown) {
        this.onmessage?.({ data: JSON.stringify(data) } as MessageEvent<string>);
      }
      close() {
        this.closed = true;
      }
    }
    vi.stubGlobal("EventSource", MockEventSource);

    try {
      let revisionList = [{ id: "r-001", ts: "2026-05-19T00:00:00Z", author: "ai" }];

      server.use(
        http.get("http://localhost:8080/api/stat/*", () =>
          HttpResponse.json({
            path: "README.md",
            root: "mock-root",
            modified: "2026-05-20T00:00:00Z",
            created: "2026-05-19T00:00:00Z",
            state: "review",
            hasOpenComments: false,
          })
        ),
        http.get("http://localhost:8080/api/revisions/*", ({ request }) => {
          const url = new URL(request.url);
          const id = url.searchParams.get("id");
          if (id === "r-002") {
            return HttpResponse.json({
              id,
              ts: "2026-05-21T00:00:00Z",
              author: "ai",
              // Matches the current buffer exactly (external-edit-sync path)
              // — the correct version is plain `id` (v2), never `id + 1`
              // (v3).
              content: "# README.md\n\nmock content",
            });
          }
          if (id) {
            return HttpResponse.json({
              id,
              ts: "2026-05-20T00:00:00Z",
              author: "ai",
              content: "# README.md\n\nprevious content",
            });
          }
          return HttpResponse.json({
            path: "README.md",
            root: "mock-root",
            revisions: revisionList,
          });
        })
      );

      renderPage();
      await waitFor(() =>
        expect(screen.getByTestId("sidebar-file-README.md")).toBeInTheDocument()
      );
      await user.click(screen.getByTestId("sidebar-file-README.md"));

      await waitFor(() =>
        expect(screen.getByTestId("editor-active-version")).toHaveTextContent("v2")
      );

      revisionList = [
        { id: "r-002", ts: "2026-05-21T00:00:00Z", author: "ai" },
        { id: "r-001", ts: "2026-05-19T00:00:00Z", author: "ai" },
      ];
      const instance = MockEventSource.instances[0];
      instance.emitMessage({ kind: "comments", root: "mock-root", path: "README.md" });

      // #143 round 5: once r-002's content lands and matches the current
      // buffer, the badge must show the exact match version (v2 = plain
      // `id`), never a guessed `+1` (v3) at any point along the way.
      await waitFor(() =>
        expect(screen.getByTestId("editor-active-version")).toHaveTextContent("v2")
      );
      expect(screen.queryByTestId("editor-active-version")).not.toHaveTextContent("v3");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  describe("タブの右クリックメニュー: コピー導線 (#232)", () => {
    async function openReadmeTabMenu(user: ReturnType<typeof userEvent.setup>) {
      await waitFor(() =>
        expect(screen.getByTestId("sidebar-file-README.md")).toBeInTheDocument()
      );
      await user.click(screen.getByTestId("sidebar-file-README.md"));
      await waitFor(() =>
        expect(screen.getByTestId("editor-tab-README.md")).toBeInTheDocument()
      );
      fireEvent.contextMenu(screen.getByTestId("editor-tab-README.md"));
    }

    it("ファイル名をコピーする", async () => {
      const user = userEvent.setup();
      const writeText = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
      try {
        renderPage();
        await openReadmeTabMenu(user);

        await user.click(await screen.findByTestId("tab-ctx-copy-name"));
        expect(writeText).toHaveBeenCalledWith("README.md");
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it("フルパス（root の絶対パス + ファイルパス）をコピーする", async () => {
      const user = userEvent.setup();
      const writeText = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
      try {
        renderPage();
        await openReadmeTabMenu(user);

        await user.click(await screen.findByTestId("tab-ctx-copy-path"));
        expect(writeText).toHaveBeenCalledWith("/tmp/mock-root/README.md");
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it("コピーに失敗したらエラートーストを出す", async () => {
      const user = userEvent.setup();
      const writeText = vi.fn().mockRejectedValue(new Error("denied"));
      vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
      try {
        renderPage();
        await openReadmeTabMenu(user);

        await user.click(await screen.findByTestId("tab-ctx-copy-name"));
        await waitFor(() =>
          expect(useToast.getState().toasts.some((t) => t.severity === "error")).toBe(
            true
          )
        );
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });

  it("shows the full file name on tab hover, and the tab still selects (#192)", async () => {
    const user = userEvent.setup();
    renderPage();

    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-README.md")).toBeInTheDocument()
    );
    await user.click(screen.getByTestId("sidebar-file-README.md"));
    await user.click(screen.getByTestId("sidebar-dir-docs"));
    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-docs/intro.md")).toBeInTheDocument()
    );
    await user.click(screen.getByTestId("sidebar-file-docs/intro.md"));
    await waitFor(() => expect(useOpenFiles.getState().files).toHaveLength(2));

    // The click above left the pointer on the sidebar row, whose NameTooltip
    // is still open — without moving off it first, findByRole("tooltip")
    // resolves to that one ("intro.md") instead of the tab's (#230).
    await user.unhover(screen.getByTestId("sidebar-file-docs/intro.md"));
    await waitFor(() => expect(screen.queryByRole("tooltip")).not.toBeInTheDocument());

    await user.hover(screen.getByTestId("editor-tab-label-README.md"));
    const tooltip = await screen.findByRole("tooltip", {}, { timeout: 3000 });
    expect(tooltip).toHaveTextContent("README.md");

    // The tooltip wraps the label, not the Tab, so Tabs still reads `value`
    // off the Tab and clicking it switches the active file.
    await user.click(screen.getByTestId("editor-tab-README.md"));
    await waitFor(() =>
      expect(screen.getByTestId("editor-active-path")).toHaveTextContent("README.md")
    );
  });

  it("always renders the diff toggle, disabled until the file has a comparable revision (#194)", async () => {
    const user = userEvent.setup();
    const { http, HttpResponse } = await import("msw");
    const { server } = await import("@/test/mocks/server");

    renderPage();

    // No file open: still rendered, just not usable.
    const toggle = screen.getByTestId("editor-diff-toggle");
    expect(toggle).toBeDisabled();

    // A draft file (not under review) keeps it disabled.
    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-README.md")).toBeInTheDocument()
    );
    await user.click(screen.getByTestId("sidebar-file-README.md"));
    await waitFor(() => expect(screen.getByTestId("tiptap-editor")).toBeInTheDocument());
    expect(screen.getByTestId("editor-diff-toggle")).toBeDisabled();

    // Under review with a revision to compare against → enabled.
    server.use(
      http.get("http://localhost:8080/api/stat/*", () =>
        HttpResponse.json({
          path: "docs/intro.md",
          root: "mock-root",
          modified: "2026-05-20T00:00:00Z",
          created: "2026-05-19T00:00:00Z",
          state: "review",
          hasOpenComments: false,
        })
      ),
      http.get("http://localhost:8080/api/revisions/*", ({ request }) => {
        const url = new URL(request.url);
        const id = url.searchParams.get("id");
        if (id) {
          return HttpResponse.json({
            id,
            ts: "2026-05-19T00:00:00Z",
            author: "ai",
            content: "# docs/intro.md\n\nprevious content",
          });
        }
        return HttpResponse.json({
          path: "docs/intro.md",
          root: "mock-root",
          revisions: [{ id: "r-001", ts: "2026-05-19T00:00:00Z", author: "ai" }],
        });
      })
    );

    await user.click(screen.getByTestId("sidebar-dir-docs"));
    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-docs/intro.md")).toBeInTheDocument()
    );
    await user.click(screen.getByTestId("sidebar-file-docs/intro.md"));

    await waitFor(() => expect(screen.getByTestId("editor-diff-toggle")).toBeEnabled());
  });

  it("switches active file via tab click and closes a tab via the close button", async () => {
    const user = userEvent.setup();
    renderPage();

    // Open two files via the sidebar.
    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-README.md")).toBeInTheDocument()
    );
    await user.click(screen.getByTestId("sidebar-file-README.md"));
    await user.click(screen.getByTestId("sidebar-dir-docs"));
    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-docs/intro.md")).toBeInTheDocument()
    );
    await user.click(screen.getByTestId("sidebar-file-docs/intro.md"));
    await waitFor(() => expect(useOpenFiles.getState().files).toHaveLength(2));

    // Tab click switches the active file (covers Tabs onChange).
    await user.click(screen.getByTestId("editor-tab-README.md"));
    await waitFor(() =>
      expect(screen.getByTestId("editor-active-path")).toHaveTextContent("README.md")
    );

    // Close the inactive tab via its close icon — active stays on README.md.
    await user.click(screen.getByTestId("editor-tab-close-docs/intro.md"));
    await waitFor(() => expect(useOpenFiles.getState().files).toHaveLength(1));
    expect(useOpenFiles.getState().files[0].path).toBe("README.md");

    // Close the last tab → store goes empty and editor shows the placeholder.
    await user.click(screen.getByTestId("editor-tab-close-README.md"));
    await waitFor(() =>
      expect(screen.getByTestId("editor-empty-state")).toBeInTheDocument()
    );
    expect(useOpenFiles.getState().files).toEqual([]);
    expect(Object.values(useOpenFiles.getState().activeIdByRoot).filter(Boolean)).toEqual(
      []
    );
  });

  it("shows an error toast and stays on the empty state when the URL path points to a missing file", async () => {
    const { http, HttpResponse } = await import("msw");
    const { server } = await import("@/test/mocks/server");
    server.use(
      http.get("http://localhost:8080/api/files/*", () =>
        HttpResponse.json({ error: "not found" }, { status: 404 })
      )
    );

    renderPage(`/${DEFAULT_ROOT}/missing.md`);

    await waitFor(() => {
      const toasts = useToast.getState().toasts;
      expect(toasts.some((t) => t.severity === "error")).toBe(true);
    });
    expect(screen.getByTestId("editor-empty-state")).toBeInTheDocument();
    expect(Object.values(useOpenFiles.getState().activeIdByRoot).filter(Boolean)).toEqual(
      []
    );
  });

  it("save shows an error toast when the API fails", async () => {
    const user = userEvent.setup();

    // Patch a one-off failing PUT for the next save call.
    const { http, HttpResponse } = await import("msw");
    const { server } = await import("@/test/mocks/server");
    server.use(
      http.put("http://localhost:8080/api/files/*", () =>
        HttpResponse.json({ error: "boom" }, { status: 500 })
      )
    );

    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-README.md")).toBeInTheDocument()
    );
    await user.click(screen.getByTestId("sidebar-file-README.md"));
    await waitFor(() =>
      expect(screen.getByTestId("editor-active-path")).toHaveTextContent("README.md")
    );
    useOpenFiles.getState().updateActiveMarkdown("mock-root", "edited");
    useOpenFiles
      .getState()
      .markFileUserEdited(useOpenFiles.getState().activeIdByRoot["mock-root"]!);

    await user.click(screen.getByTestId("editor-file-menu"));
    await user.click(screen.getByTestId("editor-save"));
    await waitFor(() => {
      const toasts = useToast.getState().toasts;
      expect(toasts.some((t) => t.severity === "error")).toBe(true);
    });
  });
});

// #167 A1–A4: clicking a comment's "対象:" label must jump to it regardless of
// whether CommentHighlight painted a decoration for it — resolved comments
// intentionally have none (#96/#97), so the jump used to key off the (absent)
// `[data-comment-id]` decoration and silently do nothing.
//
// TiptapEditor is mocked out at the top of this file (no real ProseMirror DOM
// mounts through it), so these tests build a standalone real `Editor` and
// hand it to EditorPage via the same `useEditorInstance` store the mocked
// component would otherwise populate. Once installed, EditorPage's own
// "push comments into the editor" effect (`setCommentHighlights`) fires against
// it exactly as it would against the real TiptapEditor instance.
// 選択バブル (#233): 右クリックせずにコメント追加へ入れること。
// TiptapEditor はこのファイル冒頭でモックしてあるので、jump-to-comment の
// テストと同じく本物の Editor を組み立てて useEditorInstance に流し込む。
describe("EditorPage line numbers toggle (#234)", () => {
  beforeEach(() => {
    localStorage.clear();
    useOpenFiles.setState({ files: [], activeIdByRoot: {} });
    useToast.setState({ toasts: [] });
    useConfirm.setState({ pending: null, queue: [] });
    useEditorPrefs.setState({ showLineNumbers: false });
  });

  it("既定は非表示で、トグルすると表示に切り替わる", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByTestId("editor-file-menu"));
    const toggle = await screen.findByTestId("editor-toggle-line-numbers");
    expect(useEditorPrefs.getState().showLineNumbers).toBe(false);

    await user.click(toggle);
    expect(useEditorPrefs.getState().showLineNumbers).toBe(true);

    await user.click(toggle);
    expect(useEditorPrefs.getState().showLineNumbers).toBe(false);
  });

  it("設定は localStorage に保存される", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByTestId("editor-file-menu"));
    await user.click(await screen.findByTestId("editor-toggle-line-numbers"));
    expect(localStorage.getItem("markdown-reviewer-prefs")).toContain(
      '"showLineNumbers":true'
    );
  });
});

describe("EditorPage selection menu (#233)", () => {
  let fakeEditor: Editor | null = null;
  // jsdom has no layout, so posAtCoords is stubbed with the document position
  // the pointer is standing in for.
  let pointerPos: number | null = null;

  beforeEach(() => {
    localStorage.clear();
    useOpenFiles.setState({ files: [], activeIdByRoot: {} });
    useToast.setState({ toasts: [] });
    useConfirm.setState({ pending: null, queue: [] });
    useEditorInstance.setState({ editor: null });
    useUIStore.setState({ isCommentPaneOpen: true });
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    fakeEditor?.destroy();
    fakeEditor = null;
    useEditorInstance.setState({ editor: null });
  });

  function installEditor(html: string): Editor {
    fakeEditor = new Editor({
      extensions: [
        StarterKit.configure({ link: false }),
        CommentHighlight,
        DiffGutter,
        AiEditMarks,
        LineNumberGutter,
      ],
      content: html,
    });
    // jsdom has no layout, so coordsAtPos would throw — feed it a fixed rect
    // so the bubble has something to anchor to.
    fakeEditor.view.coordsAtPos = () => ({
      top: 100,
      bottom: 120,
      left: 50,
      right: 150,
    });
    fakeEditor.view.posAtCoords = () =>
      pointerPos === null ? null : { pos: pointerPos, inside: -1, affinity: 1 };
    useEditorInstance.getState().setEditor(fakeEditor);
    return fakeEditor;
  }

  /** Rests the pointer on the given document position inside the editor. */
  async function hoverAt(ed: Editor, pos: number) {
    pointerPos = pos;
    fireEvent.mouseMove(ed.view.dom, { clientX: 10, clientY: 10 });
  }

  async function openReadme() {
    const user = userEvent.setup();
    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-README.md")).toBeInTheDocument()
    );
    await user.click(screen.getByTestId("sidebar-file-README.md"));
    await waitFor(() =>
      expect(screen.getByTestId("editor-active-path")).toHaveTextContent("README.md")
    );
    return user;
  }

  it("選択の上にポインタを置くとコメント追加が出る", async () => {
    await openReadme();
    const ed = installEditor("<p>SLA遵守率 98%</p>");

    expect(screen.queryByTestId("editor-comment-menu")).not.toBeInTheDocument();

    await act(async () => {
      ed.commands.setTextSelection({ from: 1, to: 5 });
    });
    // Selecting alone does not open it — hover is the only trigger.
    expect(screen.queryByTestId("editor-comment-menu")).not.toBeInTheDocument();

    await hoverAt(ed, 3);
    await waitFor(() =>
      expect(screen.getByTestId("editor-menu-add-comment")).toBeInTheDocument()
    );
  });

  it("選択メニューのコピーで選択範囲をクリップボードへ入れる (#199)", async () => {
    const user = await openReadme();
    const ed = installEditor("<p>SLA遵守率 98%</p>");
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    await act(async () => {
      ed.commands.setTextSelection({ from: 1, to: 5 });
    });
    await hoverAt(ed, 3);
    await user.click(await screen.findByTestId("editor-menu-copy"));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith("SLA遵"));
    expect(screen.queryByTestId("editor-comment-menu")).not.toBeInTheDocument();
  });

  it("選択の外にポインタがあるとメニューは出ない", async () => {
    await openReadme();
    const ed = installEditor("<p>SLA遵守率 98%</p>");

    await act(async () => {
      ed.commands.setTextSelection({ from: 1, to: 5 });
    });
    await hoverAt(ed, 8);

    await act(async () => {
      await new Promise((r) => setTimeout(r, 300));
    });
    expect(screen.queryByTestId("editor-comment-menu")).not.toBeInTheDocument();
  });

  /** Selects "SLA遵" and opens the new-comment draft from the menu. */
  async function openDraft() {
    const user = await openReadme();
    const ed = installEditor("<p>SLA遵守率 98%</p>");
    await act(async () => {
      ed.commands.setTextSelection({ from: 1, to: 5 });
    });
    await hoverAt(ed, 3);
    await user.click(await screen.findByTestId("editor-menu-add-comment"));
    await screen.findByTestId("new-comment-draft");
    return { user, ed };
  }

  const pasteIntoDraft = (text: string) =>
    fireEvent.paste(screen.getByTestId("comment-reply-input"), {
      clipboardData: { getData: () => text },
    });

  it("メニューからコメントを付けると会話欄に下書きが開く (#425)", async () => {
    await openDraft();

    // In the thread column, with the quote — not a popover over the document.
    expect(screen.getByTestId("comment-pane")).toContainElement(
      screen.getByTestId("new-comment-draft")
    );
    expect(screen.getByTestId("new-comment-snippet")).toHaveTextContent("SLA遵");
    expect(screen.getByTestId("comment-pane")).toHaveAttribute("data-focus", "true");
    expect(screen.queryByTestId("comment-composer-popover")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("50 行のログを貼って保存すると、選択時のアンカーで作成して新しいスレッドを選ぶ (#425)", async () => {
    const { http, HttpResponse } = await import("msw");
    const { server } = await import("@/test/mocks/server");
    let posted: Record<string, unknown> | null = null;
    server.use(
      http.post("http://localhost:8080/api/comments/*", async ({ request }) => {
        posted = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ id: "c-900" }, { status: 201 });
      })
    );
    const { user, ed } = await openDraft();

    const log = [
      "$ make test",
      ...Array.from({ length: 49 }, (_, i) => `line ${i}`),
    ].join("\n");
    pasteIntoDraft(log);
    const input = screen.getByTestId("comment-reply-input") as HTMLTextAreaElement;
    expect(input.value.startsWith("```log\n$ make test")).toBe(true);
    expect(input.value).toContain("line 48");
    expect(screen.getByTestId("paste-log-notice")).toBeInTheDocument();

    await user.click(screen.getByTestId("comment-reply-submit"));

    await waitFor(() => expect(posted).not.toBeNull());
    const body = posted as unknown as {
      scope: string;
      body: string;
      anchor: { snippet: string };
    };
    expect(body.scope).toBe("inline");
    expect(body.body).toContain("```log");
    expect(body.body).toContain("line 48");
    expect(body.anchor.snippet).toContain("SLA遵");
    // Selection is cleared and the draft is gone.
    await waitFor(() =>
      expect(screen.queryByTestId("new-comment-draft")).not.toBeInTheDocument()
    );
    expect(ed.state.selection.empty).toBe(true);
  });

  it("保存に失敗したら下書きを残す (#425)", async () => {
    const { http, HttpResponse } = await import("msw");
    const { server } = await import("@/test/mocks/server");
    server.use(
      http.post("http://localhost:8080/api/comments/*", () =>
        HttpResponse.json({ error: "boom" }, { status: 500 })
      )
    );
    const { user } = await openDraft();

    await user.type(screen.getByTestId("comment-reply-input"), "ここ直して");
    await user.click(screen.getByTestId("comment-reply-submit"));

    await waitFor(() =>
      expect(useToast.getState().toasts.some((t) => t.severity === "error")).toBe(true)
    );
    expect(screen.getByTestId("new-comment-draft")).toBeInTheDocument();
    expect(screen.getByTestId("comment-reply-input")).toHaveValue("ここ直して");
  });

  it("保存の応答待ちに ⌘Enter を重ねても作成は 1 回だけ (#425)", async () => {
    const { http, HttpResponse } = await import("msw");
    const { server } = await import("@/test/mocks/server");
    let posts = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    server.use(
      http.post("http://localhost:8080/api/comments/*", async () => {
        posts++;
        await gate;
        return HttpResponse.json({ id: "c-901" }, { status: 201 });
      })
    );
    const { user } = await openDraft();
    await user.type(screen.getByTestId("comment-reply-input"), "ここ直して");

    await user.keyboard("{Meta>}{Enter}{Enter}{/Meta}");
    await waitFor(() => expect(screen.getByTestId("comment-reply-submit")).toBeDisabled());
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    fireEvent.click(screen.getByTestId("comment-reply-submit"));
    await act(async () => {
      release();
    });

    await waitFor(() =>
      expect(screen.queryByTestId("new-comment-draft")).not.toBeInTheDocument()
    );
    expect(posts).toBe(1);
  });

  it("保存中に破棄・作り直した下書きは、遅れて届いた応答で消されない (#425)", async () => {
    const { http, HttpResponse } = await import("msw");
    const { server } = await import("@/test/mocks/server");
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    server.use(
      http.post("http://localhost:8080/api/comments/*", async () => {
        await gate;
        return HttpResponse.json({ id: "c-902" }, { status: 201 });
      })
    );
    const { user, ed } = await openDraft();
    await user.type(screen.getByTestId("comment-reply-input"), "最初");
    await user.click(screen.getByTestId("comment-reply-submit"));
    await waitFor(() => expect(screen.getByTestId("comment-reply-submit")).toBeDisabled());

    // Cancel while the save is out (confirm the discard), then open a new draft.
    await user.click(screen.getByTestId("comment-draft-cancel"));
    const pending = await waitFor(() => {
      const p = useConfirm.getState().pending;
      expect(p).not.toBeNull();
      return p!;
    });
    await act(async () => {
      pending.resolve(true);
    });
    await waitFor(() =>
      expect(screen.queryByTestId("new-comment-draft")).not.toBeInTheDocument()
    );
    await act(async () => {
      ed.commands.setTextSelection({ from: 1, to: 5 });
    });
    await hoverAt(ed, 3);
    await user.click(await screen.findByTestId("editor-menu-add-comment"));
    await screen.findByTestId("new-comment-draft");
    await user.type(screen.getByTestId("comment-reply-input"), "次の下書き");

    await act(async () => {
      release();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 100));
    });

    expect(screen.getByTestId("new-comment-draft")).toBeInTheDocument();
    expect(screen.getByTestId("comment-reply-input")).toHaveValue("次の下書き");
  });

  it("空の下書きはキャンセルで確認なしに捨てる (#425)", async () => {
    const { user } = await openDraft();

    await user.click(screen.getByTestId("comment-draft-cancel"));
    await waitFor(() =>
      expect(screen.queryByTestId("new-comment-draft")).not.toBeInTheDocument()
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("入力のある下書きは Esc で破棄の確認を出し、取り消せば残る (#425)", async () => {
    const { user } = await openDraft();
    await user.type(screen.getByTestId("comment-reply-input"), "書きかけ");

    await user.keyboard("{Escape}");

    // Esc was the composer's: the pane is still in the focus layout.
    expect(screen.getByTestId("comment-pane")).toHaveAttribute("data-focus", "true");
    const pending = await waitFor(() => {
      const p = useConfirm.getState().pending;
      expect(p).not.toBeNull();
      return p!;
    });
    await act(async () => {
      pending.resolve(false);
    });
    expect(screen.getByTestId("new-comment-draft")).toBeInTheDocument();
    expect(screen.getByTestId("comment-reply-input")).toHaveValue("書きかけ");
  });
});

describe("EditorPage comment highlight & rail selection (#304)", () => {
  // #304 removed the hover-preview popover and the click-opens-a-thread
  // popover (#251/#298): the pane is always open, so a highlight's hover
  // has nothing left to preview, and its click always selects that
  // comment's card in the rail instead.
  let fakeEditor: Editor | null = null;

  function installEditor(html: string): Editor {
    fakeEditor = new Editor({
      extensions: [
        StarterKit.configure({ link: false }),
        CommentHighlight,
        DiffGutter,
        AiEditMarks,
        LineNumberGutter,
      ],
      content: html,
    });
    // jsdom has no layout, so coordsAtPos would throw — feed it a fixed rect.
    fakeEditor.view.coordsAtPos = () => ({
      top: 100,
      bottom: 120,
      left: 50,
      right: 150,
    });
    fakeEditor.view.posAtCoords = () => null;
    useEditorInstance.getState().setEditor(fakeEditor);
    return fakeEditor;
  }

  async function openWithComment(comment: CommentJSON) {
    const user = userEvent.setup();
    const { http, HttpResponse } = await import("msw");
    const { server } = await import("@/test/mocks/server");
    server.use(
      http.get("http://localhost:8080/api/stat/*", () =>
        HttpResponse.json({
          path: "README.md",
          root: "mock-root",
          modified: "2026-05-20T00:00:00Z",
          created: "2026-05-19T00:00:00Z",
          state: "review",
          hasOpenComments: comment.status === "open",
        })
      ),
      http.get("http://localhost:8080/api/comments/*", () =>
        HttpResponse.json({
          file: "README.md",
          root: "mock-root",
          summary: { total: 1, by_scope: {}, by_status: {} },
          comments: [comment],
        })
      )
    );
    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-README.md")).toBeInTheDocument()
    );
    await user.click(screen.getByTestId("sidebar-file-README.md"));
    // Wait for the fetched comment to reach the pane (the filter toggle's own
    // count, driven straight off the `comments` prop) rather than for its
    // row/card, which — for an anchored, unresolved comment — #306 now holds
    // out of the rail until the editor exists and its decoration has been
    // measured. Waiting on `comment-context-*` here, before the editor is
    // even installed, would never resolve.
    await waitFor(() =>
      expect(allStatusOption()).toHaveAccessibleName(`全部（1 件）を表示`)
    );
    const ed = installEditor("<h2>実績</h2><p>SLA遵守率 98%</p>");
    // Wait for the page to push the comment into the editor as a decoration.
    await waitFor(() =>
      expect(ed.view.dom.querySelectorAll(".comment-mark").length).toBeGreaterThan(0)
    );
    // Only now — decoration present, anchor measurable — does #306 let the
    // card land in the rail. #312 moved the comment-context row behind
    // selection, so it's no longer a reliable proxy for "the card exists";
    // wait on the card itself instead.
    await waitFor(() =>
      expect(screen.getByTestId("comment-item").getAttribute("data-comment-id")).toBe(
        comment.id
      )
    );
    return { user, ed };
  }

  const openComment: CommentJSON = {
    id: "c-300",
    scope: "inline",
    body: "ここ直して",
    status: "open",
    author: "human",
    anchor: { heading_path: ["## 実績"], snippet: "SLA遵守率 98%", occurrence: 0 },
    context: { heading_path: ["実績"], line_range: [74, 74] },
    orphan: false,
  };

  beforeEach(() => {
    localStorage.clear();
    useOpenFiles.setState({ files: [], activeIdByRoot: {} });
    useToast.setState({ toasts: [] });
    useConfirm.setState({ pending: null, queue: [] });
    useEditorInstance.setState({ editor: null });
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    fakeEditor?.destroy();
    fakeEditor = null;
    useEditorInstance.setState({ editor: null });
  });

  it("4. hovering the highlight shows no comment preview and no menu", async () => {
    const { ed } = await openWithComment(openComment);

    const el = ed.view.dom.querySelector(".comment-mark") as HTMLElement;
    fireEvent.mouseMove(el, { clientX: 10, clientY: 10 });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 300));
    });

    expect(screen.queryByTestId("comment-hover-preview")).not.toBeInTheDocument();
    expect(screen.queryByTestId("editor-comment-menu")).not.toBeInTheDocument();

    fireEvent.mouseLeave(ed.view.dom);
  });

  it("3. clicking the highlight selects the card instead of opening a popover", async () => {
    const { ed } = await openWithComment(openComment);

    const el = ed.view.dom.querySelector(".comment-mark") as HTMLElement;
    fireEvent.click(el, { clientX: 10, clientY: 10 });

    // No popover — the pane already shows the body beside the text.
    expect(screen.queryByTestId("comment-thread-popover")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByTestId("comment-item")).toHaveAttribute("data-selected", "true")
    );
  });

  // #412: the highlight opens the reader without moving the body, and the
  // list brings the selected row into view.
  const scrolledElements = () =>
    vi.mocked(Element.prototype.scrollIntoView).mock
      .instances as unknown as HTMLElement[];
  const inList = (el: HTMLElement) => !!el.closest('[data-testid="comment-list"]');

  it("#412: clicking the highlight shows the comment in the reader and scrolls nothing in the body", async () => {
    const { ed } = await openWithComment(openComment);
    const el = ed.view.dom.querySelector(".comment-mark") as HTMLElement;
    vi.mocked(Element.prototype.scrollIntoView).mockClear();

    fireEvent.click(el, { clientX: 10, clientY: 10 });

    await waitFor(() =>
      expect(screen.getByTestId("comment-reader")).toHaveAttribute(
        "data-comment-id",
        "c-300"
      )
    );
    await act(async () => {
      await new Promise((r) => requestAnimationFrame(r));
      await new Promise((r) => requestAnimationFrame(r));
    });
    const onBody = scrolledElements().filter(
      (n) => ed.view.dom.contains(n) || n.classList.contains("comment-mark") || !inList(n)
    );
    expect(onBody).toHaveLength(0);
  });

  // jsdom lays nothing out: the list box is 0-300, the row sits below it.
  function stubListBoxes() {
    const box = (top: number, bottom: number) =>
      ({
        top,
        bottom,
        left: 0,
        right: 300,
        width: 300,
        height: bottom - top,
        x: 0,
        y: top,
        toJSON() {},
      }) as DOMRect;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement
    ) {
      if (this.dataset.testid === "comment-list") return box(0, 300);
      if (this.dataset.testid === "comment-item") return box(320, 380);
      return box(0, 0);
    });
  }

  it("#412: clicking the highlight scrolls the list (not the page) so the row shows, every time", async () => {
    const { ed } = await openWithComment(openComment);
    const el = ed.view.dom.querySelector(".comment-mark") as HTMLElement;
    stubListBoxes();
    const spy = vi.mocked(Element.prototype.scrollIntoView);
    spy.mockClear();
    const list = screen.getByTestId("comment-list");

    fireEvent.click(el, { clientX: 10, clientY: 10 });
    await waitFor(() => expect(list.scrollTop).toBe(80));

    // Same highlight again: the id is unchanged, the row is revealed again.
    list.scrollTop = 0;
    fireEvent.click(el, { clientX: 10, clientY: 10 });
    await waitFor(() => expect(list.scrollTop).toBe(80));
    // scrollIntoView would also move the ancestors, body and left pane included.
    expect(spy).not.toHaveBeenCalled();
  });

  it("#412: clicking a list row directly does not scroll the list", async () => {
    const { user } = await openWithComment(openComment);
    vi.mocked(Element.prototype.scrollIntoView).mockClear();

    await user.click(await screen.findByTestId("comment-item"));
    await waitFor(() =>
      expect(screen.getByTestId("comment-reader")).toHaveAttribute(
        "data-comment-id",
        "c-300"
      )
    );
    expect(scrolledElements()).toHaveLength(0);
  });

  it("#421: selecting a thread enters focus mode (tree folded, pane widened); Esc restores it", async () => {
    useUIStore.setState({ sidebarPinned: true, focusPaneRatio: 0.5 });
    const { user } = await openWithComment(openComment);
    expect(screen.getByTestId("comment-pane")).toHaveAttribute("data-focus", "false");
    expect(screen.getByTestId("sidebar-resize-handle")).toBeInTheDocument();

    await user.click(await screen.findByTestId("comment-item"));

    await waitFor(() =>
      expect(screen.getByTestId("comment-pane")).toHaveAttribute("data-focus", "true")
    );
    expect(screen.getByTestId("comment-pane")).toHaveStyle({ width: "50%" });
    expect(screen.getByTestId("focus-divider")).toBeInTheDocument();
    expect(screen.queryByTestId("sidebar-resize-handle")).toBeNull();
    // The persisted preference is untouched by the temporary collapse.
    expect(useUIStore.getState().sidebarPinned).toBe(true);

    await user.keyboard("{Escape}");

    await waitFor(() =>
      expect(screen.getByTestId("comment-pane")).toHaveAttribute("data-focus", "false")
    );
    expect(screen.getByTestId("comment-pane")).toHaveStyle({ width: "320px" });
    expect(screen.getByTestId("sidebar-resize-handle")).toBeInTheDocument();
    expect(screen.queryByTestId("focus-divider")).toBeNull();

    // Selecting again re-enters focus mode.
    await user.click(screen.getByTestId("comment-item"));
    await waitFor(() =>
      expect(screen.getByTestId("comment-pane")).toHaveAttribute("data-focus", "true")
    );
  });

  it("#421: the thread list can be folded", async () => {
    await openWithComment(openComment);
    const toggle = await screen.findByTestId("comment-list-collapse-toggle");
    expect(screen.getByTestId("comment-item")).toBeVisible();
    fireEvent.click(toggle);
    expect(screen.getByTestId("comment-item")).not.toBeVisible();
    fireEvent.click(toggle);
    expect(screen.getByTestId("comment-item")).toBeVisible();
  });

  it("#412: a highlight whose row the status filter hides still opens the reader, without scrolling the list", async () => {
    const { user, ed } = await openWithComment(openComment);
    await user.click(screen.getByTestId("comment-filter-done"));
    expect(screen.queryByTestId("comment-item")).toBeNull();
    const el = ed.view.dom.querySelector(".comment-mark") as HTMLElement;
    vi.mocked(Element.prototype.scrollIntoView).mockClear();

    fireEvent.click(el, { clientX: 10, clientY: 10 });

    await waitFor(() =>
      expect(screen.getByTestId("comment-reader")).toHaveAttribute(
        "data-comment-id",
        "c-300"
      )
    );
    expect(scrolledElements()).toHaveLength(0);
    expect(screen.getByTestId("comment-filter-done")).toHaveAttribute(
      "aria-pressed",
      "true"
    );
  });

  it("4. the open icon's badge counts unresolved comments and is absent at 0 (#389)", async () => {
    const { user } = await openWithComment(openComment);
    await user.click(screen.getByTestId("comment-pane-close"));
    expect(screen.getByTestId("comment-pane-open-badge")).toHaveTextContent("1");
    await user.click(screen.getByTestId("comment-pane-open"));
  });

  it("5. clicking a highlight while closed opens the pane and selects the card (#389)", async () => {
    const { user, ed } = await openWithComment(openComment);
    await user.click(screen.getByTestId("comment-pane-close"));
    expect(screen.getByTestId("comment-pane")).not.toBeVisible();

    const el = ed.view.dom.querySelector(".comment-mark") as HTMLElement;
    fireEvent.click(el, { clientX: 10, clientY: 10 });

    await waitFor(() => expect(screen.getByTestId("comment-pane")).toBeVisible());
    await waitFor(() =>
      expect(screen.getByTestId("comment-item")).toHaveAttribute("data-selected", "true")
    );
    expect(screen.queryByTestId("comment-pane-open")).not.toBeInTheDocument();
  });

  it("an unsent reply draft survives closing and reopening the pane (#389)", async () => {
    const { user } = await openWithComment(openComment);
    await user.click(await screen.findByTestId("comment-item"));
    await user.type(await screen.findByTestId("comment-reply-input"), "書きかけ");

    await user.click(screen.getByTestId("comment-pane-close"));
    expect(screen.getByTestId("comment-pane")).not.toBeVisible();
    await user.click(screen.getByTestId("comment-pane-open"));

    expect(screen.getByTestId("comment-pane")).toBeVisible();
    expect(screen.getByTestId("comment-reply-input")).toHaveValue("書きかけ");
  });

  it("moves focus to the open icon on close and back to the close icon on open (#389)", async () => {
    const user = await (async () => {
      const u = userEvent.setup();
      renderPage();
      await waitFor(() =>
        expect(screen.getByTestId("sidebar-file-README.md")).toBeInTheDocument()
      );
      await u.click(screen.getByTestId("sidebar-file-README.md"));
      await screen.findByTestId("comment-pane");
      return u;
    })();

    screen.getByTestId("comment-pane-close").focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.getByTestId("comment-pane-open")).toHaveFocus());

    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.getByTestId("comment-pane-close")).toHaveFocus());
  });

  it("keyboard Enter on the highlight also selects the card", async () => {
    const { ed } = await openWithComment(openComment);

    await waitFor(() => {
      const el = ed.view.dom.querySelector(".comment-mark") as HTMLElement;
      expect(el).toHaveAttribute("tabindex", "0");
      fireEvent.keyDown(el, { key: "Enter" });
      expect(screen.getByTestId("comment-item")).toHaveAttribute("data-selected", "true");
    });
  });

  // #438: a new-comment draft covers the reader, so picking another thread
  // has to leave the draft — the same way its cancel button does.
  async function openWithDraft() {
    const opened = await openWithComment(openComment);
    await act(async () => {
      opened.ed.commands.setTextSelection({ from: 5, to: 8 });
    });
    await opened.user.click(screen.getByTestId("editor-add-comment"));
    await screen.findByTestId("new-comment-draft");
    return opened;
  }

  const expectReaderOn = (id: string) =>
    waitFor(() =>
      expect(screen.getByTestId("comment-reader")).toHaveAttribute("data-comment-id", id)
    );

  it("#438: 空の下書きを開いたまま一覧の行を選ぶと、確認なしに下書きを閉じてそのコメントを表示する", async () => {
    const { user } = await openWithDraft();

    await user.click(screen.getByTestId("comment-item"));

    await expectReaderOn("c-300");
    expect(screen.queryByTestId("new-comment-draft")).not.toBeInTheDocument();
    expect(useConfirm.getState().pending).toBeNull();
  });

  it("#438: 空の下書きを開いたまま本文のハイライトを押しても、そのコメントを表示する", async () => {
    const { ed } = await openWithDraft();

    const el = ed.view.dom.querySelector(".comment-mark") as HTMLElement;
    fireEvent.click(el, { clientX: 10, clientY: 10 });

    await expectReaderOn("c-300");
    expect(screen.queryByTestId("new-comment-draft")).not.toBeInTheDocument();
  });

  it("#438: 入力のある下書きは破棄の確認を出し、続けるなら下書きも選択も残す", async () => {
    const { user } = await openWithDraft();
    await user.type(screen.getByTestId("comment-reply-input"), "書きかけ");

    await user.click(screen.getByTestId("comment-item"));

    const pending = await waitFor(() => {
      const p = useConfirm.getState().pending;
      expect(p).not.toBeNull();
      return p!;
    });
    await act(async () => {
      pending.resolve(false);
    });
    expect(screen.getByTestId("comment-reply-input")).toHaveValue("書きかけ");
    expect(screen.getByTestId("comment-item")).toHaveAttribute("data-selected", "false");
  });

  it("#438: 入力のある下書きで新着返信バッジを押し、編集を続けるなら新着は確認済みにしない", async () => {
    const acknowledge = vi.fn();
    agentOverride.current = (a) => ({
      ...a,
      status: { state: "idle" },
      newReplies: new Map([["c-300", 1]]),
      acknowledge,
    });
    try {
      const { user } = await openWithDraft();
      await user.type(screen.getByTestId("comment-reply-input"), "書きかけ");

      await user.click(screen.getByTestId("editor-agent-new-replies"));
      await waitFor(() => expect(useConfirm.getState().pending).not.toBeNull());
      await act(async () => {
        useConfirm.getState().resolve(false);
      });
      expect(acknowledge).not.toHaveBeenCalled();
      expect(screen.getByTestId("comment-reply-input")).toHaveValue("書きかけ");

      await user.click(screen.getByTestId("editor-agent-new-replies"));
      await waitFor(() => expect(useConfirm.getState().pending).not.toBeNull());
      await act(async () => {
        useConfirm.getState().resolve(true);
      });
      await expectReaderOn("c-300");
      expect(acknowledge).toHaveBeenCalledTimes(1);
    } finally {
      agentOverride.current = null;
    }
  });

  it("#438: 入力のある下書きは破棄を選ぶと、選んだコメントを表示する", async () => {
    const { user } = await openWithDraft();
    await user.type(screen.getByTestId("comment-reply-input"), "書きかけ");

    await user.click(screen.getByTestId("comment-item"));

    const pending = await waitFor(() => {
      const p = useConfirm.getState().pending;
      expect(p).not.toBeNull();
      return p!;
    });
    await act(async () => {
      pending.resolve(true);
    });
    await expectReaderOn("c-300");
    expect(screen.queryByTestId("new-comment-draft")).not.toBeInTheDocument();
  });

  // #444: starting a comment on another range replaces the draft, so it has to
  // ask first when there is text to lose.
  async function commentOnAnotherRange(opened: Awaited<ReturnType<typeof openWithDraft>>) {
    await act(async () => {
      opened.ed.commands.setTextSelection({ from: 1, to: 3 });
    });
    await opened.user.click(screen.getByTestId("editor-add-comment"));
  }

  it("#444: 空の下書きのまま別の範囲にコメントすると、確認なしにその範囲の下書きに替える", async () => {
    const opened = await openWithDraft();
    const before = screen.getByTestId("new-comment-snippet").textContent;

    await commentOnAnotherRange(opened);

    await waitFor(() =>
      expect(screen.getByTestId("new-comment-snippet").textContent).not.toBe(before)
    );
    expect(useConfirm.getState().pending).toBeNull();
  });

  it("#444: 入力のある下書きで別の範囲にコメントすると確認を出し、続けるなら入力と範囲を残す", async () => {
    const opened = await openWithDraft();
    const before = screen.getByTestId("new-comment-snippet").textContent;
    await opened.user.type(screen.getByTestId("comment-reply-input"), "書きかけ");

    await commentOnAnotherRange(opened);

    await waitFor(() => expect(useConfirm.getState().pending).not.toBeNull());
    await act(async () => {
      useConfirm.getState().resolve(false);
    });
    expect(screen.getByTestId("comment-reply-input")).toHaveValue("書きかけ");
    expect(screen.getByTestId("new-comment-snippet").textContent).toBe(before);
  });

  it("#444: 入力のある下書きで別の範囲にコメントし、破棄を選ぶとその範囲の空の下書きになる", async () => {
    const opened = await openWithDraft();
    const before = screen.getByTestId("new-comment-snippet").textContent;
    await opened.user.type(screen.getByTestId("comment-reply-input"), "書きかけ");

    await commentOnAnotherRange(opened);

    await waitFor(() => expect(useConfirm.getState().pending).not.toBeNull());
    await act(async () => {
      useConfirm.getState().resolve(true);
    });
    await waitFor(() =>
      expect(screen.getByTestId("new-comment-snippet").textContent).not.toBe(before)
    );
    expect(screen.getByTestId("comment-reply-input")).toHaveValue("");
  });
});

/** The element the editor body was scrolled to. Selecting a comment also
 *  scrolls its card into view in the pane's list, which comes first. */
function editorScrollTarget(spy: { mock: { instances: unknown[] } }): HTMLElement {
  const el = (spy.mock.instances as HTMLElement[]).find(
    (e) => !e.closest('[data-testid="comment-list"]')
  );
  if (!el) throw new Error("the editor body was not scrolled");
  return el;
}

describe("EditorPage jump to comment (#167)", () => {
  let fakeEditor: Editor | null = null;

  function installFakeEditor(html: string): Editor {
    // Mirrors the extension set EditorPage's other effects rely on
    // (DiffGutter's setDiffGutter command) on top of CommentHighlight.
    fakeEditor = new Editor({
      extensions: [
        StarterKit.configure({ link: false }),
        CommentHighlight,
        DiffGutter,
        AiEditMarks,
        LineNumberGutter,
      ],
      content: html,
    });
    // #326: the rail measures a *resolved* comment's position through
    // `view.coordsAtPos` — it paints no decoration to read a DOM rect from.
    // jsdom has no layout (coordsAtPos throws "target.getClientRects is not a
    // function"), so without this stub every resolved comment below would
    // count as unmeasured and be dropped from the rail, leaving these jump
    // tests no card to click. Only the stub's presence matters here, not its
    // value — same idiom as the selection-bubble helpers above.
    fakeEditor.view.coordsAtPos = () => ({
      top: 0,
      bottom: 0,
      left: 0,
      right: 0,
    });
    useEditorInstance.getState().setEditor(fakeEditor);
    return fakeEditor;
  }

  function useComments(comments: CommentJSON[]) {
    return async () => {
      const { http, HttpResponse } = await import("msw");
      const { server } = await import("@/test/mocks/server");
      server.use(
        http.get("http://localhost:8080/api/stat/*", () =>
          HttpResponse.json({
            path: "README.md",
            root: "mock-root",
            modified: "2026-05-20T00:00:00Z",
            created: "2026-05-19T00:00:00Z",
            state: "review",
            hasOpenComments: comments.some((c) => c.status === "open"),
          })
        ),
        http.get("http://localhost:8080/api/comments/*", () =>
          HttpResponse.json({
            file: "README.md",
            root: "mock-root",
            summary: { total: comments.length, by_scope: {}, by_status: {} },
            comments,
          })
        )
      );
    };
  }

  async function openReadmeWithComments(comments: CommentJSON[]) {
    const user = userEvent.setup();
    await useComments(comments)();
    renderPage();

    await waitFor(() =>
      expect(screen.getByTestId("sidebar-file-README.md")).toBeInTheDocument()
    );
    await user.click(screen.getByTestId("sidebar-file-README.md"));
    // The list shows 未解決 by default (#253) and several of these fixtures are
    // resolved, so widen the filter before waiting for their rows.
    await waitFor(() => expect(statusCombobox()).toBeInTheDocument());
    await user.click(screen.getByTestId("comment-filter-all"));
    // Comments are only fetched once the file is under review — wait for the
    // fetch to actually land before touching the editor. This used to wait
    // for each comment's `comment-context-*` row instead, but #306 now holds
    // an anchored, unresolved comment out of the rail until the editor
    // exists and its decoration has been measured — waiting on the row here
    // (before any editor is installed) would never resolve for one. The
    // filter toggle's count is driven straight off the `comments` prop, so
    // it's a readiness signal independent of rail placement; callers that
    // need a specific row to exist wait for it themselves after installing
    // their editor.
    await waitFor(() =>
      expect(allStatusOption()).toHaveAccessibleName(
        `全部（${comments.length} 件）を表示`
      )
    );
    return user;
  }

  beforeEach(() => {
    localStorage.clear();
    useOpenFiles.setState({ files: [], activeIdByRoot: {} });
    useToast.setState({ toasts: [] });
    useConfirm.setState({ pending: null, queue: [] });
    useEditorInstance.setState({ editor: null });
    // jsdom does not implement scrollIntoView.
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    fakeEditor?.destroy();
    fakeEditor = null;
    useEditorInstance.setState({ editor: null });
  });

  it("A1: jumps to a resolved comment's anchor even though it has no decoration", async () => {
    const comment: CommentJSON = {
      id: "c-011",
      scope: "inline",
      body: "ここ直しました",
      status: "resolved",
      anchor: { heading_path: ["## 実績"], snippet: "SLA遵守率 98%", occurrence: 0 },
      context: { heading_path: ["実績"], line_range: [74, 74] },
      orphan: false,
    };
    const user = await openReadmeWithComments([comment]);

    const ed = installFakeEditor("<h2>実績</h2><p>SLA遵守率 98%</p>");
    await waitFor(() =>
      // Resolved comments paint no persistent decoration (#96/#97).
      expect(ed.view.dom.querySelectorAll('[data-comment-id="c-011"]')).toHaveLength(0)
    );

    const scrollSpy = vi.mocked(Element.prototype.scrollIntoView);
    // #326: a resolved comment's card is now measurement-gated like an open
    // one (the rail reads its position from the comment's anchors, since it
    // paints no decoration), so it appears one rAF after the editor is
    // installed rather than on the first render — wait for it.
    await user.click(await screen.findByTestId("comment-item"));
    await user.click(await screen.findByTestId("comment-reader-jump"));

    await waitFor(() => expect(scrollSpy).toHaveBeenCalled());
    // Assert *which* element was scrolled to: the live anchor position, not
    // some unrelated node — resolveAnchorInDoc + domAtPos must have landed on
    // the paragraph carrying the anchor's snippet.
    const scrolledEl = editorScrollTarget(scrollSpy) as HTMLElement;
    expect(scrolledEl.textContent).toContain("SLA遵守率 98%");

    // A transient flash decoration takes the place of the (absent) persistent
    // comment-mark decoration.
    await waitFor(() =>
      expect(ed.view.dom.querySelectorAll(".comment-flash.is-flash")).toHaveLength(1)
    );
    // The resolved comment's persistent highlight is still not resurrected.
    expect(ed.view.dom.querySelectorAll(".comment-mark")).toHaveLength(0);
  });

  it("#411: clicking a list row shows the comment in the reader and does not scroll the body", async () => {
    const comment: CommentJSON = {
      id: "c-020",
      scope: "inline",
      body: "ここ直して",
      status: "open",
      anchor: { heading_path: ["## 実績"], snippet: "SLA遵守率 98%", occurrence: 0 },
      context: { heading_path: ["実績"], line_range: [74, 74] },
      orphan: false,
    };
    const user = await openReadmeWithComments([comment]);
    const ed = installFakeEditor("<h2>実績</h2><p>SLA遵守率 98%</p>");
    await waitFor(() =>
      expect(ed.view.dom.querySelectorAll('[data-comment-id="c-020"]')).toHaveLength(1)
    );
    const scrollSpy = vi.mocked(Element.prototype.scrollIntoView);
    scrollSpy.mockClear();

    await user.click(await screen.findByTestId("comment-item"));
    await waitFor(() =>
      expect(screen.getByTestId("comment-reader")).toHaveAttribute(
        "data-comment-id",
        "c-020"
      )
    );
    expect(screen.getByTestId("comment-reader")).toHaveTextContent("ここ直して");
    // Let any (wrongly) scheduled jump run before asserting there was none.
    await act(async () => {
      await new Promise((r) => requestAnimationFrame(r));
      await new Promise((r) => requestAnimationFrame(r));
    });
    const onBody = (scrollSpy.mock.instances as HTMLElement[]).filter(
      (el) =>
        ed.view.dom.contains(el) ||
        el.classList.contains("comment-mark") ||
        !el.closest('[data-testid="comment-list"]')
    );
    expect(onBody).toHaveLength(0);
  });

  it("A2: jumps to an open comment's decoration and flashes it (regression)", async () => {
    const comment: CommentJSON = {
      id: "c-020",
      scope: "inline",
      body: "ここ直して",
      status: "open",
      anchor: { heading_path: ["## 実績"], snippet: "SLA遵守率 98%", occurrence: 0 },
      context: { heading_path: ["実績"], line_range: [74, 74] },
      orphan: false,
    };
    const user = await openReadmeWithComments([comment]);

    const ed = installFakeEditor("<h2>実績</h2><p>SLA遵守率 98%</p>");
    await waitFor(() =>
      expect(ed.view.dom.querySelectorAll('[data-comment-id="c-020"]')).toHaveLength(1)
    );
    const decorated = ed.view.dom.querySelector<HTMLElement>(
      '[data-comment-id="c-020"]'
    )!;
    // #306: the rail only draws this row once EditorPage's anchor measurement
    // actually reflects the decoration above (an async rAF measurement, not
    // synchronous with it appearing) — wait for that too before clicking.
    // #312 moved the comment-context row behind selection, so the card
    // itself (still rendered regardless of selection) is what's waited on.
    await waitFor(() =>
      expect(screen.getByTestId("comment-item").getAttribute("data-comment-id")).toBe(
        "c-020"
      )
    );

    const scrollSpy = vi.mocked(Element.prototype.scrollIntoView);
    await user.click(screen.getByTestId("comment-item"));
    await user.click(await screen.findByTestId("comment-reader-jump"));

    await waitFor(() => expect(scrollSpy).toHaveBeenCalled());
    expect(editorScrollTarget(scrollSpy)).toBe(decorated);
    expect(decorated.classList.contains("is-flash")).toBe(true);
    // The existing decoration-based flash is used — no transient flash decoration.
    expect(ed.view.dom.querySelectorAll(".comment-flash")).toHaveLength(0);
  });

  it("A3: does nothing (no throw, no scroll) when no anchor resolves", async () => {
    const comment: CommentJSON = {
      id: "c-030",
      scope: "inline",
      body: "もう無い場所を指してる",
      status: "open",
      anchor: {
        heading_path: [],
        snippet: "vanished text no longer present",
        occurrence: 0,
      },
      context: { heading_path: [], line_range: [10, 10] },
      orphan: false,
    };
    // #306: an open, non-orphan comment whose anchor text genuinely isn't in
    // the current document paints no decoration — same as any other
    // not-yet-measured anchor from the rail's point of view — so it no
    // longer lands a `comment-context-*` row to click at all (case 1/2:
    // never measured, it stays excluded rather than
    // drawn at a wrong position). That is exactly the same "no anchor
    // resolves" state ケース 5 already drives through the comment_id deep
    // link instead of a rail click, so this reaches the same guard in
    // handleJumpToComment through that route.
    await useComments([comment])();
    const scrollSpy = vi.mocked(Element.prototype.scrollIntoView);
    renderPage(`/${DEFAULT_ROOT}/README.md?comment_id=c-030`);
    installFakeEditor("<h2>実績</h2><p>SLA遵守率 98%</p>");

    await waitFor(() => {
      expect(screen.getByTestId("editor-active-path")).toHaveTextContent("README.md");
    });
    expect(scrollSpy).not.toHaveBeenCalled();
  });

  it("A4: multi-anchor comment scrolls to the earliest (smallest from) anchor", async () => {
    const comment: CommentJSON = {
      id: "c-040",
      scope: "cross_section",
      body: "セクションをまたぐコメント",
      status: "resolved",
      anchors: [
        { heading_path: ["## A"], snippet: "first", occurrence: 0 },
        { heading_path: ["## B"], snippet: "second", occurrence: 0 },
      ],
      context: null,
      orphan: false,
    };
    const user = await openReadmeWithComments([comment]);
    const ed = installFakeEditor(
      "<h2>A</h2><p>first target</p><h2>B</h2><p>second target</p>"
    );

    const scrollSpy = vi.mocked(Element.prototype.scrollIntoView);
    // #326: a resolved comment's card is now measurement-gated like an open
    // one (the rail reads its position from the comment's anchors, since it
    // paints no decoration), so it appears one rAF after the editor is
    // installed rather than on the first render — wait for it.
    await user.click(await screen.findByTestId("comment-item"));
    await user.click(await screen.findByTestId("comment-reader-jump"));

    await waitFor(() => expect(scrollSpy).toHaveBeenCalled());
    const scrolledEl = editorScrollTarget(scrollSpy) as HTMLElement;
    // "first" precedes "second" in document order, so its anchor has the
    // smaller `from` and must be the one scrolled to.
    expect(scrolledEl.textContent).toContain("first");

    // Both anchors resolve, so both get flashed.
    await waitFor(() =>
      expect(ed.view.dom.querySelectorAll(".comment-flash.is-flash")).toHaveLength(2)
    );
  });

  it("A5: flashes anchor and anchors together for a multi-line inline comment", async () => {
    // #162's shape: the first selected block lives in `anchor`, the rest in
    // `anchors`. Treating the two as mutually exclusive would flash only the
    // first block and, if `anchor` ever resolved later in the document than an
    // entry in `anchors`, would scroll to the wrong place.
    const comment: CommentJSON = {
      id: "c-041",
      scope: "inline",
      body: "複数行に付けたコメント",
      status: "resolved",
      anchor: { heading_path: ["## A"], snippet: "first", occurrence: 0 },
      anchors: [{ heading_path: ["## B"], snippet: "second", occurrence: 0 }],
      context: null,
      orphan: false,
    };
    const user = await openReadmeWithComments([comment]);
    const ed = installFakeEditor(
      "<h2>A</h2><p>first target</p><h2>B</h2><p>second target</p>"
    );

    const scrollSpy = vi.mocked(Element.prototype.scrollIntoView);
    // #326: a resolved comment's card is now measurement-gated like an open
    // one (the rail reads its position from the comment's anchors, since it
    // paints no decoration), so it appears one rAF after the editor is
    // installed rather than on the first render — wait for it.
    await user.click(await screen.findByTestId("comment-item"));
    await user.click(await screen.findByTestId("comment-reader-jump"));

    await waitFor(() => expect(scrollSpy).toHaveBeenCalled());
    expect((editorScrollTarget(scrollSpy) as HTMLElement).textContent).toContain("first");
    await waitFor(() =>
      expect(ed.view.dom.querySelectorAll(".comment-flash.is-flash")).toHaveLength(2)
    );
  });

  // #328: the server resolves anchors against the raw markdown lines, the
  // editor against the rendered document. A comment the editor cannot place
  // used to fall out of the pane entirely — no card, no badge, no
  // above/below count — while the header kept counting it.
  describe("unresolvable anchors surface as 位置不明 (#328)", () => {
    const unplaceable = (): CommentJSON => ({
      id: "c-050",
      scope: "inline",
      body: "表の行にアンカーしたコメント",
      status: "resolved",
      // The raw-markdown table row the anchor contract forbids: the rendered
      // document splits the cells into separate nodes, so this exact text
      // exists nowhere in it and cannot resolve.
      anchor: {
        heading_path: ["## production（本番移行）"],
        snippet: "| 手段 | インターコム |",
        occurrence: 0,
      },
      context: { heading_path: ["## production（本番移行）"], line_range: [19, 19] },
      // The server says it IS anchored — that disagreement is the bug.
      orphan: false,
    });

    it("badges a comment the editor cannot place, even though the server reports it anchored", async () => {
      await openReadmeWithComments([unplaceable()]);
      // "mock content" is the mocked README.md body (see the files handler),
      // so this doc is recognizably the active file's — the verdict counts.
      // The table below carries the anchor's cells as separate nodes, which
      // is exactly why the raw-row snippet resolves nowhere.
      installFakeEditor(
        "<p>mock content</p><table><tbody><tr><td>手段</td><td>インターコム</td></tr></tbody></table>"
      );

      const badge = await screen.findByTestId("orphan-comment-badge");
      expect(badge).toHaveTextContent(/^1$/);
    });

    it("withholds the verdict while the editor still holds another file's document", async () => {
      await openReadmeWithComments([unplaceable()]);
      // The tab-switch window: comments for the new file have landed but
      // TiptapEditor has not replaced the document yet, so every anchor would
      // fail against it. None of this text is in the active file's markdown,
      // which is how the guard tells the two apart.
      installFakeEditor("<p>まったく別のファイルの本文です</p>");

      await act(async () => {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        await new Promise((resolve) => requestAnimationFrame(resolve));
      });
      expect(screen.queryByTestId("orphan-comment-badge")).toBeNull();
    });

    // #396: a refetch nulls commentsLoadedForPath until it lands. A recompute
    // in that window used to rebuild the verdicts empty, and an unchanged
    // response never re-triggered one, so the badge sat at 0.
    it("keeps the badge while comments are being refetched (#396)", async () => {
      const { http, HttpResponse } = await import("msw");
      const { server } = await import("@/test/mocks/server");
      class MockEventSource {
        static instances: MockEventSource[] = [];
        onopen: (() => void) | null = null;
        onerror: (() => void) | null = null;
        onmessage: ((e: MessageEvent<string>) => void) | null = null;
        url: string;
        constructor(url: string) {
          this.url = url;
          MockEventSource.instances.push(this);
        }
        emitMessage(data: unknown) {
          this.onmessage?.({ data: JSON.stringify(data) } as MessageEvent<string>);
        }
        close() {}
      }
      vi.stubGlobal("EventSource", MockEventSource);
      const nextFrames = () =>
        act(async () => {
          await new Promise((resolve) => requestAnimationFrame(resolve));
          await new Promise((resolve) => requestAnimationFrame(resolve));
        });

      try {
        const comments = [unplaceable()];
        await openReadmeWithComments(comments);
        const ed = installFakeEditor(
          "<p>mock content</p><table><tbody><tr><td>手段</td><td>インターコム</td></tr></tbody></table>"
        );
        expect(await screen.findByTestId("orphan-comment-badge")).toHaveTextContent(
          /^1$/
        );

        // Hold the refetch open so the window stays observable.
        let release: () => void = () => {};
        const gate = new Promise<void>((resolve) => {
          release = resolve;
        });
        server.use(
          http.get("http://localhost:8080/api/comments/*", async () => {
            await gate;
            return HttpResponse.json({
              file: "README.md",
              root: "mock-root",
              summary: { total: comments.length, by_scope: {}, by_status: {} },
              comments,
            });
          })
        );
        act(() => {
          MockEventSource.instances[0].emitMessage({
            kind: "comments",
            root: "mock-root",
            path: "README.md",
          });
        });
        await nextFrames();
        // A transaction mid-refetch (any edit / selection change) recomputes.
        act(() => {
          ed.view.dispatch(ed.state.tr);
        });
        await nextFrames();
        expect(screen.getByTestId("orphan-comment-badge")).toHaveTextContent(/^1$/);

        release();
        await nextFrames();
        await nextFrames();
        expect(screen.getByTestId("orphan-comment-badge")).toHaveTextContent(/^1$/);
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });

  describe("comment_id deeplink (STEP 3)", () => {
    // The jump runs a few frames after the comments land — on a slow CI
    // runner that alone can use up waitFor's 1s default.
    const DEEPLINK_JUMP_WAIT = { timeout: 3000 };

    it("ケース 3: comment_id 付きで開く → ジャンプする", async () => {
      const comment: CommentJSON = {
        id: "c-001",
        scope: "inline",
        body: "対象のコメント",
        status: "open",
        anchor: { heading_path: ["## Title"], snippet: "hello world", occurrence: 0 },
        context: { heading_path: ["Title"], line_range: [2, 2] },
        orphan: false,
      };
      await useComments([comment])();

      const scrollSpy = vi.mocked(Element.prototype.scrollIntoView);
      renderPage(`/${DEFAULT_ROOT}/README.md?comment_id=c-001`);
      installFakeEditor("<h2>Title</h2><p>hello world</p>");

      await waitFor(() => {
        expect(scrollSpy).toHaveBeenCalled();
      }, DEEPLINK_JUMP_WAIT);
      const scrolledEl = editorScrollTarget(scrollSpy) as HTMLElement;
      expect(scrolledEl.textContent).toContain("hello world");
    });

    it("ペインを閉じて保存していても、comment_id 付きで開くとペインが開きカードが選択される (#389)", async () => {
      const comment: CommentJSON = {
        id: "c-001",
        scope: "inline",
        body: "対象のコメント",
        status: "open",
        anchor: { heading_path: ["## Title"], snippet: "hello world", occurrence: 0 },
        context: { heading_path: ["Title"], line_range: [2, 2] },
        orphan: false,
      };
      await useComments([comment])();
      useUIStore.setState({ isCommentPaneOpen: false });

      try {
        renderPage(`/${DEFAULT_ROOT}/README.md?comment_id=c-001`);
        installFakeEditor("<h2>Title</h2><p>hello world</p>");

        await waitFor(
          () => expect(screen.getByTestId("comment-pane")).toBeVisible(),
          DEEPLINK_JUMP_WAIT
        );
        await waitFor(
          () =>
            expect(screen.getByTestId("comment-item")).toHaveAttribute(
              "data-selected",
              "true"
            ),
          DEEPLINK_JUMP_WAIT
        );
        expect(screen.getByTestId("comment-reader")).toHaveAttribute(
          "data-comment-id",
          "c-001"
        );
      } finally {
        useUIStore.setState({ isCommentPaneOpen: true });
      }
    });

    it("ペインを閉じて保存していても、ジャンプはペインが開いた後に行われる (#413)", async () => {
      const comment: CommentJSON = {
        id: "c-001",
        scope: "inline",
        body: "対象のコメント",
        status: "open",
        anchor: { heading_path: ["## Title"], snippet: "hello world", occurrence: 0 },
        context: { heading_path: ["Title"], line_range: [2, 2] },
        orphan: false,
      };
      await useComments([comment])();
      useUIStore.setState({ isCommentPaneOpen: false });
      // Pane display at each scroll: it changes the body's width, so the
      // scroll position must be computed once the pane is already open.
      const paneDisplayAtScroll: string[] = [];
      const scrollSpy = vi.mocked(Element.prototype.scrollIntoView);
      scrollSpy.mockImplementation(() => {
        const pane = screen.queryByTestId("comment-pane");
        paneDisplayAtScroll.push(pane ? getComputedStyle(pane).display : "absent");
      });

      try {
        renderPage(`/${DEFAULT_ROOT}/README.md?comment_id=c-001`);
        installFakeEditor("<h2>Title</h2><p>hello world</p>");

        await waitFor(
          () => expect(paneDisplayAtScroll.length).toBeGreaterThan(0),
          DEEPLINK_JUMP_WAIT
        );
        expect(paneDisplayAtScroll[0]).toBe("flex");
      } finally {
        scrollSpy.mockImplementation(() => {});
        useUIStore.setState({ isCommentPaneOpen: true });
      }
    });

    it("ケース 4: 存在しない comment_id", async () => {
      const comment: CommentJSON = {
        id: "c-001",
        scope: "inline",
        body: "対象のコメント",
        status: "open",
        anchor: { heading_path: ["## Title"], snippet: "hello world", occurrence: 0 },
        context: { heading_path: ["Title"], line_range: [2, 2] },
        orphan: false,
      };
      await useComments([comment])();

      const scrollSpy = vi.mocked(Element.prototype.scrollIntoView);
      renderPage(`/${DEFAULT_ROOT}/README.md?comment_id=does-not-exist`);
      installFakeEditor("<h2>Title</h2><p>hello world</p>");

      await waitFor(() => {
        expect(screen.getByTestId("editor-active-path")).toHaveTextContent("README.md");
      });
      expect(scrollSpy).not.toHaveBeenCalled();
    });

    it("ケース 5: orphan な comment_id", async () => {
      const comment: CommentJSON = {
        id: "c-001",
        scope: "inline",
        body: "孤立したコメント",
        status: "open",
        anchor: { heading_path: ["## Gone"], snippet: "missing snippet", occurrence: 0 },
        context: { heading_path: ["Gone"], line_range: [2, 2] },
        orphan: true,
      };
      await useComments([comment])();

      const scrollSpy = vi.mocked(Element.prototype.scrollIntoView);
      renderPage(`/${DEFAULT_ROOT}/README.md?comment_id=c-001`);
      installFakeEditor("<h2>Title</h2><p>hello world</p>");

      await waitFor(() => {
        expect(screen.getByTestId("editor-active-path")).toHaveTextContent("README.md");
      });
      expect(scrollSpy).not.toHaveBeenCalled();
    });

    it("ケース 6: comment_id なし（既存動作の回帰確認）", async () => {
      const comment: CommentJSON = {
        id: "c-001",
        scope: "inline",
        body: "対象のコメント",
        status: "open",
        anchor: { heading_path: ["## Title"], snippet: "hello world", occurrence: 0 },
        context: { heading_path: ["Title"], line_range: [2, 2] },
        orphan: false,
      };
      await useComments([comment])();

      const scrollSpy = vi.mocked(Element.prototype.scrollIntoView);
      renderPage(`/${DEFAULT_ROOT}/README.md`);
      installFakeEditor("<h2>Title</h2><p>hello world</p>");

      await waitFor(() => {
        expect(screen.getByTestId("editor-active-path")).toHaveTextContent("README.md");
      });
      expect(scrollSpy).not.toHaveBeenCalled();
    });

    it("P1: preserves comment_id deeplink until the matching activePath's comments finish loading", async () => {
      const comment: CommentJSON = {
        id: "c-001",
        scope: "inline",
        body: "対象のコメント",
        status: "open",
        anchor: { heading_path: ["## Title"], snippet: "hello world", occurrence: 0 },
        context: { heading_path: ["Title"], line_range: [2, 2] },
        orphan: false,
      };
      await useComments([comment])();

      const scrollSpy = vi.mocked(Element.prototype.scrollIntoView);
      renderPage(`/${DEFAULT_ROOT}/README.md?comment_id=c-001`);
      installFakeEditor("<h2>Title</h2><p>hello world</p>");

      await waitFor(() => {
        expect(scrollSpy).toHaveBeenCalled();
      }, DEEPLINK_JUMP_WAIT);
      const scrolledEl = editorScrollTarget(scrollSpy) as HTMLElement;
      expect(scrolledEl.textContent).toContain("hello world");
    });
  });
});
