import { useCallback, useEffect, useState } from 'react';
import { AppNav } from '../components/AppNav';
import { goToChapter } from '../components/story/chapters';
import { startLenis } from '../fx/lenis';
import { useClock } from '../hooks/useClock';
import { About, Band } from './landing/About';
import { Concepts } from './landing/Concepts';
import { Finale } from './landing/Finale';
import { Languages } from './landing/Languages';
import { introWanted, Loader } from './landing/Loader';
import { Modes } from './landing/Modes';
import { Opening } from './landing/Opening';
import { Problem } from './landing/Problem';
import { Stats } from './landing/Stats';
import { Transformation } from './landing/Transformation';
import { WorkspaceReveal } from './landing/WorkspaceReveal';

/** Everything on this page is sized in rem, so on very large screens it grows with the window. */
function useLargeScreens() {
  useEffect(() => {
    const root = document.documentElement;
    const fit = () => { root.style.fontSize = window.innerWidth > 1920 ? `${16 * (1 + ((window.innerWidth - 1920) / 1920) * 0.6666)}px` : ''; };
    fit();
    window.addEventListener('resize', fit);
    return () => { window.removeEventListener('resize', fit); root.style.fontSize = ''; };
  }, []);
}

function Clock() {
  const { time, date } = useClock();
  return <p className="clock"><span>Local time</span><b>{time}</b><span>{date}</span></p>;
}

/** The landing page: one real run, the recorded bubble sort, from text to understanding. */
export function Landing() {
  const [ready, setReady] = useState(() => !introWanted());
  const done = useCallback(() => setReady(true), []);
  useEffect(() => { document.title = 'CodeFlow: Understand every step. Visualize every flow.'; }, []);
  useEffect(startLenis, []);
  useLargeScreens();

  return (
    <div className={`landing${ready ? ' is-ready' : ''}`}>
      {!ready && <Loader onDone={done} />}
      <a className="skip-link" href="#about" onClick={(e) => goToChapter('about', e)}>Skip to content</a>
      <div className="landing-nav"><AppNav current="home"><Clock /></AppNav></div>
      <main>
        <Opening ready={ready} />
        <About />
        <Band />
        <Problem />
        <Concepts />
        <Transformation />
        <Languages />
        <WorkspaceReveal />
        <Modes />
        <Stats />
      </main>
      <Finale />
    </div>
  );
}
