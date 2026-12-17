# CODEX as X-App's Nix lib builds it; the flake and shell.nix both read it.
{
  name = "codex";
  display_name = "CODEX";
  env_prefix = "CODEX";
  src = ../.;
  description = "Contexts that gather tasks, notes, files, emails and links from the apps that keep them";
  module_description = "a web app of contexts gathering items from other apps, that its devices sync with";
  desktop_comment = "Contexts that gather items from other apps";
  desktop_categories = [ "Office" ];
  port = 7770;
  # The daemon's libp2p sync port, TCP and UDP, which the module's syncPort defaults to and openFirewall opens.
  sync_port = 27771;
  database_file = "codex.db";
  sync_example = "https://codex.example.org/api/";
  # Opens codex://<page> links, such as a reminder's, in the desktop app.
  link_scheme = "codex";
  # The lock names RoboBuddy (which the page bundles) by ssh, which needs a key; the same commit comes over https.
  git_dependencies = {
    "node_modules/@x-tech-laboratories/robobuddy" = "https://github.com/x-tech-laboratories/RoboBuddy.git";
  };
}
