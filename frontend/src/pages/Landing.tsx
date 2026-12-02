import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { Logo } from '../components/Icons';
import { goToChapter, StoryThread, type Chapter } from '../components/story/StoryThread';
import { ThemeToggle } from '../components/ThemeToggle';
import { Concepts } from './landing/Concepts';
import { Finale } from './landing/Finale';
import { Languages } from './landing/Languages';
import { Modes } from './landing/Modes';
import { Opening } from './landing/Opening';
import { Problem } from './landing/Problem';
import { Transformation } from './landing/Transformation';
import { WorkspaceReveal } from './landing/WorkspaceReveal';

/** The eight chapters, in reading order, and the background light of each. */
const CHAPTERS: (Chapter & { atmo: string })[] = [
  { id: 'opening', label: 'Code comes to life', atmo: 'opening' },
  { id: 'problem', label: 'What really happens', atmo: 'problem' },
  { id: 'how', label: 'Four moves', atmo: 'transformation' },
  { id: 'examples', label: 'Examples', atmo: 'concepts' },
  { id: 'languages', label: 'Languages', atmo: 'languages' },
  { id: 'workspace', label: 'The workspace', atmo: 'workspace' },
  { id: 'modes', label: 'Explore and Challenge', atmo: 'modes' },
  { id: 'finale', label: 'Start', atmo: 'finale' },
];

/**
 * The landing page is one story told by one real run: the recorded bubble
 * sort, from text, to execution, to understanding. The amber thread shows how
 * far the story has run, and the background light shifts with each chapter.
 */
export function Landing() {
  useEffect(() => { document.title = 'CodeFlow: Understand every step. Visualize every flow.'; }, []);
  const [chapter, setChapter] = useState(0);
  const onChapter = useCallback((k: number) => setChapter(k), []);

  return (
    <div className="landing story">
      <div className="story-backdrop" aria-hidden="true">
        {CHAPTERS.map((c, k) => (
          <span key={c.id} className={`story-light${k === chapter ? ' is-on' : ''}`} style={{ '--atmo': `var(--atmo-${c.atmo})` } as CSSProperties} />
        ))}
      </div>
      <a className="skip-link" href="#problem" onClick={(e) => goToChapter('problem', e)}>Skip to the story</a>
      <header className="landing-nav">
        <div className="landing-nav-inner">
          <Logo />
          <nav className="landing-links" aria-label="Landing page">
            <a href="#how" onClick={(e) => goToChapter('how', e)}>How it works</a>
            <a href="#examples" onClick={(e) => goToChapter('examples', e)}>Examples</a>
            <a href="#languages" onClick={(e) => goToChapter('languages', e)}>Languages</a>
          </nav>
          <div className="landing-nav-actions">
            <ThemeToggle />
            <a className="button" href="#/workspace/bubble-sort" aria-label="Open the workspace">
              <span className="nav-long">Open the workspace</span><span className="nav-short" aria-hidden="true">Workspace</span>
            </a>
          </div>
        </div>
      </header>
      <StoryThread chapters={CHAPTERS} onChapter={onChapter} />

      <main>
        <Opening />
        <Problem />
        <Transformation />
        <Concepts />
        <Languages />
        <WorkspaceReveal />
        <Modes />
        <Finale />
      </main>

      <footer className="landing-footer">
        <p>
          The examples play recordings of real CPython runs. Your own Python runs in an isolated sandbox when the
          CodeFlow backend is running, and every step you see comes from that run.
        </p>
        <p>JavaScript, Java and C++ are shown for comparison and cannot run yet.</p>
      </footer>
    </div>
  );
}
