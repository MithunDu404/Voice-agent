import { useState } from 'react';
import type { AgentTool } from 'voice-agent';
import { VoiceAgentWidget, VoiceSettingsPanel } from 'voice-agent/react';

/*
 * A tiny task list the agent can see and change by voice: "add buy milk", "what's left?", "I finished the
 * first one", "switch to dark mode". It shows the three things each app gives the agent: a system prompt,
 * context (what is on screen now) and tools.
 */

interface Task {
  id: number;
  title: string;
  done: boolean;
}

let nextId = 4;

export function App() {
  const [tasks, setTasks] = useState<Task[]>([
    { id: 1, title: 'Reply to the design review', done: false },
    { id: 2, title: 'Book train tickets', done: false },
    { id: 3, title: 'Water the plants', done: true },
  ]);
  const [dark, setDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches);
  const [showSettings, setShowSettings] = useState(false);

  const tools: AgentTool<any>[] = [
    {
      name: 'add_task',
      description: 'Add a task to the list.',
      parameters: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] },
      run: ({ title }: { title: string }) => {
        const t = { id: nextId++, title, done: false };
        setTasks((ts) => [...ts, t]);
        return { added: t };
      },
      label: (a: { title: string }) => `Added “${a.title}”`,
      // Said at once after it runs, instead of after the model writes it: about a second sooner.
      reply: (a: { title: string }, _out: unknown, lang: 'hi' | 'en') => (lang === 'hi' ? `“${a.title}” जोड़ दिया।` : `Added ${a.title}.`),
      // Undo shows on the step: it takes the new task away again.
      undo: (_a: unknown, out: { added: Task }) => setTasks((ts) => ts.filter((t) => t.id !== out.added.id)),
    },
    {
      name: 'complete_task',
      description: 'Mark a task done (or not done) by its id.',
      parameters: { type: 'object', properties: { id: { type: 'number' }, done: { type: 'boolean' } }, required: ['id'] },
      run: ({ id, done = true }: { id: number; done?: boolean }) => {
        if (!tasks.some((t) => t.id === id)) throw new Error(`no task ${id}`);
        setTasks((ts) => ts.map((t) => (t.id === id ? { ...t, done } : t)));
        return 'ok';
      },
      label: (a: { id: number; done?: boolean }) => `Marked task ${a.id} ${a.done === false ? 'not done' : 'done'}`,
    },
    {
      name: 'remove_task',
      description: 'Delete a task by its id. Only when the user clearly asks to delete it.',
      parameters: { type: 'object', properties: { id: { type: 'number' } }, required: ['id'] },
      // Deleting asks first: the agent says the question and the screen shows Confirm and Cancel.
      confirm: ({ id }: { id: number }) => `Remove “${tasks.find((t) => t.id === id)?.title ?? `task ${id}`}”?`,
      run: ({ id }: { id: number }) => {
        const at = tasks.findIndex((t) => t.id === id);
        if (at < 0) throw new Error(`no task ${id}`);
        const removed = tasks[at];
        setTasks((ts) => ts.filter((t) => t.id !== id));
        return { removed, at };
      },
      label: (_a: unknown, out: { removed: Task }) => `Removed “${out.removed.title}”`,
      undo: (_a: unknown, out: { removed: Task; at: number }) => setTasks((ts) => [...ts.slice(0, out.at), out.removed, ...ts.slice(out.at)]),
    },
    {
      name: 'set_theme',
      description: 'Switch the page between light and dark.',
      parameters: { type: 'object', properties: { theme: { type: 'string', enum: ['light', 'dark'] } }, required: ['theme'] },
      run: ({ theme }: { theme: 'light' | 'dark' }) => {
        setDark(theme === 'dark');
        return 'ok';
      },
      label: (a: { theme: string }) => `Switched to ${a.theme}`,
    },
  ];

  return (
    <div className="demo" data-theme={dark ? 'dark' : 'light'}>
      <header className="demo-head">
        <h1>Tasks</h1>
        <button type="button" className="demo-link" onClick={() => setShowSettings((s) => !s)}>
          {showSettings ? 'Close settings' : 'Voice settings'}
        </button>
      </header>

      {showSettings ? (
        <VoiceSettingsPanel />
      ) : (
        <ul className="demo-list">
          {tasks.map((t) => (
            <li key={t.id}>
              <label>
                <input
                  type="checkbox"
                  checked={t.done}
                  onChange={(e) => setTasks((ts) => ts.map((x) => (x.id === t.id ? { ...x, done: e.target.checked } : x)))}
                />
                <span className={t.done ? 'done' : ''}>{t.title}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
      <p className="demo-hint">
        Press the talk button and try: “add call mum tomorrow”, “what is left?”, “I booked the tickets”, “switch to dark mode”. Hindi works too.
      </p>

      <VoiceAgentWidget
        title="Task helper"
        agent={{
          system: 'You help the user manage a short task list. Be brief and practical.',
          context: () => `The task list now (id, title, done):\n${tasks.map((t) => `${t.id}. ${t.title}${t.done ? ' (done)' : ''}`).join('\n')}`,
          tools,
          keyterms: ['task', 'to-do'],
          suggestions: [{ label: 'What is left to do?' }, { label: 'Add a task' }, { label: 'Clear what is done', prompt: 'Remove every task that is done.' }],
        }}
      />
    </div>
  );
}
