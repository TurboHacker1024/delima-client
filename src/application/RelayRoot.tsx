"use client";

import { useEffect, useState } from "react";
import { RelayApp } from "@/src/ui";
import { ErrorBoundary } from "./ErrorBoundary";
import { RelayController } from "./relay-controller";
import { useRelayStore } from "./relay-store";

export function RelayRoot() {
  const view = useRelayStore((state) => state.view);
  const [controller] = useState(() => new RelayController());

  useEffect(() => {
    void controller.boot();
    return () => controller.dispose();
  }, [controller]);

  return (
    <ErrorBoundary>
      <RelayApp
        view={view}
        actions={controller.actions}
        brandName="Relay"
      />
    </ErrorBoundary>
  );
}
