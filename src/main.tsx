import '@fontsource/fira-sans-condensed/400.css';
import '@fontsource/fira-sans-condensed/500.css';
import '@fontsource/fira-sans-condensed/600.css';
import './ui/styles.css';
import { createRoot } from 'react-dom/client';
import { startPwa } from './pwa/register';
import { start } from './state/app';
import { startCapsuleer } from './state/capsuleer';
import { App } from './ui/App';

const root = createRoot(document.getElementById('root')!);

async function boot() {
  startPwa();
  try {
    await start();
    // A broken character store must not stop the rest of the application.
    await startCapsuleer().catch((e: unknown) => console.error(e));
    root.render(<App />);
  } catch (e) {
    root.render(
      <section className="boot" role="alert">
        <h1>NEXORA не запустилася</h1>
        <p>{e instanceof Error ? e.message : String(e)}</p>
        <button type="button" className="btn primary" onClick={() => location.reload()}>Спробувати ще раз</button>
      </section>,
    );
  }
}
void boot();
