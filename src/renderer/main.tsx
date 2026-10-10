import { createRoot } from "react-dom/client";
import App from "./App";
import { connect } from "./store";

connect().then(() => {
  createRoot(document.getElementById("root")!).render(<App />);
});
