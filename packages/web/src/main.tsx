import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RegistryProvider } from "@effect/atom-react";
import { RouterProvider } from "@tanstack/react-router";
import { makeRouter } from "./router";
import { appRuntime } from "./runtime/app-runtime";
import { RuntimeContext } from "./runtime/RuntimeContext";
import "./styles.css";

const router = makeRouter(appRuntime);
const root = document.getElementById("root");
if (root) createRoot(root).render(<StrictMode><RuntimeContext.Provider value={appRuntime}><RegistryProvider><RouterProvider router={router} /></RegistryProvider></RuntimeContext.Provider></StrictMode>);
