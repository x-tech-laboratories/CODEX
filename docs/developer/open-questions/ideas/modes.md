---
title: "Idea: modes"
---

* Codex Modes (user can toggle in between modes in the ui or done automatically based on user activity)
  * Each mode will have different behaviors, memory access and instruction prompts as detailed below
  * Background Mode
    * work happens in background when codex isnt being used
    * Works mainly with long term memory
    * Reviewing Recent events
    * Reviewing memories
      * Pruning
      * Linking
      * Adding and research
    * Responding to scheduled jobs
    * Responding to external events
    * Floating relevant information from background tasks
      * Either immediately to the user, via in ui or notification
      * On next open conversation
  * Open Conversation
    * Works when codex is in focus, user wants to chat or no specific context or work is being done.
    * Works mainly with long term memory and its own global conversation context
    * Converses with user
    * Reviews recent memory when relevant to conversation
    * Emotion Management
    * Brings up things floated from from background tasks and events
      * Things from from recent events
      * Changes to memory
        * New thing model found by research
        * Thing model linked or pruned etc
      * Changes to background tasks
        * Reminders or actions taken by scheudles and external events
    * Updates memories and contexts for future prompts
    * Triggers action mode when actions are generated from the conversation or user instructions.
  * Action mode
    * Focusing specifically on a task assigned by the user, either user directed, semi autonomously or autonomously.
    * Refer to main agentic loop
      * Establishes an end goal
        * Develops a plan
        * Develops verification mechanisms
        * Works until verification is complete and end goal is achieved.
