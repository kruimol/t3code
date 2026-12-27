# Brain

The brain is a folder of Markdown notes that all your agents share: `~/brain` on the environment's
machine, a git repository with a `brain` script and a `notes` folder. T3 Code uses it when it exists.

**Settings → Brain** lists the notes. Search looks in names and text. Every save, delete and undo is
committed and pushed right away.

- **Undo** under **Recent changes** puts the notes from that change back, also when an agent made it.
  It is refused when a note was changed again later: undo the newest change first.
- If an agent changes a note while you edit it, your save is refused and nothing is lost.
- The first line of a note, `# topic: what is in here`, is what agents see when they pick notes to read.

## Save from a chat

Select the brain icon under an agent's reply. The [text generation model](./text-generation.md)
shortens the reply. That sends it to that model's provider, which can be another one than the chat's.
Check the text, pick a note or start a new one, and save. Nothing is saved before that.

The brain refuses text that looks like a password or key.
