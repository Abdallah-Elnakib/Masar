import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import "./styles.css";
import "./theme.css";
import "./theme-palette.css";
import "./call-selection-page.css";
import "./quality-experience.css";
import "./sidebar-redesign.css";
import "./login-redesign.css";
import "./teams-page.css";
import "./liquid-glass-pages.css";
import "./workspace-theme-overrides.css";

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);