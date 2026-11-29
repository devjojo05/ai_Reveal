import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { App } from "./App";

if (window.matchMedia("(prefers-color-scheme: dark)").matches && localStorage.getItem("theme") !== "light") document.documentElement.classList.add("dark");
if (localStorage.getItem("theme") === "dark") document.documentElement.classList.add("dark");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
