# The Thunderbird add-on

[How CODEX is put together](../architecture.md)

The add-on that sends emails into contexts lives in X-Mail, not here. It talks to CODEX like any other program.

**Code:** `../X-Mail` (`src/thunderbird/`); here, only the `email` collector

![The Thunderbird add-on](../../diagrams/architecture/the-thunderbird-add-on-1.png)

## How it works

1. Its popup reads the email shown.
2. It lists the contexts from the server, with the ones already holding it ticked.
3. It calls `add_item` with collector `email`.

It talks to the server's API with a token, like any other program. So CODEX holds nothing of it but the `email`
collector.
