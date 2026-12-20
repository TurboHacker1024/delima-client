"use client";

import { useEffect, useState } from "react";
import { DelimaApp } from "@/src/ui";
import { GiphyKeyContext } from "@/src/ui/GifPicker";
import { ErrorBoundary } from "./ErrorBoundary";
import { DelimaController } from "./delima-controller";
import { useDelimaStore } from "./delima-store";

export function DelimaRoot({ giphyApiKey }: { giphyApiKey?: string }) {
  const view = useDelimaStore((state) => state.view);
  const [controller] = useState(() => new DelimaController());

  useEffect(() => {
    void controller.boot();
    return () => controller.dispose();
  }, [controller]);

  return (
    <ErrorBoundary>
      <GiphyKeyContext.Provider value={giphyApiKey}>
        <DelimaApp view={view} actions={controller.actions} brandName="Delima" />
      </GiphyKeyContext.Provider>
    </ErrorBoundary>
  );
}
