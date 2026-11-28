// Starts the page on whichever host it runs, the desktop app or a browser, in X-App's base app.

import "./app.css";
import { render_app } from "@x-tech-laboratories/x-app/app/web/app_page";

import { app_pages } from "./pages.tsx";

void render_app(app_pages);
