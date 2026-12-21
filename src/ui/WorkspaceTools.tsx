"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Compass, FolderOpen, Plus, Star } from "lucide-react";
import { escapeHtml } from "@/src/domain/formatted-draft";
import type { MatrixWorkspace, WorkspaceMessage, WorkspaceRoom } from "@/src/matrix/workspace";
import { powerEventLabels } from "@/src/domain/workspace-permissions";
import type { WorkspaceVerification } from "@/src/matrix/workspace-verification";
import type { MessageViewModel } from "./types";
import { ToolDialog } from "./ToolDialog";
import { SettingsDataStatus, useSettingsData } from "./settings-data";
import { ChatText } from "./ChatText";
import styles from "./DelimaApp.module.css";

function useTask() {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  async function run(work: () => Promise<void>, success = "") {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try { await work(); setNotice(success); }
    catch (error) { setError(error instanceof Error ? error.message : "The Matrix request didn’t finish."); }
    finally { running.current = false; setBusy(false); }
  }
  const status = <>
    {busy ? <p role="status">Working…</p> : null}
    {notice ? <p role="status">{notice}</p> : null}
    {error ? <p className={styles.dialogError} role="alert">{error}</p> : null}
  </>;
  return { run, busy, status };
}

function ToolButton({ children, onClick, disabled }: { children: ReactNode; onClick(): void; disabled?: boolean }) {
  return <button className={styles.secondaryButton} type="button" onClick={onClick} disabled={disabled}>{children}</button>;
}

export function MessageTools({ workspace, roomId, message, close, initialThread, forwardAttachment }: {
  workspace: MatrixWorkspace;
  roomId: string;
  message: MessageViewModel & { eventId: string };
  close(): void;
  initialThread?: boolean;
  forwardAttachment?(destination: string): Promise<void>;
}) {
  const [view, setView] = useState<"thread" | "forward" | "report" | "preview" | "verify" | undefined>(initialThread ? "thread" : undefined);
  const [thread, setThread] = useState<WorkspaceMessage[]>([]);
  const [next, setNext] = useState<string | null>();
  const [body, setBody] = useState("");
  const [destination, setDestination] = useState("");
  const [preview, setPreview] = useState<{ title?: string; description?: string }>();
  const [initialError, setInitialError] = useState(false);
  const task = useTask();
  const url = message.segments?.find((segment) => segment.type === "link")?.href ?? message.body.match(/https:\/\/[^\s<]+/u)?.[0];
  useEffect(() => {
    if (!initialThread) return;
    let active = true;
    void workspace.thread(roomId, message.eventId).then((data) => {
      if (active) { setThread(data.messages); setNext(data.next); }
    }, () => { if (active) setInitialError(true); });
    return () => { active = false; };
  }, [initialThread, message.eventId, roomId, workspace]);
  async function loadThread(from?: string) {
    const data = await workspace.thread(roomId, message.eventId, from);
    setThread((current) => from ? [...data.messages.filter((item) => !current.some(({ id }) => id === item.id)), ...current] : data.messages);
    setNext(data.next);
    setInitialError(false);
  }
  return <ToolDialog title="Message tools" close={close}>
    <blockquote className={styles.workspaceQuote}><ChatText value={message.body} /></blockquote>
    <div className={styles.workspaceActions}>
      <ToolButton disabled={task.busy} onClick={() => { setView("thread"); setBody(""); void task.run(() => loadThread()); }}>Thread</ToolButton>
      {!message.attachment || forwardAttachment ? <ToolButton disabled={task.busy} onClick={() => setView("forward")}>Forward</ToolButton> : null}
      {workspace.roomSettings(roomId).canPin ? <ToolButton disabled={task.busy} onClick={() => void task.run(() => workspace.pin(roomId, message.eventId, true), "Message pinned.")}>Pin</ToolButton> : null}
      {!message.isOwn ? <ToolButton disabled={task.busy} onClick={() => { setView("report"); setBody(""); }}>Report</ToolButton> : null}
      {!message.isOwn && workspace.canVerifyContact(roomId, message.senderId) ? <ToolButton disabled={task.busy} onClick={() => setView("verify")}>Verify sender</ToolButton> : null}
      {url ? <ToolButton disabled={task.busy} onClick={() => {
        setView("preview");
        void task.run(async () => setPreview(await workspace.preview(roomId, url)));
      }}>Load link preview</ToolButton> : null}
    </div>
    {view === "thread" ? <>
      {initialError ? <p role="alert">Couldn’t load this thread. Try refreshing the replies.</p> : null}
      {next ? <ToolButton disabled={task.busy} onClick={() => void task.run(() => loadThread(next))}>Load earlier replies</ToolButton> : null}
      {thread.length ? <ul className={styles.workspaceList}>{thread.map(({ id, sender, body }) => <li key={id}><div><strong>{sender}</strong><p>{body}</p></div></li>)}</ul> : <p>No replies in this thread.</p>}
      <form className={styles.dialogFields} onSubmit={(event) => {
        event.preventDefault();
        void task.run(async () => { await workspace.sendThread(roomId, message.eventId, thread.at(-1)?.id, body.trim()); setBody(""); await loadThread(); });
      }}>
        <label>Thread reply<textarea required value={body} onChange={(event) => setBody(event.target.value)} /></label>
        <button className={styles.primaryButton} disabled={task.busy || !body.trim()}>Send thread reply</button>
      </form>
      <ToolButton disabled={task.busy} onClick={() => void task.run(() => loadThread())}>Refresh replies</ToolButton>
    </> : null}
    {view === "forward" ? <form className={styles.dialogFields} onSubmit={(event) => {
      event.preventDefault();
      void task.run(() => forwardAttachment ? forwardAttachment(destination) : workspace.forward(roomId, message.eventId, destination), "Message forwarded.");
    }}>
      <label>Forward to<select required value={destination} onChange={(event) => setDestination(event.target.value)}>
        <option value="">Choose a room</option>
        {workspace.listRooms().map((room) => <option key={room.id} value={room.id}>{room.name}</option>)}
      </select></label>
      <button className={styles.primaryButton} disabled={task.busy || !destination}>Forward message</button>
    </form> : null}
    {view === "report" ? <form className={styles.dialogFields} onSubmit={(event) => {
      event.preventDefault();
      void task.run(async () => { await workspace.report(roomId, message.eventId, body.trim()); setBody(""); setView(undefined); }, "Report sent to your homeserver.");
    }}>
      <label>Reason for report<textarea maxLength={500} required value={body} onChange={(event) => setBody(event.target.value)} /></label>
      <button className={styles.primaryButton} disabled={task.busy || !body.trim()}>Submit report</button>
    </form> : null}
    {view === "preview" && preview ? <div><strong>{preview.title || "Link preview"}</strong><p>{preview.description || "No description was provided."}</p></div> : null}
    {view === "verify" ? <VerificationTool workspace={workspace} contact={{ roomId, userId: message.senderId }} /> : null}
    {task.status}
  </ToolDialog>;
}

