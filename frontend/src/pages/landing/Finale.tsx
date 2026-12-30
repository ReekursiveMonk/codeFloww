import { Icon, Logo } from '../../components/Icons';
import { goToChapter } from '../../components/story/chapters';
import { Split } from '../../components/story/Split';

const COLUMNS = [
  { title: 'Product', links: [['Explore algorithms', '#/explore'], ['Write your own code', '#/playground'], ['Learn with AI', '#/learn']] },
  { title: 'Examples', links: [['Bubble sort', '#/workspace/bubble-sort'], ['Binary search', '#/workspace/binary-search'], ['Factorial', '#/workspace/factorial'], ['An off-by-one bug', '#/workspace/off-by-one']] },
];
const SECTIONS = [['How it works', 'how'], ['Examples', 'examples'], ['Languages', 'languages'], ['The workspace', 'workspace']];

export function Finale() {
  return (
    <footer id="finale" className="foot ink">
      <div className="shell">
        <div className="foot-cta">
          <h2 id="finale-title" tabIndex={-1} className="display-1"><Split lines={['Stop guessing.', 'Start understanding.']} stagger={100} /></h2>
          <a className="pill" href="#/playground">Write your own code<span className="pill-badge"><Icon name="arrow" /></span></a>
        </div>
        <div className="foot-cols">
          <div><Logo /><p>Code execution you can watch, one real step at a time.</p></div>
          {COLUMNS.map((c) => (
            <nav key={c.title} aria-label={c.title}><h3>{c.title}</h3><ul>{c.links.map(([name, href]) => <li key={href}><a href={href}>{name}</a></li>)}</ul></nav>
          ))}
          <nav aria-label="On this page"><h3>On this page</h3><ul>{SECTIONS.map(([name, id]) => <li key={id}><a href={`#${id}`} onClick={(e) => goToChapter(id, e)}>{name}</a></li>)}</ul></nav>
        </div>
        <p className="foot-note">
          The examples play recordings of real CPython runs. Your own Python, JavaScript, Java, C or C++ runs in an isolated
          sandbox once the CodeFlow backend and that language's image are set up, and every step you see comes from that run.
        </p>
      </div>
      <p className="watermark" aria-hidden="true">CODEFLOW</p>
    </footer>
  );
}
