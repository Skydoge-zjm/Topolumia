import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { server } from "../../vitest-setup";
import { api, initializeProjectContext, projectId, setProjectId } from "./api";

describe("frontend API client", () => {
  it("uses the MSW boundary for typed JSON requests", async () => {
    server.use(
      http.get("/api/frontend-test", () => HttpResponse.json({ ok: true })),
    );
    await expect(api<{ ok: boolean }>("/api/frontend-test")).resolves.toEqual({
      ok: true,
    });
  });


  it("keeps project requests bound to the browser tab that selected the project", async () => {
    const key = "research-workbench-project";
    sessionStorage.removeItem(key);
    localStorage.setItem(key, "project-a");
    initializeProjectContext();
    localStorage.setItem(key, "project-b");

    let requestedProjectId: string | null = null;
    server.use(
      http.get("/api/project-scope-test", ({ request }) => {
        requestedProjectId = request.headers.get("x-rw-project-id");
        return HttpResponse.json({ ok: true });
      }),
    );
    await api("/api/project-scope-test");
    expect(projectId()).toBe("project-a");
    expect(requestedProjectId).toBe("project-a");

    setProjectId("project-c");
    await api("/api/project-scope-test");
    expect(projectId()).toBe("project-c");
    expect(requestedProjectId).toBe("project-c");

    sessionStorage.removeItem(key);
    localStorage.removeItem(key);
  });
});
