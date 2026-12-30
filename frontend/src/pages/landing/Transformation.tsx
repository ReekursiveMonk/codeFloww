import { Icon } from '../../components/Icons';
import { Reveal } from '../../components/story/Reveal';
import { Split } from '../../components/story/Split';
import { WORKSPACE_LINK } from './shared';

const STEPS = [
  { title: 'Pick or write a program', text: 'Start from the catalog, or type your own into the editor.', href: '#/explore' },
  { title: 'Run it for real', text: 'It runs in an isolated sandbox, and every step is recorded as it happens.', href: '#/playground' },
  { title: 'Step through it', text: 'Forwards and backwards, with variables, output and calls beside the picture.', href: WORKSPACE_LINK },
  { title: 'Ask why', text: 'Predict the next step in Challenge mode, or ask about an algorithm.', href: '#/learn' },
];

/** From text to understanding, in the order it happens. Each row opens the place where it is done. */
export function Transformation() {
  return (
    <section id="how" className="section shell" aria-labelledby="how-title">
      <div className="section-head">
        <p className="eyebrow">How it works</p>
        <h2 id="how-title" tabIndex={-1} className="display-2"><Split text="Four steps to understanding" stagger={60} /></h2>
      </div>
      <ol className="rows">
        {STEPS.map((s, i) => (
          <Reveal as="li" key={s.title} delay={i * 80}>
            <a href={s.href}>
              <span className="row-n" aria-hidden="true">0{i + 1}</span>
              <h3>{s.title}</h3>
              <p>{s.text}</p>
              <span className="row-badge"><Icon name="upRight" /></span>
            </a>
          </Reveal>
        ))}
      </ol>
    </section>
  );
}
