import { render } from "preact";
import { App } from "./app";
import { prepareOfflineSupport } from "./offline";
import "./tokens.css";
import "./styles.css";

document.documentElement.lang = "ar";
document.documentElement.dir = "rtl";

void prepareOfflineSupport();
render(<App />, document.getElementById("app")!);