type RoomToolsTab = "threads" | "pins" | "files" | "polls" | "settings" | "widgets" | "export";
const roomTabs: Record<RoomToolsTab, string> = {
  threads: "Threads", pins: "Pinned messages", files: "Shared files", polls: "Polls", settings: "Room settings", widgets: "Widgets", export: "Export chat",
};

export function RoomTools({ workspace, room, close, jump, openThread }: {
  workspace: MatrixWorkspace;
  room: WorkspaceRoom;
  close(): void;
  jump(id: string): void;
  openThread(message: WorkspaceMessage): void;
}) {
  const [tab, setTab] = useState<RoomToolsTab>("settings");
  const [settings, setSettings] = useState(() => workspace.roomSettings(room.id));
  const [pinList, setPins] = useState<Awaited<ReturnType<MatrixWorkspace["pins"]>>>();
  const [files, setFiles] = useState<WorkspaceMessage[]>([]);
  const [next, setNext] = useState<string>();
  const [threadList, setThreadList] = useState<WorkspaceMessage[]>([]);
  const [threadNext, setThreadNext] = useState<string>();
  const [polls, setPolls] = useState(() => workspace.polls(room.id));
  const [poll, setPoll] = useState<Awaited<ReturnType<MatrixWorkspace["pollDetails"]>>>();
  const [choices, setChoices] = useState<string[]>([]);
  const [widget, setWidget] = useState<{ name: string; url: string }>();
  const [published, setPublished] = useState<boolean>();
  const [guestAccess, setGuestAccess] = useState(settings.guestAccess === "can_join");
  const [hasRoomAvatar, setHasRoomAvatar] = useState(Boolean(settings.avatar));
  const [exportType, setExportType] = useState<"text" | "json" | "html">("text");
  const task = useTask();
  const roomId = room.id;

  useEffect(() => {
    if (!settings.canAlias) return;
    let active = true;
    void workspace.publishState(roomId).then((value) => { if (active) setPublished(value); }, () => undefined);
    return () => { active = false; };
  }, [workspace, roomId, settings.canAlias]);

  async function loadFiles(from?: string) {
    const page = await workspace.recentMessages(roomId, from);
    const scanned = page.messages.filter(({ attachment }) => attachment);
    setFiles((current) => from ? [...current, ...scanned.filter((item) => !current.some(({ id }) => id === item.id))] : scanned);
    setNext(page.next || undefined);
  }

  async function openPoll(id: string) {
    const view = await workspace.pollDetails(roomId, id);
    setPoll(view);
    setChoices(view.ownChoices);
  }

  async function loadThreads(from?: string) {
    const page = await workspace.threads(roomId, from);
    setThreadList((current) => from ? [...current, ...page.messages.filter((item) => !current.some(({ id }) => id === item.id))] : page.messages);
    setThreadNext(page.next || undefined);
  }

  function select(tab: RoomToolsTab) {
    setTab(tab);
    if (tab === "files") void task.run(() => loadFiles());
    if (tab === "threads") void task.run(() => loadThreads());
    if (tab === "pins") void task.run(async () => setPins(await workspace.pins(roomId)));
    if (tab === "polls") { setPoll(undefined); setPolls(workspace.polls(roomId)); }
  }

  return <ToolDialog title={`Tools for ${room.name}`} close={close}>
    <div className={styles.workspaceActions}>
      {(Object.keys(roomTabs) as RoomToolsTab[]).map((item) => <button key={item} className={styles.secondaryButton} type="button"
        aria-pressed={item === tab} disabled={task.busy} onClick={() => select(item)}>{roomTabs[item]}</button>)}
    </div>
    {tab === "settings" ? <>
      {settings.canAlias ? <form className={styles.dialogFields} onSubmit={(event) => {
        event.preventDefault();
        if (published === undefined) return;
        const values = new FormData(event.currentTarget);
        void task.run(() => workspace.setAlias(roomId, String(values.get("alias") ?? ""), published), "Room address and directory updated.");
      }}>
        <label>Room address<input name="alias" defaultValue={settings.alias} placeholder="#room:example.org" /></label>
        <label><input type="checkbox" checked={published ?? false} disabled={published === undefined} onChange={(event) => setPublished(event.target.checked)} /> List in the public directory</label>
        {published === undefined ? <p>Directory visibility is unavailable while the server setting loads.</p> : null}
        <button className={styles.secondaryButton} disabled={task.busy || published === undefined}>Save room address</button>
      </form> : null}
      {settings.canAvatar ? <form className={styles.dialogFields} onSubmit={(event) => {
        event.preventDefault();
        const file = new FormData(event.currentTarget).get("avatar");
        if (file instanceof File && file.size) void task.run(async () => {
          await workspace.setRoomAvatar(roomId, file);
          setHasRoomAvatar(true);
        }, "Room avatar updated.");
      }}>
        <label>Room avatar<input name="avatar" type="file" accept="image/png,image/jpeg,image/gif,image/webp" required /></label>
        <button className={styles.secondaryButton} disabled={task.busy}>Save room avatar</button>
      </form> : null}
      {settings.canAvatar && hasRoomAvatar ? <ToolButton disabled={task.busy} onClick={() => void task.run(async () => {
        await workspace.removeRoomAvatar(roomId);
        setHasRoomAvatar(false);
      }, "Room avatar removed.")}>Remove room avatar</ToolButton> : null}
      {settings.canChangeGuestAccess ? <label className={styles.toggleRow}>
        <span><strong>Allow Matrix guest accounts</strong><small>Guests still need to meet the room’s join rules.</small></span>
        <input type="checkbox" role="switch" checked={guestAccess} disabled={task.busy} onChange={(event) => {
          const allowed = event.currentTarget.checked;
          void task.run(async () => {
            await workspace.setGuestAccess(roomId, allowed);
            setGuestAccess(allowed);
          }, "Guest access updated.");
        }} />
      </label> : null}
      {settings.canPower ? <form className={styles.dialogFields} onSubmit={(event) => {
        event.preventDefault();
        const values = new FormData(event.currentTarget);
        void task.run(() => workspace.setEventThreshold(roomId, String(values.get("type")), Number(values.get("level"))), "Room permission updated.");
      }}>
        <label>Room action<select name="type" required defaultValue="">
          <option value="">Choose an action</option>
          {Object.entries(powerEventLabels).map(([type, label]) => <option key={type} value={type}>{label}</option>)}
        </select></label>
        <label>Required power level<input name="level" type="number" step={1} required /></label>
        <button className={styles.secondaryButton} disabled={task.busy}>Save room permission</button>
      </form> : null}
    </> : null}
    {tab === "pins" && pinList ? <MessageList messages={pinList.messages} jump={jump}
      remove={pinList.editable ? (id) => void task.run(async () => {
        await workspace.pin(roomId, id, false);
        setPins(await workspace.pins(roomId));
      }) : undefined} empty="No pinned messages are available." /> : null}
    {tab === "files" ? <>
      <MessageList messages={files} jump={jump} empty="No shared files in this part of the room history." />
      {next ? <ToolButton disabled={task.busy} onClick={() => void task.run(() => loadFiles(next))}>Scan earlier messages</ToolButton> : null}
    </> : null}
    {tab === "threads" ? <>
      <MessageList messages={threadList} jump={(id) => {
        const selected = threadList.find((item) => item.id === id);
        if (selected) openThread(selected);
      }} empty="No threads in this room." label="Open thread" />
      {threadNext ? <ToolButton disabled={task.busy} onClick={() => void task.run(() => loadThreads(threadNext))}>Load more threads</ToolButton> : null}
    </> : null}
    {tab === "polls" ? <>
      {poll ? <>
        <div className={styles.workspaceActions}><ToolButton onClick={() => setPoll(undefined)}>All polls</ToolButton>
          <ToolButton disabled={task.busy} onClick={() => void task.run(() => openPoll(poll.id))}>Refresh poll</ToolButton></div>
        <h3>{poll.question}</h3>
        <form className={styles.dialogFields} onSubmit={(event) => {
          event.preventDefault();
          void task.run(async () => { await workspace.vote(roomId, poll.id, choices); await openPoll(poll.id); }, "Vote submitted.");
        }}>
          {poll.answers.map((answer) => <label key={answer.id}>
            <input type={poll.max === 1 ? "radio" : "checkbox"} name="answer" checked={choices.includes(answer.id)} disabled={poll.ended}
              onChange={(event) => setChoices((current) => poll.max === 1 ? [answer.id]
                : event.target.checked ? current.length < poll.max ? [...current, answer.id] : current : current.filter((id) => id !== answer.id))} />
            {answer.text}{answer.votes !== undefined ? ` · ${answer.votes}` : ""}
          </label>)}
          {!poll.ended ? <button className={styles.primaryButton} disabled={task.busy || !choices.length}>Vote</button> : <p>Poll ended.</p>}
        </form>
        {!poll.ended && poll.canEnd ? <ToolButton disabled={task.busy} onClick={() => void task.run(async () => {
          await workspace.endPoll(roomId, poll.id); await openPoll(poll.id);
        })}>End poll</ToolButton> : null}
      </> : <>
        <ul className={styles.workspaceList}>{polls.map((entry) => <li key={entry.id}><ToolButton disabled={task.busy}
          onClick={() => void task.run(() => openPoll(entry.id))}>{entry.question}{entry.ended ? " (ended)" : ""}</ToolButton></li>)}</ul>
        <ToolButton disabled={task.busy} onClick={() => setPolls(workspace.polls(roomId))}>Refresh polls</ToolButton>
        <form className={styles.dialogFields} onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const values = new FormData(form);
          const answers = String(values.get("answers") ?? "").split("\n").map((answer) => answer.trim()).filter(Boolean);
          void task.run(async () => {
            await workspace.createPoll(roomId, String(values.get("question") ?? ""), answers);
            setPolls(workspace.polls(roomId));
            form.reset();
          }, "Poll created.");
        }}>
          <label>Question<input required name="question" maxLength={300} /></label>
          <label>Options (one per line)<textarea required name="answers" rows={4} maxLength={2000} /></label>
          <button className={styles.secondaryButton} disabled={task.busy}>Create poll</button>
        </form>
      </>}
    </> : null}
    {tab === "widgets" ? <>
      <ul className={styles.workspaceList}>{settings.widgetList.map((item) => <li key={item.id}>
        <ToolButton onClick={() => setWidget(item)}>{item.name}</ToolButton>
        {settings.canWidgets ? <ToolButton disabled={task.busy} onClick={() => void task.run(async () => {
          await workspace.setWidget(roomId, { id: item.id, remove: true });
          setWidget(undefined); setSettings(workspace.roomSettings(roomId));
        })}>Remove</ToolButton> : null}
      </li>)}</ul>
      {widget ? <div>
        <p><a href={widget.url} target="_blank" rel="noopener noreferrer">Open {widget.name} in a new tab</a></p>
        <iframe className={styles.workspaceFrame} src={widget.url} sandbox="allow-scripts allow-forms" title={widget.name} referrerPolicy="no-referrer" />
      </div> : null}
      {settings.canWidgets ? <form className={styles.dialogFields} onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const values = new FormData(form);
        void task.run(async () => {
          await workspace.setWidget(roomId, { name: String(values.get("name") ?? ""), url: String(values.get("url") ?? "") });
          setSettings(workspace.roomSettings(roomId));
          form.reset();
        }, "Widget added.");
      }}>
        <label>Widget name<input name="name" required maxLength={80} /></label>
        <label>HTTPS widget URL<input name="url" required type="url" /></label>
        <button className={styles.secondaryButton} disabled={task.busy}>Add widget</button>
      </form> : null}
    </> : null}
    {tab === "export" ? <form className={styles.dialogFields} onSubmit={(event) => {
      event.preventDefault();
      void task.run(async () => {
        const messages: WorkspaceMessage[] = [];
        let from: string | undefined;
        for (let page = 0; page < 20; page++) {
          const data = await workspace.recentMessages(roomId, from);
          messages.push(...data.messages);
          if (!data.next || data.next === from) break;
          from = data.next;
        }
        downloadChat(room.name, [...new Map(messages.map((item) => [item.id, item])).values()], exportType);
      }, "Chat export downloaded.");
    }}>
      <p>Export up to 2,000 recent events you can read. This download may contain plaintext from encrypted chats.</p>
      <label>Format<select value={exportType} onChange={(event) => setExportType(event.target.value as typeof exportType)}>
        <option value="text">Plain text</option><option value="html">HTML</option><option value="json">JSON</option>
      </select></label>
      <button className={styles.primaryButton} disabled={task.busy}>Download chat export</button>
    </form> : null}
    {task.status}
  </ToolDialog>;
}

