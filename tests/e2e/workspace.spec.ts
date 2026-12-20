import { expect, test } from "@playwright/test";

test("browses Spaces and submits threads, pins, reports, and account keywords", async ({ page }) => {
  const server = "https://workspace.example.test";
  const room = "!workspace:example.test";
  const space = "!space:example.test";
  const group = "!group:example.test";
  const user = "@alex:example.test";
  const sender = "@jamie:example.test";
  const requests: Array<{ path: string; body: Record<string, unknown> }> = [];
  const cors = {
    "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
  };
  const event = (id: string, type: string, content: object, senderId = user, state_key?: string, roomId = room) => ({
    event_id: `$${id}`, type, content, sender: senderId, room_id: roomId, origin_server_ts: Date.now(), state_key,
  });
  const root = event("root", "m.room.message", { msgtype: "m.text", body: "A topic worth discussing" }, sender);
  const state = [
    event("create", "m.room.create", { room_version: "11" }, user, ""),
    event("name", "m.room.name", { name: "Workspace room" }, user, ""),
    event("alex", "m.room.member", { membership: "join", displayname: "Alex" }, user, user),
    event("jamie", "m.room.member", { membership: "join", displayname: "Jamie" }, sender, sender),
    event("power", "m.room.power_levels", { users: { [user]: 100 } }, user, ""),
  ];
  const reply = event("reply", "m.room.message", {
    msgtype: "m.text", body: "A reply from another client",
    "m.relates_to": { rel_type: "m.thread", event_id: "$root" },
  }, sender);
  let keyword = "";

  await page.route(`${server}/**`, async (route) => {
    const request = route.request();
    const path = decodeURIComponent(new URL(request.url()).pathname);
    const method = request.method();
    const respond = (json: object, status = 200) => route.fulfill({ json, status, headers: cors });
    if (method === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (path.endsWith("/versions")) return respond({ versions: ["v1.15", "v1.20"] });
    if (/auth_metadata|auth_issuer/u.test(path)) return respond({ errcode: "M_UNRECOGNIZED" }, 404);
    if (path.endsWith("/login")) return respond(method === "GET" ? { flows: [{ type: "m.login.password" }] }
      : { access_token: "fixture", user_id: user, device_id: "WORKSPACE" });
    if (path.endsWith("/whoami")) return respond({ user_id: user, device_id: "WORKSPACE" });
    if (path.endsWith("/sync")) {
      await new Promise((resolve) => setTimeout(resolve, 120));
      if (new URL(request.url()).searchParams.has("since")) return respond({ next_batch: "fixture", rooms: {} });
      return respond({ next_batch: "fixture", rooms: { join: {
        [room]: { state: { events: state }, timeline: { events: [root], limited: false }, summary: { "m.joined_member_count": 2 } },
        [space]: { state: { events: [
          event("space-create", "m.room.create", { room_version: "11", type: "m.space" }, user, "", space),
          event("space-name", "m.room.name", { name: "Project Space" }, user, "", space),
          event("space-alex", "m.room.member", { membership: "join" }, user, user, space),
        ] } },
        [group]: { state: { events: [
          event("group-create", "m.room.create", { room_version: "11" }, user, "", group),
          event("group-name", "m.room.name", { name: "Group room" }, user, "", group),
          event("group-alex", "m.room.member", { membership: "join" }, user, user, group),
        ] }, timeline: { events: [], limited: false }, summary: { "m.joined_member_count": 3 } },
      } } });
    }
    if (path.endsWith("/hierarchy")) return respond({ rooms: [
      { room_id: space, name: "Project Space", room_type: "m.space" }, { room_id: room, name: "Workspace room" },
    ] });
    if (path.endsWith("/publicRooms")) return respond({ chunk: [{ room_id: "!public:example.test", name: "Public room" }] });
    if (path.endsWith("/event/$root")) return respond(root);
    if (path.includes("/relations/$root/")) return respond({ chunk: [reply] });
    if (path.endsWith("/m.ignored_user_list")) return respond({ ignored_users: {} });
    if (path.endsWith("/members")) return respond({ chunk: state.filter(({ type }) => type === "m.room.member") });
    if (path.endsWith("/m.room.pinned_events") && method === "GET") return respond({ pinned: [] });
    if (path.endsWith("/keys/upload")) return respond({ one_time_key_counts: {} });
    if (path.endsWith("/pushrules/")) return respond({ global: { content: keyword ? [{ rule_id: "keyword", pattern: keyword, enabled: true, actions: ["notify"] }] : [] } });
    if (method !== "GET" && request.postData()) {
      const body = request.postDataJSON();
      if (path.includes("/pushrules/global/content/")) keyword = String(body.pattern);
      requests.push({ path, body });
    }
    return respond({ event_id: "$written" });
  });

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  await page.getByLabel("Server address").fill(server);
  await page.getByLabel("Username or account address").fill("alex");
  await page.getByLabel("Password", { exact: true }).fill("fixture");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: "Spaces and room directory" })).toBeVisible({ timeout: 12_000 });
  await page.getByRole("button", { name: "Spaces and room directory" }).click();
  const browser = page.getByRole("dialog", { name: "Room browser" });
  await browser.getByRole("listitem").filter({ hasText: "Project Space" }).getByRole("button", { name: "Open" }).click();
  await expect(browser.getByRole("heading", { name: "Project Space" })).toBeVisible();
  await browser.getByRole("button", { name: "Public directory" }).click();
  await expect(browser.getByText("Public room", { exact: true })).toBeVisible();
  await browser.getByRole("button", { name: "Close" }).click();
  await page.getByRole("option", { name: /^Workspace room/ }).click();
  const message = page.getByRole("article").filter({ hasText: "A topic worth discussing" });
  await message.hover();
  await message.getByRole("button", { name: "Message tools" }).click();
  const tools = page.getByRole("dialog", { name: "Message tools" });
  await tools.getByRole("button", { name: "Thread", exact: true }).click();
  await expect(tools.getByText("A reply from another client")).toBeVisible();
  await tools.getByLabel("Thread reply").fill("Reply from Delima");
  await tools.getByRole("button", { name: "Send thread reply" }).click();
  await expect.poll(() => requests.some(({ body }) => body.body === "Reply from Delima" &&
    (body["m.relates_to"] as { rel_type?: string } | undefined)?.rel_type === "m.thread")).toBe(true);
  await tools.getByRole("button", { name: "Pin", exact: true }).click();
  await expect(tools.getByText("Message pinned.")).toBeVisible();
  expect(requests.some(({ path, body }) => path.includes("m.room.pinned_events") && JSON.stringify(body.pinned) === '["$root"]')).toBe(true);
  await tools.getByRole("button", { name: "Report", exact: true }).click();
  await tools.getByLabel("Reason for report").fill("Test report");
  await tools.getByRole("button", { name: "Submit report" }).click();
  await expect(tools.getByText("Report sent to your homeserver.")).toBeVisible();
  expect(requests.some(({ path, body }) => path.endsWith("/report/$root") && body.reason === "Test report")).toBe(true);
  await tools.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Profile, sessions, and keywords" }).click();
  const account = page.getByRole("dialog", { name: "Matrix account" });
  await account.getByLabel("Keyword or phrase").fill("incident");
  await account.getByRole("button", { name: "Add keyword" }).click();
  await expect(account.getByText("incident", { exact: true })).toBeVisible();
  await account.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "Chat", exact: true }).click();
  await page.getByRole("option", { name: /^Group room/ }).click();
  await page.getByRole("button", { name: "Open Matrix group call" }).click();
  const call = page.getByRole("dialog", { name: "Matrix group call" });
  await expect(call.getByRole("region", { name: "MatrixRTC call controls" })).toBeVisible({ timeout: 20_000 });
  await call.getByRole("button", { name: "Close", exact: true }).first().click();
  await expect(call).toBeHidden();
});
