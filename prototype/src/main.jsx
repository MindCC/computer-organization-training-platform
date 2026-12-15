import React from "react";
import { createRoot } from "react-dom/client";
import "@fontsource/newsreader/700.css";
import "@fontsource/manrope/400.css";
import "@fontsource/manrope/500.css";
import "@fontsource/manrope/600.css";
import "@fontsource/manrope/700.css";
import "cn-fontsource-smiley-sans-oblique-regular/font.css";
import { App } from "./App.jsx";
import "./styles.css";
import "./classroom.css";
import "./coaUiV1.css";

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
