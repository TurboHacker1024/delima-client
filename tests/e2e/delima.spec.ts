import { expect, test, type Page } from "@playwright/test";

const DEMO_SERVER = "https://matrix.example.com";
const DEMO_USERNAME = "alex";
const DEMO_PASSWORD = "demo-password";

async function openDelima(page: Page): Promise<void> {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: /Welcome back|Chat/ }),
  ).toBeVisible();
}

async function signIn(page: Page): Promise<void> {
  await openDelima(page);
  await page.getByLabel("Server address").fill(DEMO_SERVER);
  await page.getByLabel("Username or account address").fill(DEMO_USERNAME);
  await page.getByLabel("Password").fill(DEMO_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Chat" })).toBeVisible();
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();
}

function conversationOption(page: Page, name: string) {
  return page
    .getByRole("listbox", { name: "Conversations" })
    .getByRole("option", { name: new RegExp(`^${name}(?:,|$)`) });
}

function composer(page: Page, conversationName: string) {
  return page.getByRole("textbox", {
    name: `Message ${conversationName}`,
  });
}

async function delimaStoreCounts(page: Page): Promise<Record<string, number>> {
  return page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("delima-matrix-client");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    const storeNames = [
      "sessions",
      "drafts",
      "conversations",
      "timelines",
      "metadata",
    ].filter((name) => database.objectStoreNames.contains(name));
    const transaction = database.transaction(storeNames, "readonly");
    const entries = await Promise.all(
      storeNames.map(
        (name) =>
          new Promise<readonly [string, number]>((resolve, reject) => {
            const request = transaction.objectStore(name).count();
            request.onerror = () => reject(request.error);
            request.onsuccess = () => resolve([name, request.result] as const);
          }),
      ),
    );
    database.close();
    return Object.fromEntries(entries);
  });
}

