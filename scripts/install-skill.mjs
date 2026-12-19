// Copies the add-voice-agent skill into ~/.claude/skills, so Claude Code can use it in any project.
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const to = join(homedir(), '.claude', 'skills', 'add-voice-agent');
const kit = fileURLToPath(new URL('..', import.meta.url))
  .replace(/\\/g, '/')
  .replace(/\/$/, '');
cpSync(new URL('../skill/add-voice-agent', import.meta.url), to, { recursive: true });
const skill = join(to, 'SKILL.md');
writeFileSync(skill, readFileSync(skill, 'utf8').replaceAll('{{KIT_DIR}}', kit));
console.log(`Installed the add-voice-agent skill in ${to}, pointing at the kit in ${kit}`);
