import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import { DEMO } from "./demo.js";
import "./styles.css";

if (DEMO) document.title = "Family Planner demo";
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
createRoot(document.getElementById("root")).render(<App />);
