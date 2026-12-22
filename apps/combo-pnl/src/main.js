import { createApp } from "vue";
import App from "./App.vue";
import "../../../lib/styles.css";
import "./embedded/embedded.css";

if (window.self !== window.top) {
  const theme = new URLSearchParams(window.location.search).get("theme");
  document.documentElement.classList.add("embedded");
  document.documentElement.classList.toggle("embedded-light", theme === "light");
}

createApp(App).mount("#app");
