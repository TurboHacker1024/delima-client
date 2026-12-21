import { createRoot } from "react-dom/client";
import { DelimaRoot } from "@/src/application/DelimaRoot";
import "@/app/globals.css";
import "./style.css";

const root = createRoot(document.getElementById("root")!);
root.render(<DelimaRoot />);
