// The CODEX documentation site, built with the X-App site framework and published on GitHub Pages.
import { define_site } from "@x-tech-laboratories/x-app/site/model";

export default define_site({
  title: "CODEX",
  description: "A personal assistant and a personal knowledge base in one application, on your own computer.",
  site: "https://x-tech-laboratories.github.io",
  base: "/CODEX/",
  content: ".",
  logo: "../resources/icon.svg",
  social: [{ icon: "github", label: "GitHub", href: "https://github.com/x-tech-laboratories/CODEX" }],
  edit_link: "https://github.com/x-tech-laboratories/CODEX/edit/main/docs/",
  last_updated: true,
  theme_key: "codex-docs-theme",
  css: [
    "@x-tech-laboratories/halon/halon-tokens.css",
    "@x-tech-laboratories/halon/halon.css",
    "@x-tech-laboratories/halon/site.css",
    "@fontsource/noto-sans/400.css",
    "@fontsource/noto-sans/500.css",
    "@fontsource/noto-sans/600.css",
    "@fontsource/noto-sans/700.css",
  ],
  sidebar: [
    { slug: "", label: "Home" },
    { label: "User guide", autogenerate: { directory: "user" } },
    {
      label: "Developer guide",
      items: [
        { label: "Goal", autogenerate: { directory: "developer/goals" } },
        { label: "Architecture", autogenerate: { directory: "developer/architecture" } },
        { label: "Open questions", autogenerate: { directory: "developer/open-questions" } },
        { label: "Decisions", autogenerate: { directory: "developer/decisions" } },
        { label: "Roadmap", autogenerate: { directory: "developer/roadmap" } },
        { label: "Done", collapsed: true, autogenerate: { directory: "developer/done" } },
      ],
    },
  ],
});
