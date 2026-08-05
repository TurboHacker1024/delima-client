"use client";

import { useEffect, useState } from "react";
import { DelimaApp } from "@/src/ui";
import { ErrorBoundary } from "./ErrorBoundary";
import { DelimaController } from "./delima-controller";
import { useDelimaStore } from "./delima-store";

export function DelimaRoot() {
  const view = useDelimaStore((state) => state.view);
  const [controller] = useState(() => new DelimaController());

  useEffect(() => {
    void controller.boot();
    return () => controller.dispose();
  }, [controller]);

  return (
    <ErrorBoundary>
      <DelimaApp
        view={view}
        actions={controller.actions}
        brandName="Delima"
      />
    </ErrorBoundary>
  );
}
