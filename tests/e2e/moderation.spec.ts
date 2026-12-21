import { expect, test } from "@playwright/test";

test("right-click moderation submits Matrix actions and hides power levels after demotion", async ({ page }) => {
  const server = "https://moderation.example.test";
  const room = "!moderation:example.test";
  const admin = "@admin:example.test";
  const member = "@member:example.test";
  const headers = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization, content-type",
    "access-control-allow-methods": "GET, POST, PUT, OPTIONS",
  };
  let power = { users: { [admin]: 100 } as Record<string, number>, kick: 50, ban: 50, redact: 50 };
  let membership = "join";
  let revision = 1;
  const actions: string[] = [];
  const memberContent = () => ({ membership, displayname: "Room member" });
  const event = (type: string, id: string, content: object, sender: string, state_key?: string) => ({
    type, event_id: `$${id}`, room_id: room, sender, origin_server_ts: Date.now(), content,
    ...(state_key !== undefined ? { state_key } : {}),
  });

  await page.route(`${server}/**`, async (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    const method = route.request().method();
    const respond = (json: object, status = 200) => route.fulfill({ json, status, headers });
    if (method === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (pathname.endsWith("/versions")) return respond({ versions: ["v1.15", "v1.20"] });
    if (/auth_metadata|auth_issuer/u.test(pathname)) return respond({ errcode: "M_UNRECOGNIZED" }, 404);
    if (pathname.endsWith("/login")) return respond(method === "GET" ? { flows: [{ type: "m.login.password" }] }
      : { access_token: "fixture", user_id: admin, device_id: "MODERATION" });
    if (pathname.endsWith("/whoami")) return respond({ user_id: admin, device_id: "MODERATION" });
    if (pathname.endsWith("/sync")) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      const since = searchParams.get("since");
      const first = !since;
      const rooms = {
        join: { [room]: {
          state: { events: [
            ...(first ? [
              event("m.room.create", "create", { room_version: "11" }, admin, ""),
              event("m.room.name", "name", { name: "Moderation room" }, admin, ""),
              event("m.room.member", "admin", { membership: "join", displayname: "Admin" }, admin, admin),
            ] : []),
            event("m.room.power_levels", `power-${revision}`, power, admin, ""),
            event("m.room.member", `member-${membership}`, memberContent(), member, member),
          ] },
          timeline: { events: first ? [event("m.room.message", "message", { msgtype: "m.text", body: "Right click this message" }, member)] : [], limited: false },
          summary: { "m.joined_member_count": 2 },
          ephemeral: { events: [] },
        } },
      };
      return respond({ next_batch: String(revision), rooms: since === String(revision) ? {} : rooms });
    }
    if (pathname.endsWith("/members")) return respond({ chunk: [
      event("m.room.member", "member-list", memberContent(), member, member),
    ] });
    if (/\/state\/m\.room\.power_levels\/?$/u.test(pathname)) {
      if (method === "GET") return respond(power);
      power = route.request().postDataJSON();
      return respond({ event_id: `$power-${++revision}` });
    }
    if (decodeURIComponent(pathname).endsWith(`/state/m.room.member/${member}`)) return respond(memberContent());
    const memberAction = pathname.match(/\/(kick|ban|unban)$/u)?.[1];
    if (memberAction) {
      expect(route.request().postDataJSON().user_id).toBe(member);
      actions.push(memberAction);
      membership = memberAction === "ban" ? "ban" : "leave";
      revision++;
      return respond({});
    }
    if (pathname.endsWith("/m.ignored_user_list")) return respond({ ignored_users: {} });
    if (pathname.endsWith("/keys/upload")) return respond({ one_time_key_counts: {} });
    return respond({});
  });

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  await page.getByLabel("Server address").fill(server);
  await page.getByLabel("Username or account address").fill("admin");
  await page.getByLabel("Password", { exact: true }).fill("fixture");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Chat" })).toBeVisible({ timeout: 12_000 });
  const message = page.getByRole("article").getByText("Right click this message", { exact: true });
  await expect(message).toBeVisible();
  const menu = page.getByRole("menu", { name: "Moderate Room member" });

  async function apply(action: string) {
    await message.click({ button: "right" });
    await menu.getByRole("menuitem", { name: action, exact: true }).click();
    await page.getByRole("button", { name: `Confirm ${action.toLowerCase()}` }).click();
    await expect(page.getByRole("dialog", { name: `${action} Room member?` })).toBeHidden();
  }

  await expect(message.locator("xpath=ancestor::article")).toHaveAttribute("aria-keyshortcuts", "F10 Shift+F10");
  await message.hover();
  await page.mouse.down({ button: "right" });
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await page.mouse.up({ button: "right" });
  await expect(menu).toContainText("Power level 0");
  await expect(menu.getByRole("menuitem", { name: "Kick" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem", { name: "Ban" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  await page.getByRole("button", { name: "Conversation details" }).click();
  {
    const details = page.getByRole("dialog", { name: "Moderation room" });
    const roster = details.getByRole("list", { name: "Participants in Moderation room" });
    await roster.getByText("Room member", { exact: true }).click({ button: "right" });
    await expect(menu.getByRole("menuitem", { name: "Kick" })).toBeVisible();
    await details.getByRole("heading", { name: "Moderation room", exact: true }).click();
    await expect(menu).toBeHidden();
    await details.getByRole("button", { name: "Done" }).click();
  }

  await apply("Mute");
  expect(power.users[member]).toBe(-1);
  await apply("Unmute");
  expect(power.users[member]).toBeUndefined();
  await apply("Kick");
  await apply("Ban");
  await apply("Unban");
  expect(actions).toEqual(["kick", "ban", "unban"]);

  await page.getByRole("button", { name: "Conversation details" }).click();
  const details = page.getByRole("dialog", { name: "Moderation room" });
  await details.getByText("Room moderation", { exact: true }).click();
  const load = details.getByRole("button", { name: "Load members and permissions" });
  await load.click();
  await expect(details.getByText("Power required for room actions", { exact: true })).toBeVisible();
  power = { ...power, users: {} };
  membership = "join";
  revision++;
  await expect(details.getByText("Power required for room actions", { exact: true })).toHaveCount(0);
  await expect(details.getByRole("searchbox", { name: "Filter room members" })).toBeVisible();
  await expect(details.getByText("Room member", { exact: true }).last()).toBeVisible();
  await expect(details.getByText(/· Power/u)).toHaveCount(0);
  await details.getByRole("button", { name: "Done" }).click();
  await message.click({ button: "right" });
  await expect(page.getByText("No moderation actions available.")).toBeVisible();
  await expect(page.getByText(/Power level \d/u)).toHaveCount(0);
});
