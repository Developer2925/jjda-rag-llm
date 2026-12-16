import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";
import { applyPalette, readPalette } from "./palettes";

const container = document.getElementById("root");
if (!container) throw new Error("root element missing");

// A saved palette is loaded before the first paint, so there is no flash of the default colours.
const show = () =>
  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
applyPalette(readPalette(), false).then(show, show);
