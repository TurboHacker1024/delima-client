import { createRoot } from "react-dom/client";
import { DelimaRoot } from "@/src/application/DelimaRoot";
import { desktopGiphyKey } from "@/src/platform/desktop";
import "@/app/globals.css";
import "./style.css";

const root = createRoot(document.getElementById("root")!);
void desktopGiphyKey().then((giphyApiKey) => root.render(<DelimaRoot giphyApiKey={giphyApiKey} />));
