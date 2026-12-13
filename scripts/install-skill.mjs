// Copies the add-voice-agent skill into ~/.claude/skills, so Claude Code can use it in any project.
import { cpSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const to = join(homedir(), '.claude', 'skills', 'add-voice-agent');
cpSync(new URL('../skill/add-voice-agent', import.meta.url), to, { recursive: true });
console.log(`Installed the add-voice-agent skill in ${to}`);
