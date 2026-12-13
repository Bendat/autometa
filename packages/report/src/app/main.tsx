import { render } from "preact";

import "./styles.css";
import "./accents.js";
import { boot } from "./load.js";
import { App } from "./ui/App.js";

render(<App />, document.getElementById("app") as HTMLElement);
boot();
