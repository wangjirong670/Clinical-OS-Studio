export function App() {
  return (
    <main
      className="flex min-h-full items-center justify-center px-6 py-12"
      style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--ink-primary)' }}
    >
      <div className="w-full max-w-[var(--reader-max-width)] space-y-3">
        <p className="text-xs tracking-wide" style={{ color: 'var(--ink-muted)' }}>
          Clinical-OS Studio
        </p>
        <h1 className="text-xl font-medium">素纸工作台已就绪</h1>
        <p className="text-sm leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
          面向临床工作流的极简 AI-Native 桌面前端地基已加载。
        </p>
      </div>
    </main>
  );
}

export default App;
