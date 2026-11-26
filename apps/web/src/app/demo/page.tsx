import Link from 'next/link';

export const metadata = { title: 'Collab Todo — split-screen demo' };

const SCENARIOS = [
  [
    'Concurrent edit',
    'Click the same task in both panes, type different text, press Enter in both.',
  ],
  [
    'Delete while editing',
    'Bob starts editing a task; Alice deletes it → warning for Alice, restore option for Bob.',
  ],
  ['Concurrent drag & drop', 'Set latency to ~2s in both panes, then drag tasks in both at once.'],
  ['Offline', 'Tick “Simulate offline” in Bob’s pane, make changes on both sides, then untick.'],
  [
    'Rules',
    'Bob (member) cannot delete Alice’s tasks or completed tasks; Alice (admin) must confirm.',
  ],
];

/**
 * Two same-origin iframes, each with its own in-memory session (Alice and Bob), so a
 * reviewer can see realtime sync and conflicts without juggling two browsers.
 */
export default function DemoPage() {
  return (
    <div className="flex h-screen flex-col">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-1 border-b border-line px-4 py-2 text-xs">
        <span className="font-mono tracking-[0.25em] text-accent">/// SPLIT-SCREEN DEMO</span>
        {SCENARIOS.map(([title, hint]) => (
          <span
            key={title}
            title={hint}
            className="cursor-help text-muted underline decoration-dotted"
          >
            {title}
          </span>
        ))}
        <Link href="/" className="ml-auto text-muted hover:text-white">
          Open the app →
        </Link>
      </header>
      <div className="grid flex-1 grid-cols-1 md:grid-cols-2">
        {(['alice', 'bob'] as const).map((who) => (
          <section key={who} className="flex min-h-[50vh] flex-col border-line md:border-r">
            <div className="border-b border-line px-4 py-1.5 text-xs text-muted">
              {who === 'alice' ? 'Alice · admin' : 'Bob · member'}
            </div>
            <iframe src={`/demo/frame/${who}`} className="w-full flex-1" title={`${who} pane`} />
          </section>
        ))}
      </div>
    </div>
  );
}