function MessageList({ messages, jump, remove, empty, label = "Open message" }: {
  messages: WorkspaceMessage[]; jump(id: string): void; remove?(id: string): void; empty: string; label?: string;
}) {
  if (!messages.length) return <p>{empty}</p>;
  return <ul className={styles.workspaceList}>{messages.map((message) => <li key={message.id}>
    <div><strong><ChatText value={message.body} /></strong><p>{message.sender}</p></div>
    <ToolButton onClick={() => jump(message.id)}>{label}</ToolButton>
    {remove ? <ToolButton onClick={() => remove(message.id)}>Unpin</ToolButton> : null}
  </li>)}</ul>;
}

function downloadChat(name: string, messages: WorkspaceMessage[], format: "text" | "json" | "html") {
  const ordered = [...messages].sort((a, b) => a.timestamp - b.timestamp);
  const text = ordered.map(({ timestamp, sender, body }) => `[${new Date(timestamp).toISOString()}] ${sender}: ${body}`).join("\n");
  const payload = format === "json" ? JSON.stringify(ordered, null, 2) : format === "html"
    ? `<!doctype html><meta charset="utf-8"><title>Delima chat export</title><pre>${escapeHtml(text)}</pre>` : text;
  const url = URL.createObjectURL(new Blob([payload], { type: { json: "application/json", text: "text/plain", html: "text/html" }[format] }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${name.trim().replace(/[^\p{L}\p{N}._-]+/gu, "-").slice(0, 80) || "delima-chat"}.${format === "text" ? "txt" : format}`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function AccountTools({ workspace, close }: { workspace: MatrixWorkspace; close(): void }) {
  return <ToolDialog title="Matrix device verification" close={close}>
    <VerificationTool workspace={workspace} />
  </ToolDialog>;
}

export function MatrixAccountPanel({ workspace, page }: { workspace: MatrixWorkspace; page: "profile" | "sessions" | "notifications" }) {
  const [draftName, setDraftName] = useState<string>();
  const profileData = useSettingsData(useCallback(async () => {
    const [profile, permissions] = await Promise.all([
      workspace.profile(), workspace.serverSettings().catch(() => undefined),
    ]);
    return { profile, permissions };
  }, [workspace]), page === "profile");
  const profile = profileData.data?.profile;
  const profilePermissions = profileData.data?.permissions;
  const name = draftName ?? profile?.name ?? "";
  const devicesData = useSettingsData(useCallback(() => workspace.devices(), [workspace]), page === "sessions");
  const keywordsData = useSettingsData(useCallback(() => workspace.keywords(), [workspace]), page === "notifications");
  const rulesData = useSettingsData(useCallback(() => workspace.accountNotificationRules(), [workspace]), page === "notifications");
  const devices = devicesData.data ?? [];
  const keywords = keywordsData.data ?? [];
  const accountRules = rulesData.data ?? [];
  const [session, setSession] = useState<string>();
  const task = useTask();
  return <>
    {page === "profile" ? <section className={styles.detailsSection}>
      <h3>Profile</h3>
      <SettingsDataStatus state={profileData} label="profile" />
      {profile ? <form className={styles.dialogFields} onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const file = new FormData(form).get("avatar");
        const avatar = file instanceof File && file.size > 0 ? file : undefined;
        const changedName = profilePermissions?.canChangeName !== false && name.trim() !== profile.name ? name : undefined;
        if (!avatar && changedName === undefined) return;
        void task.run(async () => {
          await workspace.setProfile(changedName, avatar);
          const updated = await workspace.profile();
          form.reset();
          profileData.setData({ profile: updated, permissions: profilePermissions });
          setDraftName(undefined);
        }, "Profile updated.");
      }}>
        <label>Display name<input value={name} onChange={(event) => setDraftName(event.target.value)} maxLength={100} disabled={task.busy || profilePermissions?.canChangeName === false} /></label>
        {profilePermissions?.canChangeAvatar !== false ? <label>New avatar<input name="avatar" type="file" accept="image/png,image/jpeg,image/gif,image/webp" disabled={task.busy} /></label> : null}
        {profilePermissions?.canChangeName !== false || profilePermissions.canChangeAvatar
          ? <button className={styles.secondaryButton} disabled={task.busy}>Save profile</button> : null}
        {profile.avatar && profilePermissions?.canChangeAvatar !== false ? <ToolButton disabled={task.busy} onClick={() => void task.run(async () => {
          await workspace.removeProfileAvatar();
          profileData.setData({ profile: { ...profile, avatar: undefined }, permissions: profilePermissions });
        }, "Avatar removed.")}>Remove avatar</ToolButton> : null}
      </form> : null}
    </section> : null}
    {page === "sessions" ? <section className={styles.detailsSection}>
      <h3>Sessions</h3>
      <SettingsDataStatus state={devicesData} label="sessions" />
      {devicesData.data?.length === 0 ? <p>No devices listed.</p> : null}
      <ul className={styles.workspaceList}>{devices.map((device) => <li key={device.id}>
        <div><strong>{device.name}{device.current ? " (current)" : ""}</strong><p>{device.id}</p>
          {device.lastSeen ? <small>Last seen {new Date(device.lastSeen).toLocaleString()}</small> : null}</div>
        <form className={styles.workspaceActions} onSubmit={(event) => {
          event.preventDefault();
          const next = String(new FormData(event.currentTarget).get("name") ?? "");
          void task.run(async () => { await workspace.renameDevice(device.id, next); devicesData.setData(await workspace.devices()); }, "Session renamed.");
        }}><input name="name" aria-label={`Name for ${device.name}`} defaultValue={device.name} required maxLength={100} />
          <button className={styles.secondaryButton} disabled={task.busy}>Rename</button>
        </form>
        {!device.current ? <ToolButton disabled={task.busy} onClick={() => setSession(device.id)}>Sign out session</ToolButton> : null}
      </li>)}</ul>
      {session ? <form className={styles.dialogFields} onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const password = String(new FormData(form).get("password") ?? "");
        form.reset();
        void task.run(async () => { await workspace.signOutDevice(session, password || undefined); setSession(undefined); devicesData.setData(await workspace.devices()); }, "Session signed out.");
      }}>
        <p>Sign out session {session}?</p>
        <label>Matrix password if required<input name="password" type="password" autoComplete="current-password" /></label>
        <div className={styles.workspaceActions}><ToolButton onClick={() => setSession(undefined)}>Cancel</ToolButton>
          <button className={styles.primaryButton} disabled={task.busy}>Confirm sign out</button></div>
      </form> : null}
    </section> : null}
    {page === "notifications" ? <section className={styles.detailsSection}>
      <h3>Account keyword notifications</h3>
      <SettingsDataStatus state={keywordsData} label="keywords" />
      {keywordsData.data?.length === 0 ? <p>No keywords added.</p> : null}
      <ul className={styles.workspaceList}>{keywords.map((keyword) => <li key={keyword.id}>
        <strong>{keyword.pattern}</strong>
        <ToolButton disabled={task.busy} onClick={() => void task.run(async () => { await workspace.removeKeyword(keyword.id); keywordsData.setData(await workspace.keywords()); })}>Remove</ToolButton>
      </li>)}</ul>
      <form className={styles.workspaceActions} onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const value = String(new FormData(form).get("keyword") ?? "");
        void task.run(async () => { await workspace.addKeyword(value); keywordsData.setData(await workspace.keywords()); form.reset(); });
      }}>
        <input aria-label="Keyword or phrase" name="keyword" required maxLength={100} />
        <button className={styles.secondaryButton} disabled={task.busy}>Add keyword</button>
      </form>
      <h3>Account notification rules</h3>
      <SettingsDataStatus state={rulesData} label="notification rules" />
      {rulesData.data?.length === 0 ? <p>No account notification rules are available.</p> : null}
      {accountRules.length ? <div className={styles.dialogFields}>{[
        { kind: "override", name: "Overrides" },
        { kind: "content", name: "Keywords" },
        { kind: "room", name: "Rooms" },
        { kind: "sender", name: "Senders" },
        { kind: "underride", name: "Default and fallback rules" },
      ].map(({ kind, name: groupName }) => {
        const rules = accountRules.filter((rule) => rule.kind === kind);
        return rules.length ? <details key={kind} className={styles.matrixSettingGroup}>
          <summary>{groupName} ({rules.length})</summary>
          <div className={styles.dialogFields}>{rules.map((rule) => (
            <div key={rule.id} className={styles.matrixRule}>
              <label className={styles.matrixCheckbox}>
                <input type="checkbox" checked={rule.enabled} disabled={task.busy} onChange={(event) => {
                  const enabled = event.currentTarget.checked;
                  void task.run(async () => {
                    await workspace.setAccountNotificationRule(rule.kind, rule.id, enabled);
                    rulesData.setData(accountRules.map((entry) =>
                      entry.kind === rule.kind && entry.id === rule.id ? { ...entry, enabled } : entry,
                    ));
                  });
                }} /> {rule.name}
              </label>
              <select aria-label={`Action for ${rule.name}`} disabled={task.busy}
                value={rule.actions.some((action) => action === "notify" || action === "coalesce") ? "notify" : "silent"}
                onChange={(event) => {
                  const notify = event.currentTarget.value === "notify";
                  void task.run(async () => {
                    await workspace.setAccountNotificationActions(rule.kind, rule.id, rule.actions, notify);
                    rulesData.setData(await workspace.accountNotificationRules());
                  });
                }}>
                <option value="notify">Notify</option>
                <option value="silent">Suppress notifications</option>
              </select>
            </div>
          ))}</div>
        </details> : null;
      })}</div> : null}
    </section> : null}
    {task.status}
  </>;
}

function VerificationTool({ workspace, contact }: { workspace: MatrixWorkspace; contact?: { roomId: string; userId: string } }) {
  const flow = useRef<WorkspaceVerification | undefined>(undefined);
  const unsubscribe = useRef<(() => void) | undefined>(undefined);
  const active = useRef(false);
  const [state, setState] = useState<ReturnType<WorkspaceVerification["state"]>>();
  const [image, setImage] = useState("");
  const task = useTask();
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      unsubscribe.current?.();
      flow.current?.dispose();
    };
  }, []);
  function stop() {
    unsubscribe.current?.();
    flow.current?.dispose();
    flow.current = undefined;
    setImage("");
    setState(undefined);
  }
  async function begin() {
    const verification = await workspace.startVerification(contact);
    if (!active.current) { verification.dispose(); return; }
    flow.current = verification;
    function refresh() { setState(verification.state()); }
    refresh();
    unsubscribe.current = verification.subscribe(refresh);
  }
  async function showQr() {
    const verification = flow.current;
    if (!verification) return;
    const { toDataURL } = await import("qrcode");
    const bytes = await verification.showQr();
    const url = await toDataURL([{ mode: "byte", data: new Uint8Array(bytes) }], { width: 232, errorCorrectionLevel: "M" });
    if (flow.current === verification) setImage(url);
  }
  async function scanQr(file: File) {
    const verification = flow.current;
    if (!verification) return;
    if (file.size > 8 * 1024 * 1024) throw new Error("Choose a QR image under 8 MiB.");
    const { default: decode } = await import("jsqr");
    const bitmap = await createImageBitmap(file);
    try {
      const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("The browser can’t read the QR image.");
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const frame = context.getImageData(0, 0, canvas.width, canvas.height);
      const code = decode(frame.data, frame.width, frame.height);
      if (!code) throw new Error("The picture doesn’t contain a readable QR code.");
      if (flow.current === verification) await verification.scanQr(new Uint8ClampedArray(code.binaryData));
    } finally { bitmap.close(); }
  }
  return <div className={styles.dialogFields}>
    {!state ? <ToolButton onClick={() => void task.run(begin)} disabled={task.busy}>{contact ? "Send or accept verification request" : "Start device verification"}</ToolButton> : null}
    {state && !state.ready && !state.sas && !state.confirmQr && !state.complete && !state.failed
      ? <p role="status">Waiting for the other Matrix client…</p> : null}
    {state?.ready ? <div className={styles.workspaceActions}>
      <ToolButton disabled={task.busy} onClick={() => void task.run(showQr)}>Show QR code</ToolButton>
      <ToolButton disabled={task.busy} onClick={() => void task.run(async () => { setImage(""); await flow.current?.compare(); })}>Compare codes</ToolButton>
      <label>Scan a QR image<input type="file" accept="image/png,image/jpeg,image/webp" disabled={task.busy} onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        if (file) void task.run(() => scanQr(file));
      }} /></label>
    </div> : null}
    {image && state?.ready ? <>
      <p>Scan this code with the other Matrix device.</p>
      {/* This locally generated QR contains an operation-scoped SDK challenge. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={image} width={232} height={232} alt="Matrix verification QR code" />
    </> : null}
    {state?.sas ? <div>
      <p>Compare the same code on both devices before confirming.</p>
      {state.sas.emoji ? <p className={styles.sasEmoji}>{state.sas.emoji.map(([symbol, label], index) => <span key={index}><b>{symbol}</b><small>{label}</small></span>)}</p> : null}
      {state.sas.decimal ? <p>{state.sas.decimal.join(" · ")}</p> : null}
    </div> : null}
    {state?.confirmQr ? <p>Confirm that you just scanned this code with the other device.</p> : null}
    {state?.sas || state?.confirmQr ? <div className={styles.workspaceActions}>
      <ToolButton disabled={task.busy} onClick={() => void task.run(async () => { await flow.current?.confirm(true); })}>Confirm verification</ToolButton>
      <ToolButton disabled={task.busy} onClick={() => void task.run(async () => { await flow.current?.confirm(false); })}>Cancel verification</ToolButton>
    </div> : null}
    {state?.complete ? <p role="status">Verification complete.</p> : null}
    {state?.failed ? <p role="alert">Verification ended before it completed.</p> : null}
    {state ? <ToolButton onClick={stop}>{state.complete || state.failed ? "Done" : "Stop verification"}</ToolButton> : null}
    {task.status}
  </div>;
}

function WorkspaceRooms({ rooms, open, busy, remove, empty }: {
  rooms: readonly WorkspaceRoom[];
  open(room: WorkspaceRoom): void;
  busy?: boolean;
  remove?(room: WorkspaceRoom): void;
  empty: string;
}) {
  return rooms.length ? <ul className={styles.workspaceList}>
    {rooms.map((room) => <li key={room.id}>
      <div><strong>{room.name}</strong>{room.topic ? <p>{room.topic}</p> : null}
        {room.alias ? <small>{room.alias}</small> : null}</div>
      <ToolButton disabled={busy} onClick={() => open(room)}>{room.joined ? "Open" : "Join"}</ToolButton>
      {remove ? <ToolButton disabled={busy} onClick={() => remove(room)}>Remove from Space</ToolButton> : null}
    </li>)}
  </ul> : <p className={styles.roomBrowserEmpty}>{empty}</p>;
}

const roomBrowserTabs = [
  { id: "spaces", label: "Spaces", Icon: FolderOpen },
  { id: "favorites", label: "Favorites", Icon: Star },
  { id: "directory", label: "Public directory", Icon: Compass },
] as const;

export function RoomNavigator({ workspace, openRoom, join, close }: {
  workspace: MatrixWorkspace;
  openRoom(roomId: string): void;
  join(roomId: string): Promise<string>;
  close(): void;
}) {
  const [tab, setTab] = useState<"spaces" | "favorites" | "directory">("spaces");
  const [newSpaces, setNewSpaces] = useState<WorkspaceRoom[]>([]);
  const [space, setSpace] = useState<WorkspaceRoom>();
  const [results, setResults] = useState<WorkspaceRoom[]>([]);
  const [next, setNext] = useState<string>();
  const [query, setQuery] = useState("");
  const [lastQuery, setLastQuery] = useState("");
  const [name, setName] = useState("");
  const [isPublic, setPublic] = useState(false);
  const [child, setChild] = useState("");
  const [creating, setCreating] = useState(false);
  const task = useTask();
  const joinedRooms = workspace.listDirectoryRooms();
  const joinedIds = new Set(joinedRooms.map(({ id }) => id));
  const rooms = [...joinedRooms, ...newSpaces.filter(({ id }) => !joinedIds.has(id))];

  async function browseSpace(room: WorkspaceRoom, from?: string) {
    const page = await workspace.spaceRooms(room.id, from);
    setSpace(room);
    setResults((current) => from ? [...current, ...page.rooms.filter((item) => !current.some(({ id }) => id === item.id))] : page.rooms);
    setNext(page.next);
  }

  async function browsePublic(search: string, from?: string) {
    const page = await workspace.publicRooms(search, from);
    setResults((current) => from ? [...current, ...page.rooms.filter((item) => !current.some(({ id }) => id === item.id))] : page.rooms);
    setNext(page.next);
    setLastQuery(search);
  }

  function open(room: WorkspaceRoom) {
    void task.run(async () => {
      const id = room.joined ? room.id : await join(room.alias ?? room.id);
      if (room.space) {
        const selected = { ...room, id, joined: true };
        await browseSpace(selected);
        setTab("spaces");
        setNewSpaces((current) => current.some((item) => item.id === id) ? current : [...current, selected]);
      } else {
        openRoom(id);
        close();
      }
    });
  }

  function switchTab(target: typeof tab) {
    setTab(target);
    setSpace(undefined);
    setResults([]);
    setNext(undefined);
    setCreating(false);
    if (target === "directory") void task.run(() => browsePublic(""));
  }

  return <ToolDialog title="Room browser" icon={<FolderOpen />} close={close}>
    <div className={styles.roomBrowser}>
      <div className={styles.roomBrowserNav} role="group" aria-label="Room views">
        {roomBrowserTabs.map(({ id, label, Icon }) => <button key={id} type="button" aria-pressed={tab === id}
          disabled={task.busy} onClick={() => switchTab(id)}>
          <Icon aria-hidden="true" />{label}
        </button>)}
      </div>
      {tab === "favorites" ? <>
        <h3>Favorites</h3><WorkspaceRooms rooms={rooms.filter(({ favorite }) => favorite)} open={open} busy={task.busy} empty="You haven’t marked any rooms as favorites." />
        <h3>Low priority</h3><WorkspaceRooms rooms={rooms.filter(({ lowPriority }) => lowPriority)} open={open} busy={task.busy} empty="You have no low-priority rooms." />
      </> : null}
      {tab === "directory" ? <>
        <form className={styles.roomBrowserSearch} onSubmit={(event) => { event.preventDefault(); void task.run(() => browsePublic(query)); }}>
          <input aria-label="Search public rooms" placeholder="Search public rooms" type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
          <button className={styles.secondaryButton} disabled={task.busy}>Search</button>
        </form>
        {!task.busy || results.length ? <WorkspaceRooms rooms={results} open={open} busy={task.busy} empty="No public rooms match your search." /> : null}
        {next ? <ToolButton disabled={task.busy} onClick={() => void task.run(() => browsePublic(lastQuery, next))}>Load more rooms</ToolButton> : null}
      </> : null}
      {tab === "spaces" && space ? <>
        <div className={styles.roomBrowserHeading}>
          <button type="button" className={styles.secondaryButton} disabled={task.busy} onClick={() => switchTab("spaces")}><ArrowLeft aria-hidden="true" />All Spaces</button>
          <h3>{space.name}</h3>
        </div>
        <WorkspaceRooms rooms={results} open={open} busy={task.busy} empty="There are no rooms in this Space yet." remove={workspace.canManageSpace(space.id) ? (room) =>
          void task.run(async () => { await workspace.setSpaceChild(space.id, room.id, false); await browseSpace(space); }) : undefined} />
        {next ? <ToolButton disabled={task.busy} onClick={() => void task.run(() => browseSpace(space, next))}>Load more rooms</ToolButton> : null}
        {workspace.canManageSpace(space.id) ? <form className={styles.workspaceActions} onSubmit={(event) => {
          event.preventDefault();
          void task.run(async () => { await workspace.setSpaceChild(space.id, child, true); await browseSpace(space); setChild(""); });
        }}><select aria-label="Room to add" value={child} onChange={(event) => setChild(event.target.value)} required>
          <option value="">Choose a joined room</option>
          {rooms.filter(({ id }) => id !== space.id && !results.some((room) => room.id === id)).map((room) => <option key={room.id} value={room.id}>{room.name}</option>)}
        </select><button className={styles.secondaryButton} disabled={task.busy || !child}>Add to Space</button></form> : null}
      </> : null}
      {tab === "spaces" && !space ? <>
        <div className={styles.roomBrowserHeading}>
          <h3>Your Spaces</h3>
          {!creating ? <button type="button" className={styles.primaryButton} disabled={task.busy} onClick={() => setCreating(true)}><Plus aria-hidden="true" />New Space</button> : null}
        </div>
        <WorkspaceRooms rooms={rooms.filter((room) => room.space)} open={open} busy={task.busy} empty="You haven’t joined a Space yet." />
        {creating ? <form className={styles.roomBrowserCreate} onSubmit={(event) => {
          event.preventDefault();
          void task.run(async () => {
            const id = await workspace.createSpace(name, isPublic);
            const created = { id, name: name.trim(), joined: true, space: true };
            setNewSpaces((current) => [...current, created]);
            setName("");
            setPublic(false);
            setCreating(false);
          }, "Space created.");
        }}>
          <label className={styles.roomBrowserName}>Space name<input required autoFocus maxLength={100} value={name} disabled={task.busy} onChange={(event) => setName(event.target.value)} /></label>
          <label className={styles.roomBrowserVisibility}>
            <input type="checkbox" checked={isPublic} disabled={task.busy} onChange={(event) => setPublic(event.target.checked)} />
            <span><strong>Public Space</strong><small>Anyone can find and join it. Leave this unchecked for an invite-only Space.</small></span>
          </label>
          <div className={styles.roomBrowserFormActions}>
            <button type="button" className={styles.secondaryButton} disabled={task.busy} onClick={() => { setCreating(false); setName(""); setPublic(false); }}>Cancel</button>
            <button className={styles.primaryButton} disabled={task.busy || !name.trim()}>Create Space</button>
          </div>
        </form> : null}
      </> : null}
      {task.status}
    </div>
  </ToolDialog>;
}
