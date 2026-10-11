/** The browser router over the shared route table (src/routes.tsx). */
import { createBrowserRouter } from "react-router";
import { routes } from "./routes.tsx";

export const router = createBrowserRouter(routes);