test("authentication restores a controlled session and loads its conversations", async ({
  page,
}) => {
  await test.step("1. Login validates the server address and signs in successfully", async () => {
    await openDelima(page);
    await expect(page.getByLabel("Server address")).toHaveValue("");
    await expect(page.getByLabel("Username or account address")).toHaveValue("");
    await expect(page.getByLabel("Password")).toHaveValue("");
    await page.getByLabel("Server address").fill("http://matrix.example.com");
    await page.getByLabel("Username or account address").fill(DEMO_USERNAME);
    await page.getByLabel("Password").fill(DEMO_PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();

    await expect(page.getByRole("alert")).toContainText(
      "Use HTTPS unless the server is running on this device.",
    );
    await expect(page.getByLabel("Server address")).toBeFocused();

    await page.getByLabel("Server address").fill(DEMO_SERVER);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("heading", { name: "Chat" })).toBeVisible();
    await expect(page.getByText("Connected", { exact: true })).toBeVisible();
  });

  await test.step("2. Session restoration returns to the signed-in shell after reload", async () => {
    await page.reload();
    await expect(page.getByRole("heading", { name: "Chat" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Welcome back" })).toHaveCount(0);
    await expect(page.getByText("Connected", { exact: true })).toBeVisible();
  });

  await test.step("3. Room-list loading renders the controlled workspace", async () => {
    const list = page.getByRole("listbox", { name: "Conversations" });
    await expect(list).toBeVisible();
    await expect(list.getByRole("option")).toHaveCount(4);
    await expect(conversationOption(page, "Product design")).toBeVisible();
    await expect(conversationOption(page, "Operations")).toBeVisible();
    await expect(conversationOption(page, "Jordan Lee")).toBeVisible();
    await expect(conversationOption(page, "Launch readiness")).toBeVisible();
  });

  await test.step("4. Opening a conversation updates the timeline and composer", async () => {
    await conversationOption(page, "Jordan Lee").click();
    await expect(
      page.getByRole("heading", { name: /Jordan Lee/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("log", { name: "Messages in Jordan Lee" }),
    ).toContainText("That works for me — thank you.");
    await expect(page.getByLabel("Seen by Jordan Lee")).toContainText("Seen");
    await expect(composer(page, "Jordan Lee")).toBeVisible();
  });
});

test("messages reconcile, failed sends retry, and drafts survive navigation", async ({
  page,
}) => {
  await signIn(page);

  await test.step("5. Sending a message with Enter reconciles the optimistic state", async () => {
    const body = "Playwright sent this message";
    await composer(page, "Product design").fill(body);
    await composer(page, "Product design").press("Enter");

    const message = page.getByRole("article").filter({ hasText: body });
    await expect(message).toBeVisible();
    await expect(message.getByText("Sending", { exact: true })).toHaveCount(0);
    await expect(composer(page, "Product design")).toHaveValue("");
  });

  await test.step("6. A failed message exposes Retry and succeeds without duplication", async () => {
    const body = "Needs retry from Playwright";
    await composer(page, "Product design").fill(body);
    await composer(page, "Product design").press("Enter");

    const message = page.getByRole("article").filter({ hasText: body });
    await expect(message.getByText("Failed to send", { exact: true })).toBeVisible();
    await message.getByRole("button", { name: "Retry" }).click();
    await expect(message.getByText("Failed to send", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("article").filter({ hasText: body })).toHaveCount(1);
  });

  await test.step("7. Switching conversations does not lose an unfinished draft", async () => {
    const draft = "Draft kept while switching conversations";
    await conversationOption(page, "Jordan Lee").click();
    await composer(page, "Jordan Lee").fill(draft);

    await conversationOption(page, "Operations").click();
    await expect(composer(page, "Operations")).toHaveValue("");
    await conversationOption(page, "Jordan Lee").click();
    await expect(composer(page, "Jordan Lee")).toHaveValue(draft);
  });

  await test.step("8. Reloading restores both the active conversation and its draft", async () => {
    const draft = "Draft kept while switching conversations";
    await expect
      .poll(async () => (await delimaStoreCounts(page)).drafts)
      .toBeGreaterThanOrEqual(1);
    await page.reload();

    await expect(
      page.getByRole("heading", { name: /Jordan Lee/ }),
    ).toBeVisible();
    await expect(composer(page, "Jordan Lee")).toHaveValue(draft);
  });
});

test("offline state reconnects and Activity opens the referenced conversation", async ({
  context,
  page,
}) => {
  await signIn(page);

  await test.step("9. Offline behavior keeps cached content and editable drafts available", async () => {
    await context.setOffline(true);
    await expect(page.getByText("You’re offline", { exact: true }).first()).toBeVisible();
    await expect(
      page.getByRole("listbox", { name: "Conversations" }),
    ).toBeVisible();
    await composer(page, "Product design").fill("Editable while offline");
    await expect(composer(page, "Product design")).toHaveValue(
      "Editable while offline",
    );
  });

  await test.step("10. Reconnection automatically returns to an accurate Connected state", async () => {
    await context.setOffline(false);
    await expect(page.getByText("Connected", { exact: true })).toBeVisible();
    await expect(page.getByText("You’re offline", { exact: true })).toHaveCount(0);
    await expect(composer(page, "Product design")).toHaveValue(
      "Editable while offline",
    );
  });

  await test.step("13. Opening an Activity item navigates to its conversation", async () => {
    await page.getByRole("button", { name: /Activity/ }).click();
    await expect(page.getByRole("heading", { name: "Activity" })).toBeVisible();
    await page
      .getByRole("button", { name: /4 unread messages.*Operations/ })
      .click();
    await expect(page.getByRole("heading", { name: "Operations" })).toBeVisible();
    await expect(
      page.getByRole("log", { name: "Messages in Operations" }),
    ).toContainText("The incident review starts at 2:30.");
  });
});

test("keyboard navigation, global search, and appearance settings work end to end", async ({
  page,
}) => {
  await signIn(page);

  await test.step("11. Keyboard-only navigation reaches rail, list, timeline, and composer", async () => {
    const chatNavigation = page.getByRole("button", {
      name: "Chat",
      exact: true,
    });
    const activityNavigation = page.getByRole("button", { name: /Activity/ });

    await chatNavigation.focus();
    await chatNavigation.press("ArrowUp");
    await expect(activityNavigation).toBeFocused();
    await activityNavigation.press("Enter");
    await expect(page.getByRole("heading", { name: "Activity" })).toBeVisible();

    await activityNavigation.press("ArrowDown");
    await expect(chatNavigation).toBeFocused();
    await chatNavigation.press("Enter");
    await expect(page.getByRole("heading", { name: "Chat" })).toBeVisible();

    const product = conversationOption(page, "Product design");
    const operations = conversationOption(page, "Operations");
    await product.focus();
    await product.press("ArrowDown");
    await expect(operations).toBeFocused();
    await operations.press("Enter");
    await expect(page.getByRole("heading", { name: "Operations" })).toBeVisible();

    const timeline = page.getByRole("log", { name: "Messages in Operations" });
    await timeline.focus();
    await timeline.press("ArrowDown");
    await expect(timeline.getByRole("article").first()).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(composer(page, "Operations")).toBeFocused();

    await page.keyboard.type("Keyboard line one");
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type("line two");
    await expect(composer(page, "Operations")).toHaveValue(
      "Keyboard line one\nline two",
    );
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("article").filter({ hasText: "Keyboard line one" }),
    ).toBeVisible();
  });

  await test.step("12. The global-search shortcut finds and opens a conversation", async () => {
    await page.keyboard.press("Control+K");
    const search = page.getByRole("combobox", {
      name: "Search",
      exact: true,
    });
    await expect(search).toBeFocused();
    await search.fill("Jordan");

    const results = page.getByRole("listbox", {
      name: "Search suggestions",
    });
    const topResult = results.getByRole("option").first();
    await expect(topResult.getByText("Jordan Lee", { exact: true }).first()).toBeVisible();
    await search.press("ArrowDown");
    await expect(topResult).toHaveAttribute("aria-selected", "true");
    await search.press("Enter");
    await expect(page.getByRole("heading", { name: /Jordan Lee/ })).toBeVisible();
  });

  await test.step("13. Full search scopes and filters find a file in another encrypted chat", async () => {
    await page.keyboard.press("Control+K");
    const search = page.getByRole("combobox", {
      name: "Search",
      exact: true,
    });
    await search.fill("incident checklist");
    await page
      .getByRole("button", {
        name: "See all results for “incident checklist”",
      })
      .click();

    const dialog = page.getByRole("dialog", { name: "Search Delima" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("tab", { name: "Files" }).click();
    await dialog
      .locator("label")
      .filter({ hasText: /^In/u })
      .locator("select")
      .selectOption("!operations:delima.local");
    const attachmentFilter = dialog
      .locator("label")
      .filter({ hasText: "Has attachment" });
    await attachmentFilter.click();
    await expect(
      attachmentFilter.getByRole("checkbox"),
    ).toBeChecked();
    const file = dialog
      .getByRole("tabpanel", { name: "Files", exact: true })
      .getByRole("button", { name: /incident-review-checklist\.pdf/ });
    await expect(file).toBeVisible();
    await file.click();
    await expect(page.getByRole("heading", { name: /Operations/ })).toBeVisible();
    await expect(
      page.getByRole("article").filter({
        hasText: "incident-review-checklist.pdf",
      }),
    ).toBeVisible();
  });

  await test.step("14. Theme switching applies immediately and persists across reload", async () => {
    await page.keyboard.press("Control+,");
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
    await page.getByRole("button", { name: "Appearance", exact: true }).click();
    const lightTheme = page.getByRole("radio", { name: /Light/ });
    await lightTheme.focus();
    await lightTheme.press("Space");
    await expect(lightTheme).toBeChecked();
    await expect(page.locator('html[data-theme="light"]')).toBeVisible();

    await page.reload();
    await expect(page.locator('html[data-theme="light"]')).toBeVisible();
  });
});

test("logout removes the local account session and account-scoped data", async ({
  page,
}) => {
  await signIn(page);
  await conversationOption(page, "Jordan Lee").click();
  await composer(page, "Jordan Lee").fill("Remove this local draft on logout");
  await expect
    .poll(async () => (await delimaStoreCounts(page)).drafts)
    .toBeGreaterThanOrEqual(1);

  const beforeLogout = await delimaStoreCounts(page);
  expect(beforeLogout.sessions).toBe(1);
  expect(beforeLogout.drafts).toBeGreaterThanOrEqual(1);

  await test.step("15. Logout returns to the sign-in screen", async () => {
    await page.getByRole("button", { name: "Open account menu" }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  });

  await test.step("16. Local-session cleanup removes account data and prevents restoration", async () => {
    await expect
      .poll(() => delimaStoreCounts(page))
      .toMatchObject({
        sessions: 0,
        drafts: 0,
        conversations: 0,
        timelines: 0,
      });

    await page.reload();
    await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Chat" })).toHaveCount(0);
  });
});

test("Stage 2 message actions are immediate, reversible, and keyboard reachable", async ({
  page,
}) => {
  await signIn(page);

  const source = page.locator('[data-message-id="$design-5"]');
  await source.focus();
  await source.press("F10");
  const replyAction = source.getByRole("button", { name: "Reply", exact: true });
  await expect(replyAction).toBeFocused();
  await replyAction.press("Enter");
  await expect(page.getByText("Replying to Theo Brooks")).toBeVisible();

  const replyBody = "Reply workflow checked end to end";
  await composer(page, "Product design").fill(replyBody);
  await composer(page, "Product design").press("Enter");
  const reply = page.getByRole("article").filter({ hasText: replyBody });
  await expect(reply).toContainText("I added the final keyboard notes.");
  const replyId = await reply.getAttribute("data-message-id");
  expect(replyId).toBeTruthy();

  await source
    .getByRole("button", { name: /👍, 2 reactions, reacted by you/u })
    .click();
  await expect(
    source.getByRole("button", { name: /👍, 1 reaction$/u }),
  ).toBeVisible();
  await source.hover();
  await source.getByRole("button", { name: "Add reaction" }).click();
  await source.getByRole("menuitem", { name: "React with 👀" }).click();
  await expect(
    source.getByRole("button", { name: /👀, 1 reaction, reacted by you/u }),
  ).toBeVisible();

  const own = page.locator('[data-message-id="$design-3"]');
  const ownId = await own.getAttribute("data-message-id");
  expect(ownId).toBeTruthy();
  await own.hover();
  await own.getByRole("button", { name: "Edit message" }).click();
  const edit = own.getByRole("textbox", { name: "Edit message" });
  await edit.fill("The updated hierarchy is ready for handoff.");
  await own.getByRole("button", { name: "Save" }).click();
  const editedOwn = page.locator(`[data-message-id="${ownId}"]`);
  await expect(editedOwn).toContainText("The updated hierarchy is ready for handoff.");
  await expect(editedOwn).toContainText("(edited)");

  const sentReply = page.locator(`[data-message-id="${replyId}"]`);
  await sentReply.hover();
  await sentReply.getByRole("button", { name: "Delete message" }).click();
  await sentReply.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(sentReply).toContainText("This message was removed.");

  await source.focus();
  await source.press("F10");
  await expect(source.getByRole("button", { name: "Reply", exact: true })).toBeFocused();
});

test("clicking a plain chat URL opens the link in a new tab", async ({ page, context }) => {
  const url = "https://links.example.test/guide?section=chat";
  await context.route(url, (route) => route.fulfill({ body: "Chat guide", contentType: "text/plain" }));
  await signIn(page);
  const input = composer(page, "Product design");
  await input.fill(`See (${url}).`);
  await input.press("Enter");
  const link = page.getByRole("log").getByRole("link", { name: url, exact: true });
  await expect(link).toHaveAttribute("href", url);
  const [opened] = await Promise.all([page.waitForEvent("popup"), link.click()]);
  await expect(opened).toHaveURL(url);
  await opened.close();
});

test("Unicode emoji, image attachments, and theme preferences work together", async ({ page }) => {
  await signIn(page);
  const draft = composer(page, "Product design");
  await draft.fill("Well done");
  await page.getByRole("button", { name: "Insert emoji" }).click();
  const picker = page.getByRole("dialog", { name: "Insert emoji" });
  await picker.getByRole("searchbox", { name: "Search emoji" }).fill("party popper");
  await picker.getByRole("button", { name: "party popper", exact: true }).click();
  await expect(draft).toHaveValue("Well done🎉");

  await draft.evaluate((input) => {
    const data = new DataTransfer();
    const bytes = Uint8Array.from(atob("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"), (char) => char.charCodeAt(0));
    data.items.add(new File([bytes], "party.gif", { type: "image/gif" }));
    input.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await page.getByRole("button", { name: "Send attachment" }).click();
  const message = page.getByRole("article").filter({ hasText: "Well done🎉" });
  await expect(message.getByRole("img", { name: "party.gif" })).toBeVisible();
  await expect(message.getByRole("button", { name: "Copy image" })).toBeVisible();
  const enlarge = message.getByRole("button", { name: "Enlarge party.gif" });
  await enlarge.click();
  const viewer = page.getByRole("dialog", { name: "party.gif" });
  await expect(viewer.getByRole("img", { name: "party.gif" })).toBeVisible();
  await expect(viewer.getByRole("button", { name: "Close" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
  await expect(enlarge).toBeFocused();

  await page.getByRole("button", { name: "Open account menu" }).click();
  await page.getByRole("menuitemradio", { name: "Do not disturb" }).click();
  await expect(page.getByRole("menuitemradio", { name: "Do not disturb" })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+,");
  await page.getByRole("button", { name: "Appearance", exact: true }).click();
  await page.getByText("Ocean", { exact: true }).click();
  await expect(page.getByRole("radio", { name: /Ocean/u })).toBeChecked();
  await page.reload();
  await expect(page.locator('html[data-theme="ocean"]')).toBeVisible();
  await page.getByRole("button", { name: "Open account menu" }).click();
  await expect(page.getByRole("menuitemradio", { name: "Do not disturb" })).toHaveAttribute("aria-checked", "true");
});

test("GIPHY search shares a normal Matrix link and opens its preview on demand", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("delima:experimental:gifs", "true"));
  const gif = {
    id: "bright123",
    title: "Bright celebration",
    url: "https://giphy.com/gifs/bright-celebration-bright123",
    images: { fixed_width: { url: "https://media0.giphy.com/media/bright123/200w.gif?fixture=1" } },
  };
  const popular = {
    ...gif,
    id: "popular123",
    title: "Popular celebration",
    url: "https://giphy.com/gifs/popular-celebration-popular123",
  };
  await page.route("https://api.giphy.com/v1/gifs/**", (route) => {
    const url = new URL(route.request().url());
    expect(url.searchParams.get("api_key")).toBe("fixture-key");
    const search = url.pathname.endsWith("/search");
    if (search) expect(url.searchParams.get("q")).toBe("celebration");
    return route.fulfill({
      json: { data: search ? [gif] : url.pathname.endsWith("/trending") ? [popular] : gif },
      headers: { "access-control-allow-origin": "*" },
    });
  });
  await page.route("https://media0.giphy.com/**", (route) => route.fulfill({
    contentType: "image/gif",
    body: Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64"),
  }));
  await signIn(page);
  await page.getByRole("button", { name: "Find a GIF" }).click();
  let picker = page.getByRole("dialog", { name: "Find a GIF" });
  await expect(picker.getByText("Add your own GIPHY API key to search for GIFs.")).toBeVisible();
  await picker.getByRole("button", { name: "Open API settings" }).click();
  await expect(page.getByRole("heading", { name: "API keys" })).toBeVisible();
  await page.getByLabel("GIPHY API key").fill("fixture-key");
  await page.getByRole("button", { name: "Use key" }).click();
  await expect(page.getByText("Key set for this session.")).toBeVisible();
  await page.getByRole("button", { name: "Chat", exact: true }).click();
  await page.getByRole("button", { name: "Find a GIF" }).click();
  picker = page.getByRole("dialog", { name: "Find a GIF" });
  await expect(picker.getByRole("button", { name: popular.title })).toBeVisible();
  await expect(picker.getByRole("button", { name: /api key/i })).toHaveCount(0);
  await picker.getByRole("searchbox", { name: "Search GIPHY" }).fill("celebration");
  await picker.getByRole("button", { name: gif.title }).click();
  await expect(composer(page, "Product design")).toHaveValue(gif.url);
  await page.getByRole("button", { name: "Send message" }).click();
  const link = page.getByRole("link", { name: "Open on GIPHY" });
  await expect(link).toHaveAttribute("href", gif.url);
  await page.getByRole("button", { name: "Load GIF preview" }).click();
  await expect(page.getByRole("img", { name: gif.title })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Find a GIF" }).click();
  await expect(page.getByRole("dialog", { name: "Find a GIF" })).toContainText("Add your own GIPHY API key");
});

test("Stage 2 attachments, people search, invitations, and room controls work together", async ({
  page,
}) => {
  await signIn(page);

  await page.locator('input[type="file"]').setInputFiles({
    name: "release-checklist.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("release checklist\n- verify rollout\n"),
  });
  await composer(page, "Product design").fill("Release checklist for review");
  await page.getByRole("button", { name: "Send attachment" }).click();
  const attachment = page
    .getByRole("article")
    .filter({ hasText: "Release checklist for review" });
  await expect(attachment).toContainText("release-checklist.txt");
  const downloadPromise = page.waitForEvent("download");
  await attachment
    .getByRole("button", { name: "Download release-checklist.txt" })
    .click();
  expect((await downloadPromise).suggestedFilename()).toBe(
    "release-checklist.txt",
  );

  await page.getByRole("button", { name: "New conversation" }).click();
  const createDialog = page.getByRole("dialog", { name: "New conversation" });
  await createDialog.getByRole("searchbox", { name: "People" }).fill("Maya");
  await createDialog.getByRole("button", { name: /Maya Chen/u }).click();
  await createDialog
    .getByRole("button", { name: "Create conversation" })
    .click();
  await expect(page.getByRole("heading", { name: /Maya Chen/u })).toBeVisible();

  await page.getByRole("button", { name: "Conversation details" }).click();
  let details = page.getByRole("dialog", { name: "Maya Chen" });
  await details.getByRole("radio", { name: /Notifications off/u }).check();
  await details.getByRole("searchbox", { name: "Find a person" }).fill("Marcus");
  await details.getByRole("button", { name: /Marcus Webb/u }).click();
  await expect(details).toContainText("Invitation sent to Marcus Webb.");
  await details.getByRole("button", { name: "Done" }).click();

  await page.getByRole("button", { name: "Conversation details" }).click();
  details = page.getByRole("dialog", { name: "Maya Chen" });
  await expect(details.getByRole("radio", { name: /Notifications off/u })).toBeChecked();
  await details.getByRole("button", { name: "Done" }).click();

  const invitationBanner = page.getByRole("complementary", { name: "Pending chat invitations" });
  await expect(invitationBanner).toContainText("Customer research");
  await invitationBanner.getByRole("button", { name: "Review invitation" }).click();
  const invitations = page.getByRole("dialog", { name: "Chat invitations" });
  await invitations.getByRole("button", { name: "Accept", exact: true }).click();
  await expect(invitationBanner).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: /Customer research/u }),
  ).toBeVisible();
  await expect(conversationOption(page, "Customer research")).toBeVisible();
});

test("Stage 2 notification and encrypted-account setup is explicit and secret-safe", async ({
  context,
  page,
}) => {
  await context.addInitScript(() => {
    Object.defineProperty(window, "Notification", {
      configurable: true,
      value: {
        permission: "granted",
        requestPermission: async () => "granted",
      },
    });
  });
  await openDelima(page);
  expect(await page.evaluate(() => Notification.permission)).toBe("granted");
  await page.getByLabel("Server address").fill(DEMO_SERVER);
  await page.getByLabel("Username or account address").fill(DEMO_USERNAME);
  await page.getByLabel("Password").fill(DEMO_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Chat" })).toBeVisible();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Notifications" }).click();
  const notificationToggle = page.getByRole("switch", {
    name: /Message alerts/u,
  });
  await expect(notificationToggle).toBeChecked();
  await page.getByText("Mentions only", { exact: true }).click();
  await expect(page.getByRole("radio", { name: /Mentions only/u })).toBeChecked();
  await page.getByText("Quiet hours", { exact: true }).click();
  await expect(page.getByRole("switch", { name: /Quiet hours/u })).toBeChecked();

  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Security" }).click();
  await expect(page.getByText("End-to-end encryption", { exact: true })).toBeVisible();
  await expect(page.getByText("Device approval", { exact: true })).toBeVisible();
  await expect(page.getByText("Recovery and key backup", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Approve from another device" }).click();
  const sasDialog = page.getByRole("dialog", { name: "Compare security codes" });
  await expect(sasDialog.getByLabel(/Security code/u)).toBeVisible();
  await expect(sasDialog.locator("b")).toHaveCount(7);
  await sasDialog.getByRole("button", { name: "They match" }).click();
  await expect(page.getByText("Verified by your encrypted account identity.")).toBeVisible();

  await page.getByRole("button", { name: "Set up a decryption password" }).click();
  await page.getByRole("button", { name: "Use only a recovery key instead" }).click();
  const recoveryDialog = page.getByRole("dialog", { name: "Save your recovery key" });
  const recoveryKey = (
    await recoveryDialog
      .getByRole("status", { name: "Recovery key", exact: true })
      .textContent()
  )?.trim();
  expect(recoveryKey).toBeTruthy();
  await expect(
    recoveryDialog.getByRole("button", { name: "Finish setup" }),
  ).toBeDisabled();
  const downloadPromise = page.waitForEvent("download");
  await recoveryDialog.getByRole("button", { name: "Save as file" }).click();
  expect((await downloadPromise).suggestedFilename()).toMatch(/delima-recovery-key/i);
  await recoveryDialog
    .getByRole("checkbox", { name: /I saved this recovery key/u })
    .check();
  await recoveryDialog.getByRole("button", { name: "Finish setup" }).click();
  await expect(page.getByText("This device is ready")).toBeVisible();
  await expect(
    page.getByText(
      "The backup key is unlocked. Older messages decrypt on demand as you browse.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(page.getByText(recoveryKey!, { exact: true })).toHaveCount(0);
  expect(
    await page.evaluate(() => Object.values(localStorage).join("\n")),
  ).not.toContain(recoveryKey!);
});

test("long encrypted history can seek to the beginning without manual paging", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 480 });
  await signIn(page);

  const firstHistoricalPage = page.locator(
    '[data-message-id="demo-history-2023:!design:delima.local"]',
  );
  const oldestMessage = page.locator(
    '[data-message-id="demo-history-2021:!design:delima.local"]',
  );
  await expect(firstHistoricalPage).toHaveCount(0);
  await expect(oldestMessage).toHaveCount(0);

  await page.getByRole("button", { name: "Go to date" }).click();
  const goToDate = page.getByRole("dialog", { name: "Go to date" });
  await expect(goToDate.getByLabel("Date")).toBeFocused();
  await goToDate.getByRole("button", { name: "Beginning" }).click();

  await expect(
    page.getByRole("status").filter({ hasText: "Finding the beginning" }),
  ).toBeVisible();
  await expect(oldestMessage).toContainText(
    "Delima reached the beginning of the available secure history.",
  );
  await expect(firstHistoricalPage).toContainText(
    "This retained encrypted message is from the 2023 project archive.",
  );
  await expect(oldestMessage).toBeFocused();
});

test("the chat list only shows current conversations", async ({ page }) => {
  await signIn(page);

  const conversations = page.getByRole("listbox", { name: "Conversations" });
  await expect(conversations.getByRole("option", { name: /^Product design/u })).toBeVisible();
  await expect(conversations.getByRole("option", { name: /^Release retrospective/u })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Archived|Spaces and room directory/u })).toHaveCount(0);
});

test("blocking hides a person across chats and locks their direct conversation", async ({
  page,
}) => {
  await signIn(page);

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Privacy" }).click();
  await page.getByRole("switch", { name: /Send typing indicators/ }).uncheck();
  await page.getByRole("switch", { name: /Send read receipts/ }).uncheck();
  await page
    .getByRole("textbox", { name: "Matrix account address" })
    .fill("@jordan:delima.local");
  await page.getByRole("button", { name: "Block", exact: true }).click();
  await expect(
    page.getByRole("list", { name: "Blocked Matrix accounts" }),
  ).toContainText("@jordan:delima.local");

  await page.getByRole("button", { name: "Chat", exact: true }).click();
  await conversationOption(page, "Jordan Lee").click();
  await expect(page.getByText("You blocked this person", { exact: true })).toBeVisible();
  await expect(page.getByText("That works for me — thank you.")).toHaveCount(0);
  await expect(composer(page, "Jordan Lee")).toHaveCount(0);

  await conversationOption(page, "Product design").click();
  await expect(
    page.locator('[data-message-id="$design-5"]').getByRole("button", {
      name: /🎉/u,
    }),
  ).toHaveCount(0);

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Privacy" }).click();
  await expect(page.getByRole("switch", { name: /Send typing indicators/ })).not.toBeChecked();
  await expect(page.getByRole("switch", { name: /Send read receipts/ })).not.toBeChecked();
  await page
    .getByRole("button", { name: "Unblock @jordan:delima.local" })
    .click();
  await expect(
    page.getByRole("button", { name: "Unblock @jordan:delima.local" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Chat", exact: true }).click();
  await conversationOption(page, "Jordan Lee").click();
  await expect(composer(page, "Jordan Lee")).toBeEnabled();
});

test("room mentions, account themes and password recovery setup", async ({ page }) => {
  await signIn(page);
  const input = composer(page, "Product design");
  await input.fill("Can you look, @");
  const suggestions = page.getByRole("listbox", { name: "Mention someone" });
  await expect(suggestions.getByRole("option")).toHaveCount(3);
  await input.press("ArrowDown");
  await input.press("Enter");
  await expect(input).toHaveValue("Can you look, @theo:delima.local ");
  await input.pressSequentially("and @may");
  await suggestions.getByRole("option", { name: /Maya Chen/ }).click();
  await expect(input).toHaveValue("Can you look, @theo:delima.local and @maya:delima.local ");
  await input.press("Enter");
  await expect(page.getByRole("article").filter({ hasText: "Can you look, @theo:delima.local and @maya:delima.local" })).toBeVisible();

  await page.getByRole("button", { name: "Open account menu" }).click();
  const menu = page.getByRole("menu", { name: "Account menu" });
  await menu.getByRole("menuitemradio", { name: "Ocean" }).click();
  await expect(menu.getByRole("menuitemradio", { name: "Ocean" })).toBeChecked();
  await expect(page.locator('html[data-theme="ocean"]')).toBeVisible();
  await menu.getByRole("menuitem", { name: "Settings" }).click();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Appearance" }).click();
  await expect(page.getByRole("radio", { name: /Ocean/ })).toBeChecked();
  await page.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name: "Security" }).click();
  await page.getByRole("button", { name: "Set up a decryption password" }).click();
  const setup = page.getByRole("dialog", { name: "Create a decryption password" });
  await setup.getByLabel("Decryption password", { exact: true }).fill("demo decryption password");
  await setup.getByLabel("Confirm decryption password").fill("demo decryption password");
  await setup.getByRole("button", { name: "Continue" }).click();
  const save = page.getByRole("dialog", { name: "Save your decryption password" });
  await expect(save.getByLabel("Recovery key", { exact: true })).toBeHidden();
  await save.getByRole("checkbox").check();
  await save.getByRole("button", { name: "Finish setup" }).click();
  await expect(save).toBeHidden();
  expect(await page.evaluate(() => Object.values(localStorage).join("\n"))).not.toContain("demo decryption password");
});

test("chat stays pinned through previews, edits and composer resizing but respects reading history", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 560 });
  await signIn(page);
  const log = page.getByRole("log", { name: "Messages in Product design" });
  const input = composer(page, "Product design");
  const bottomGap = () => log.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
  const expectPinned = async () => {
    await expect.poll(bottomGap).toBeLessThanOrEqual(2);
    await expect(page.getByRole("button", { name: /Jump to latest/ })).toHaveCount(0);
  };

  await page.locator('input[type="file"]').setInputFiles({
    name: "preview.gif",
    mimeType: "image/gif",
    buffer: Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64"),
  });
  await page.getByRole("button", { name: "Send attachment" }).click();
  await expectPinned();
  await expect(log.getByRole("img", { name: "preview.gif" })).toBeVisible();
  await expectPinned();

  await input.fill("A short message");
  await input.press("Enter");
  const latest = log.getByRole("article").last();
  await expect(latest).toContainText("A short message");
  await latest.hover();
  await latest.getByRole("button", { name: "Edit message" }).click();
  await expectPinned();
  await latest.getByRole("textbox", { name: "Edit message" }).fill("Longer message\n".repeat(12));
  await latest.getByRole("button", { name: "Save" }).click();
  await expect(latest).toContainText("(edited)");
  await expectPinned();

  await input.fill("Expanding composer\n".repeat(6));
  await expectPinned();
  await input.fill("");
  await expectPinned();

  // Change layout above and below an older message without replacing it.
  await log.evaluate((el) => { el.scrollTop = el.scrollHeight - el.clientHeight - 180; });
  await expect(page.getByRole("button", { name: "Jump to latest" })).toBeVisible();
  const anchor = await log.evaluate((el) => {
    const top = el.getBoundingClientRect().top;
    const row = Array.from(el.querySelectorAll("article")).find((item) => item.getBoundingClientRect().bottom > top)!;
    return { id: row.dataset.messageId, top: row.getBoundingClientRect().top };
  });
  const reading = page.locator(`[data-message-id="${anchor.id}"]`);
  await log.getByRole("article").first().evaluate((row) => { row.style.paddingBottom = "145px"; });
  await expect.poll(() => reading.evaluate((row) => row.getBoundingClientRect().top)).toBeCloseTo(anchor.top, 0);
  await latest.evaluate((row) => { row.style.paddingBottom = "145px"; });
  await expect.poll(bottomGap).toBeGreaterThan(300);
  await expect(page.getByRole("button", { name: "Jump to latest" })).toBeVisible();
});

test("inline editing remains usable in a narrow conversation", async ({ page }) => {
  await signIn(page);
  await conversationOption(page, "Product design").click();
  await page.setViewportSize({ width: 700, height: 1000 });
  const own = page.locator('[data-message-id="$design-3"]');
  await own.focus();
  await own.press("F10");
  await own.getByRole("button", { name: "Edit message" }).focus();
  await own.getByRole("button", { name: "Edit message" }).press("Enter");
  const editor = own.getByRole("textbox", { name: "Edit message" });
  const box = await editor.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThan(350);
  expect(box!.height).toBeGreaterThanOrEqual(120);
  await editor.fill("A message edited in a narrow window");
  await own.getByRole("button", { name: "Save" }).click();
  await expect(own).toContainText("A message edited in a narrow window");
});

test("GIF attachments can be paused and stop playing when switching chats", async ({ page }) => {
  await signIn(page);
  const log = page.getByRole("log", { name: "Messages in Product design" });
  await page.locator('input[type="file"]').setInputFiles({
    name: "animation.gif",
    mimeType: "image/gif",
    buffer: await (await import("node:fs/promises")).readFile("tests/fixtures/animated.gif"),
  });
  await page.getByRole("button", { name: "Send attachment" }).click();
  const play = log.getByRole("button", { name: "Play animation.gif", exact: true });
  await expect(play).toBeVisible();
  const image = log.getByRole("img", { name: "animation.gif" });
  await expect(image).toBeVisible();
  const stillSource = await image.getAttribute("src");
  expect(stillSource).toMatch(/^blob:/u);
  await play.click();
  await expect(log.getByRole("button", { name: "Pause animation.gif" })).toBeVisible();
  expect(await image.getAttribute("src")).not.toBe(stillSource);
  await log.getByRole("button", { name: "Pause animation.gif" }).click();
  await expect(log.getByRole("button", { name: "Play animation.gif", exact: true })).toBeVisible();
  expect(await image.getAttribute("src")).toBe(stillSource);
  await log.getByRole("button", { name: "Play animation.gif", exact: true }).click();
  await conversationOption(page, "Operations").click();
  await conversationOption(page, "Product design").click();
  await expect(page.getByRole("button", { name: "Play animation.gif", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Enlarge animation.gif" }).click();
  const enlarged = page.getByRole("dialog", { name: "animation.gif" });
  await expect(enlarged).toBeVisible();
  const enlargedImage = enlarged.getByRole("img", { name: "animation.gif" });
  const playingSource = await enlargedImage.getAttribute("src");
  await enlarged.getByRole("button", { name: "Pause GIF" }).click();
  expect(await enlargedImage.getAttribute("src")).not.toBe(playingSource);
  await enlarged.getByRole("button", { name: "Play GIF" }).click();
  expect(await enlargedImage.getAttribute("src")).toBe(playingSource);
  await enlarged.getByRole("button", { name: "Pause GIF" }).click();
  await enlarged.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("button", { name: "Play animation.gif", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Play animation.gif", exact: true }).click();
  await expect(page.getByRole("button", { name: "Pause animation.gif" })).toBeVisible();
  await page.getByRole("button", { name: "Activity", exact: true }).click();
  await page.getByRole("button", { name: "Chat", exact: true }).click();
  await expect(page.getByRole("button", { name: "Play animation.gif", exact: true })).toBeVisible();
});

test("unread GIF playback stops on a still frame and a click plays continuously", async ({ page }) => {
  // Shorten only the GIF's 30-second timer so this exercises the real browser path quickly.
  await page.addInitScript(() => {
    const realSetTimeout = window.setTimeout.bind(window);
    window.setTimeout = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) =>
      realSetTimeout(handler, timeout === 30_000 ? 2_000 : timeout, ...args)) as typeof window.setTimeout;
  });
  await signIn(page);
  await page.locator('input[type="file"]').setInputFiles({
    name: "received.gif", mimeType: "image/gif",
    buffer: await (await import("node:fs/promises")).readFile("tests/fixtures/animated.gif"),
  });
  await page.getByRole("button", { name: "Send attachment" }).click();
  const article = page.getByRole("article").filter({ hasText: "received.gif" });
  await expect(article.getByRole("button", { name: "Play received.gif", exact: true })).toBeVisible();
  const messageId = await article.getAttribute("data-message-id");
  expect(messageId).toBeTruthy();
  await conversationOption(page, "Operations").click();
  // Simulate an unread event recorded before Matrix advances its receipt.
  await page.evaluate((id) => {
    const key = `delima:gif-playback:v1:${encodeURIComponent("@alex:delima.local")}`;
    localStorage.setItem(key, JSON.stringify([[JSON.stringify(["!design:delima.local", id]), "pending"]]));
    window.dispatchEvent(new StorageEvent("storage", { key }));
  }, messageId);
  await conversationOption(page, "Product design").click();
  const active = page.getByRole("article").filter({ hasText: "received.gif" });
  const image = active.getByRole("img", { name: "received.gif" });
  await expect(active.getByRole("button", { name: "Pause received.gif" })).toBeVisible();
  const animatedSource = await image.getAttribute("src");
  const firstFrame = await image.screenshot();
  await expect.poll(async () => (await image.screenshot()).equals(firstFrame), { timeout: 1_500, intervals: [100] }).toBe(false);
  await expect(active.getByRole("button", { name: "Play received.gif", exact: true })).toBeVisible({ timeout: 5_000 });
  expect(await image.getAttribute("src")).not.toBe(animatedSource);
  const stillFrame = await image.screenshot();
  await page.waitForTimeout(650);
  expect((await image.screenshot()).equals(stillFrame)).toBe(true);
  await active.getByRole("button", { name: "Play received.gif", exact: true }).click();
  await expect(active.getByRole("button", { name: "Pause received.gif" })).toBeVisible();
  await page.waitForTimeout(2_300);
  await expect(active.getByRole("button", { name: "Pause received.gif" })).toBeVisible();
  await active.getByRole("button", { name: "Pause received.gif" }).click();
  await expect(active.getByRole("button", { name: "Play received.gif", exact: true })).toBeVisible();
});

test("chat mute switches between mentions only and all notifications", async ({ page }) => {
  await signIn(page);
  const chat = conversationOption(page, "Product design");
  const options = page.getByRole("button", { name: "More options for Product design" });
  await page.locator("body").click({ position: { x: 2, y: 2 } });
  await page.mouse.move(0, 0);
  await expect(options).toHaveCSS("opacity", "0");
  await chat.hover();
  await expect(options).toHaveCSS("opacity", "1");
  await options.click();
  await page.getByRole("menuitem", { name: "Mute notifications (mentions only)" }).click();
  await expect(conversationOption(page, "Product design")).toHaveAttribute("aria-label", /notifications limited/);
  await expect(page.locator('[title="Notifications limited"]')).toBeVisible();
  await options.click();
  await expect(page.getByRole("menuitem", { name: "Unmute notifications" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Unmute notifications" }).click();
  await expect(conversationOption(page, "Product design")).not.toHaveAttribute("aria-label", /notifications limited/);
  await expect(page.locator('[title="Notifications limited"]')).toHaveCount(0);
  await options.click();
  await expect(page.getByRole("menuitem", { name: "Mute notifications (mentions only)" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Mute notifications (mentions only)" }).click();
  await expect(page.locator('[title="Notifications limited"]')).toBeVisible();
  await page.reload();
  await expect(conversationOption(page, "Product design")).toHaveAttribute("aria-label", /notifications limited/);
  await conversationOption(page, "Product design").hover();
  await options.click();
  await page.getByRole("menuitem", { name: "Unmute notifications" }).click();
  await expect(page.locator('[title="Notifications limited"]')).toHaveCount(0);
});

test("returning to the chat list pauses a GIF in a narrow layout", async ({ page }) => {
  await signIn(page);
  await page.setViewportSize({ width: 700, height: 900 });
  const chat = conversationOption(page, "Product design");
  if (await chat.isVisible()) await chat.click();
  await page.locator('input[type="file"]').setInputFiles({
    name: "narrow.gif", mimeType: "image/gif",
    buffer: await (await import("node:fs/promises")).readFile("tests/fixtures/animated.gif"),
  });
  await page.getByRole("button", { name: "Send attachment" }).click();
  await page.getByRole("button", { name: "Play narrow.gif", exact: true }).click();
  await expect(page.getByRole("button", { name: "Pause narrow.gif" })).toBeVisible();
  await page.getByRole("button", { name: "Back to conversations" }).click();
  await conversationOption(page, "Product design").click();
  await expect(page.getByRole("button", { name: "Play narrow.gif", exact: true })).toBeVisible();
});
