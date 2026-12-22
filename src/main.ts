import "@fontsource-variable/bricolage-grotesque/opsz.css";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./style.css";
import "./preview.css";
import { mount } from "./app";
import "./tip";
import { probeAvif } from "./formats";

void probeAvif();
mount(document.getElementById("app")!);
