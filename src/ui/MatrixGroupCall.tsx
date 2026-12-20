"use client";

import { useEffect, useRef, useState } from "react";
import { ElementCall, initializeElementCall, UserIntent, type ElementCallHandle } from "@element-hq/element-call-component";
import "@vector-im/compound-web/dist/style.css";
import "@element-hq/element-call-component/style.css";
import type { MatrixWorkspace } from "@/src/matrix/workspace";
import { ToolDialog } from "./WorkspaceTools";
import styles from "./DelimaApp.module.css";

let initialization: Promise<void> | undefined;

export default function MatrixGroupCall({ workspace, roomId, fallbackUrl, close }: {
  workspace: MatrixWorkspace;
  roomId: string;
  fallbackUrl?: string;
  close(): void;
}) {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(false);
  const [portal, setPortal] = useState<HTMLElement | null>(null);
  const call = useRef<ElementCallHandle>(null);
  const closing = useRef(false);
  useEffect(() => {
    let active = true;
    initialization ??= initializeElementCall().catch((error: unknown) => {
      initialization = undefined;
      throw error;
    });
    void initialization.then(
      () => { if (active) setReady(true); },
      () => { if (active) setError(true); },
    );
    return () => { active = false; };
  }, []);
  const context = ready && !error ? workspace.callContext(roomId) : undefined;
  function leave() {
    if (closing.current) return;
    closing.current = true;
    if (call.current) void call.current.hangUp().catch(() => undefined).finally(close);
    else close();
  }
  return <ToolDialog title="Matrix group call" close={leave}>
    {!ready && !error ? <p role="status">Loading the call…</p> : null}
    {error ? <p role="alert">The group calling interface couldn’t be initialized.</p> : null}
    {fallbackUrl ? <p><a href={fallbackUrl} target="_blank" rel="noopener noreferrer" onClick={leave}>Open call in a new tab</a></p> : null}
    <p><a href="https://github.com/jbrgilbrech/delima-client" target="_blank" rel="noopener noreferrer">Delima source code</a></p>
    {context ? <section ref={setPortal} className={styles.workspaceCall} aria-label="MatrixRTC call controls">
      <ElementCall client={context.client} room={context.room} intent={UserIntent.StartNewCall} ref={call}
        portalRoot={portal} hostBridge={{ close: async () => close() }} />
    </section> : null}
  </ToolDialog>;
}
