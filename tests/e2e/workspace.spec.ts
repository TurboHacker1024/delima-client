import { expect, test } from "@playwright/test";

test("uses a flat chat list, publishes presence, and manages Matrix room and account tools", async ({ page }) => {
  const server = "https://workspace.example.test";
  const room = "!workspace:example.test";
  const space = "!space:example.test";
  const group = "!group:example.test";
  const matrixRoom = "!matrix:example.test";
  const matrixUser = "@person:matrix.org";
  const invited = "!invited:example.test";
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
    event("parent", "m.space.parent", { via: ["example.test"] }, user, space),
  ];
  const reply = event("reply", "m.room.message", {
    msgtype: "m.text", body: "A reply from another client",
    "m.relates_to": { rel_type: "m.thread", event_id: "$root" },
  }, sender);
  const syncStates: Array<string | null> = [];
  let presenceRevision = 0;
  let sentPresenceRevision = 0;
  let presenceSupported = true;
  let statusMessage = "At my desk";
  let spaceTypeRequests = 0;
  const remotePresence = (presence: string, status?: string) => ({
    events: [{ type: "m.presence", sender, content: { presence, status_msg: status } }],
  });
  let keyword = "";
  let roomActions: unknown[] | undefined;
  let invitationState: "waiting" | "invited" | "declined" = "waiting";

  await page.route(`${server}/**`, async (route) => {
    const request = route.request();
    const path = decodeURIComponent(new URL(request.url()).pathname);
    const method = request.method();
    const respond = (json: object, status = 200) => route.fulfill({ json, status, headers: cors });
    if (method === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (path.endsWith(`/profile/${user}`)) return respond({ displayname: "Alex" });
    if (path.endsWith("/devices")) return respond({ devices: [{ device_id: "WORKSPACE", display_name: "This test device" }] });
    if (path.endsWith("/pushers")) return respond({ pushers: [] });
    if (path.endsWith(`/rooms/${space}/hierarchy`)) return respond({ rooms: [
      { room_id: space, name: "Project Space", room_type: "m.space" },
      { room_id: room, name: "Workspace room" },
    ] });
    if (path.endsWith("/capabilities")) return respond({ capabilities: { "m.change_password": { enabled: false }, "m.3pid_changes": { enabled: false }, "m.room_versions": { default: "11", available: { "11": "stable" } } } });
    if (path.endsWith("/account/3pid")) return respond({ threepids: [{ medium: "email", address: "alex@example.test" }] });
    if (path.endsWith("/versions")) return respond({ versions: ["v1.15", "v1.20"] });
    if (/auth_metadata|auth_issuer/u.test(path)) return respond({ errcode: "M_UNRECOGNIZED" }, 404);
    if (path.endsWith("/login")) return respond(method === "GET" ? { flows: [{ type: "m.login.password" }] }
      : { access_token: "fixture", user_id: user, device_id: "WORKSPACE" });
    if (path.endsWith("/whoami")) return respond({ user_id: user, device_id: "WORKSPACE" });
    if (path.endsWith("/sync")) {
      await new Promise((resolve) => setTimeout(resolve, 120));
      const params = new URL(request.url()).searchParams;
      syncStates.push(params.get("set_presence"));
      const since = params.get("since");
      if (since) {
        if (presenceRevision !== sentPresenceRevision) {
          sentPresenceRevision = presenceRevision;
          return respond({ next_batch: `presence-${presenceRevision}`, presence: remotePresence(presenceRevision === 3 ? "offline" : "unavailable", presenceRevision === 1 ? "Do not disturb" : undefined) });
        }
        if (invitationState === "invited" && since !== "invited") return respond({
          next_batch: "invited",
          rooms: { invite: { [invited]: { invite_state: { events: [
            { type: "m.room.name", sender, state_key: "", content: { name: "Late invitation" } },
            { type: "m.room.member", sender, state_key: user, content: { membership: "invite" } },
          ] } } } },
        });
        if (invitationState === "declined" && since !== "declined") return respond({
          next_batch: "declined",
          rooms: { leave: { [invited]: {
            state: { events: [] },
            timeline: { events: [event("declined", "m.room.member", { membership: "leave" }, user, user, invited)], limited: false },
          } } },
        });
        return respond({ next_batch: since, rooms: {} });
      }
      return respond({ next_batch: "fixture", presence: { events: [
        ...remotePresence("online").events,
        { type: "m.presence", sender: matrixUser, content: { presence: "offline" } },
      ] }, rooms: { join: {
        [room]: { state: { events: state }, timeline: { events: [root], limited: false }, summary: { "m.joined_member_count": 2 } },
        [matrixRoom]: { state: { events: [
          event("matrix-create", "m.room.create", { room_version: "11" }, user, "", matrixRoom),
          event("matrix-name", "m.room.name", { name: "Matrix.org person" }, user, "", matrixRoom),
          event("matrix-self", "m.room.member", { membership: "join", displayname: "Alex" }, user, user, matrixRoom),
          event("matrix-person", "m.room.member", { membership: "join", displayname: "Matrix person" }, matrixUser, matrixUser, matrixRoom),
        ] }, timeline: { events: [], limited: false }, summary: { "m.joined_member_count": 2 } },
        [space]: { state: { events: [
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
    if (path.endsWith(`/rooms/${invited}/leave`)) { invitationState = "declined"; return respond({}); }
    if (path.endsWith(`/rooms/${space}/state/m.room.create/`) || path.endsWith(`/rooms/${space}/state/m.room.create`)) {
      spaceTypeRequests++;
      return respond({ room_version: "11", type: "m.space" });
    }
    if (path.includes("/presence/") && path.endsWith("/status")) {
      if (method === "GET") return respond({ presence: "online", status_msg: statusMessage });
      if (!presenceSupported) return respond({ errcode: "M_UNRECOGNIZED", error: "Unsupported" }, 404);
      statusMessage = String(request.postDataJSON().status_msg ?? "");
    }
    if (path.endsWith("/event/$root")) return respond(root);
    if (path.includes("/relations/$root/")) return respond({ chunk: [reply] });
    if (path.endsWith("/m.ignored_user_list")) return respond({ errcode: "M_UNKNOWN", error: "Try again" }, 503);
    if (path.endsWith("/members")) return respond({ chunk: state.filter(({ type }) => type === "m.room.member") });
    if (path.endsWith("/m.room.pinned_events") && method === "GET") return respond({ pinned: [] });
    if (path.endsWith("/keys/upload")) return respond({ one_time_key_counts: {} });
    if (path.endsWith(`/pushrules/global/room/${room}/actions`) && method === "PUT") {
      roomActions = request.postDataJSON().actions;
      return respond({});
    }
    if (path.endsWith(`/pushrules/global/room/${room}`)) {
      if (method === "PUT") roomActions = request.postDataJSON().actions;
      if (method === "DELETE") roomActions = undefined;
      return respond({});
    }
    if (path.endsWith("/pushrules/")) return respond({ global: {
      room: roomActions ? [{ rule_id: room, enabled: true, default: false, actions: roomActions }] : [],
      content: keyword ? [{ rule_id: "keyword", pattern: keyword, enabled: true, actions: ["notify"] }] : [],
      override: [{ rule_id: ".m.rule.invite_for_me", default: true, enabled: true, actions: ["notify", { set_tweak: "sound", value: "default" }] }],
    } });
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
  const chats = page.getByRole("listbox", { name: "Conversations" });
  await expect(chats.getByRole("option", { name: /^Workspace room, Available/u })).toBeVisible({ timeout: 12_000 });
  const matrixChat = chats.getByRole("option", { name: /^Matrix\.org person/u });
  await expect(matrixChat).toBeVisible();
  await expect(matrixChat).not.toHaveAttribute("aria-label", /Offline/u);
  await expect(matrixChat.locator('span[class*="presence_offline"]')).toHaveCount(0);
  const chatAvatar = chats.locator('span[title="Workspace room · Available"]');
  const chatPresence = chatAvatar.locator('span[class*="presence_available"]');
  await expect(chatAvatar).toHaveCSS("width", "38px");
  await expect(chatAvatar).toHaveCSS("height", "38px");
  await expect(chatPresence).toHaveCSS("width", "16px");
  await expect(chatPresence).toHaveCSS("height", "16px");
  const ownAvatar = page.getByRole("button", { name: "Open account menu" }).locator('span[title="Alex · Available"]');
  await expect(ownAvatar).toHaveCSS("width", "28px");
  await expect(ownAvatar.locator('span[class*="presence_available"]')).toHaveCSS("width", "16px");
  await expect.poll(() => spaceTypeRequests).toBe(1);
  await expect(chats.getByRole("option", { name: /Project Space/u })).toHaveCount(0);
  await page.getByRole("button", { name: "Spaces and room directory" }).click();
  const directory = page.getByRole("dialog", { name: "Room browser" });
  await expect(directory.getByRole("button", { name: "Public directory" })).toBeVisible();
  await expect(directory.getByRole("textbox", { name: "Space name" })).toHaveCount(0);
  await directory.getByRole("button", { name: "New Space" }).click();
  await expect(directory.getByRole("textbox", { name: "Space name" })).toBeFocused();
  await expect(directory.getByRole("checkbox", { name: /Public Space/ })).not.toBeChecked();
  await directory.getByRole("button", { name: "Cancel" }).click();
  await directory.getByRole("listitem").filter({ hasText: "Project Space" }).getByRole("button", { name: "Open" }).click();
  await expect(directory.getByRole("listitem").filter({ hasText: "Workspace room" })).toBeVisible();
  await directory.getByRole("button", { name: "Close" }).click();
  expect(syncStates[0]).toBe("online");
  await expect.poll(() => syncStates.at(-1)).toBe("online");
  await page.getByRole("button", { name: "Open account menu" }).click();
  const menu = page.getByRole("menu", { name: "Account menu" });
  await expect(menu.getByRole("menuitemradio", { name: "Online" }).locator('span[class*="statusSwatch"]')).toHaveCSS("width", "16px");
  await expect(menu.getByRole("menuitemradio", { name: "Online" }).locator('span[class*="statusSwatch"]')).toHaveCSS("height", "16px");
  const glyph = async (name: string) => menu.getByRole("menuitemradio", { name, exact: true }).locator('span[class*="statusSwatch"]').evaluate((el) => {
    const before = getComputedStyle(el, "::before");
    const after = getComputedStyle(el, "::after");
    return { before: before.content, beforeWidth: before.width, beforeHeight: before.height, beforeTransform: before.transform,
      after: after.content, afterWidth: after.width, afterTransform: after.transform };
  });
  expect((await glyph("Online")).before).toBe("none");
  expect(await glyph("Idle")).toMatchObject({ before: '""', beforeWidth: "2px", beforeHeight: "5px", after: '""', afterWidth: "4px" });
  expect(await glyph("Do not disturb")).toMatchObject({ before: '""', beforeWidth: "8px", beforeHeight: "3px", after: "none" });
  const offlineGlyph = await glyph("Offline");
  expect(offlineGlyph).toMatchObject({ before: '""', beforeWidth: "8px", beforeHeight: "2px", after: '""' });
  expect(offlineGlyph.beforeTransform).not.toBe(offlineGlyph.afterTransform);
  await page.emulateMedia({ forcedColors: "active" });
  const forcedColors = await menu.getByRole("menuitemradio", { name: "Offline", exact: true }).locator('span[class*="statusSwatch"]').evaluate((el) => ({
    dot: getComputedStyle(el).backgroundColor,
    mark: getComputedStyle(el, "::before").backgroundColor,
  }));
  expect(forcedColors.dot).not.toBe(forcedColors.mark);
  await page.emulateMedia({ forcedColors: "none" });
  await menu.getByRole("menuitemradio", { name: "Do not disturb" }).click();
  await expect.poll(() => syncStates.at(-1)).toBe("unavailable");
  await expect.poll(() => requests.find(({ path, body }) =>
    path.includes("/presence/") && body.status_msg === "Do not disturb")?.body.presence).toBe("unavailable");
  presenceRevision = 1;
  await expect(chats.getByRole("option", { name: /^Workspace room, Do not disturb/u })).toBeVisible();
  presenceRevision = 2;
  await expect(chats.getByRole("option", { name: /^Workspace room, Idle/u })).toBeVisible();
  const awayDot = chats.locator('span[title="Workspace room · Idle"] span[class*="presence_away"]');
  await expect(awayDot).toHaveCSS("width", "16px");
  expect(await awayDot.evaluate((el) => getComputedStyle(el, "::before").height)).toBe("5px");
  presenceRevision = 3;
  await expect(chats.getByRole("option", { name: /^Workspace room, Offline/u })).toBeVisible();
  const offlineDot = chats.locator('span[title="Workspace room · Offline"] span[class*="presence_offline"]');
  expect(await offlineDot.evaluate((el) => getComputedStyle(el, "::before").width)).toBe("8px");
  await menu.getByRole("menuitemradio", { name: "Idle" }).click();
  await expect.poll(() => requests.filter(({ path }) => path.includes("/presence/")).at(-1)?.body)
    .toEqual({ presence: "unavailable", status_msg: "At my desk" });
  await menu.getByRole("menuitemradio", { name: "Offline" }).click();
  await expect.poll(() => syncStates.at(-1)).toBe("offline");
  await expect.poll(() => requests.filter(({ path }) => path.includes("/presence/")).at(-1)?.body.presence).toBe("offline");
  presenceSupported = false;
  await menu.getByRole("menuitemradio", { name: "Do not disturb" }).click();
  await expect(menu.getByText("Your homeserver doesn’t support setting presence here.")).toBeVisible();
  await expect(menu.getByRole("menuitemradio", { name: "Do not disturb" })).toBeChecked();
  await page.keyboard.press("Escape");
  await chats.getByRole("option", { name: /^Workspace room/u }).hover();
  const quickMenu = page.getByRole("button", { name: "More options for Workspace room" });
  await quickMenu.click();
  await page.getByRole("menuitem", { name: "Mute notifications (mentions only)" }).click();
  await expect.poll(() => roomActions).toEqual(["dont_notify"]);
  await expect(chats.locator('[title="Notifications limited"]')).toBeVisible();
  await quickMenu.click();
  await page.getByRole("menuitem", { name: "Unmute notifications" }).click();
  await expect.poll(() => roomActions).toEqual(["notify", { set_tweak: "sound", value: "default" }]);
  await expect(chats.locator('[title="Notifications limited"]')).toHaveCount(0);
  await chats.getByRole("option", { name: /^Workspace room/u }).click();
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
  const settingsNav = page.getByRole("navigation", { name: "Settings pages" });
  await settingsNav.getByRole("button", { name: "Notifications" }).click();
  const account = page.getByRole("main", { name: "Settings" });
  await account.getByLabel("Keyword or phrase").fill("incident");
  await account.getByRole("button", { name: "Add keyword" }).click();
  await expect(account.getByText("incident", { exact: true })).toBeVisible();
  await expect(account.getByText("No push notification destinations registered.")).toBeVisible();
  await account.getByText("Overrides (1)", { exact: true }).click();
  await account.getByRole("combobox", { name: "Action for Invitations" }).selectOption("silent");
  await expect.poll(() => requests.find(({ path }) => path.endsWith("/.m.rule.invite_for_me/actions"))?.body).toEqual({
    actions: ["dont_notify", { set_tweak: "sound", value: "default" }],
  });

  await settingsNav.getByRole("button", { name: "Account" }).click();
  await expect(account.getByRole("textbox", { name: "Display name" })).toHaveValue("Alex");
  await expect(account.getByText("Your homeserver disables password changes through Matrix clients.")).toBeVisible();
  await account.getByText("Linked email addresses and phone numbers", { exact: true }).click();
  await expect(account.getByText("alex@example.test")).toBeVisible();
  await expect(account.getByRole("button", { name: "Remove", exact: true })).toHaveCount(0);
  await settingsNav.getByRole("button", { name: "Matrix server" }).click();
  await expect(account.getByText("v1.15, v1.20", { exact: true })).toBeVisible();
  await settingsNav.getByRole("button", { name: "Devices" }).click();
  await expect(account.getByText("This test device (current)")).toBeVisible();
  await expect(account.getByRole("button", { name: /^Load / })).toHaveCount(0);
  await page.getByRole("button", { name: "Chat", exact: true }).click();
  await page.getByRole("option", { name: /^Group room/ }).click();
  await page.getByRole("button", { name: "Conversation details" }).click();
  const groupDetails = page.getByRole("dialog", { name: "Group room" });
  await groupDetails.getByRole("button", { name: "Leave room", exact: true }).click();
  await groupDetails.getByRole("button", { name: "Confirm leave room" }).click();
  await expect(chats.getByRole("option", { name: /^Group room/u })).toHaveCount(0);
  invitationState = "invited";
  const invitation = page.getByRole("complementary", { name: "Pending chat invitations" });
  await expect(invitation).toContainText("Late invitation");
  await invitation.getByRole("button", { name: "Review invitation" }).click();
  await page.getByRole("dialog", { name: "Chat invitations" }).getByRole("button", { name: "Decline" }).click();
  await expect(invitation).toHaveCount(0);
});
