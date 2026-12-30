import { useEffect, useMemo, useRef, useState } from 'react';
import { AppNav } from '../components/AppNav';
import { Icon } from '../components/Icons';
import { CodeBlock } from '../components/editor/CodeBlock';
import { rank } from '../core/search';
import { aiSearch, aiStatus } from '../data/ai';
import { CATEGORY_ORDER, loadAlgorithms, VIEW_NAMES, type Algorithm } from '../data/algorithms';
import { LANGUAGES, type LanguageId } from '../data/languages';

const DIFFICULTIES = ['beginner', 'intermediate', 'advanced'] as const;

/**
 * Explore algorithms: search the catalog by name, topic, data structure or a
 * description of what you need, read about one, and open any implementation in
 * the workspace, where it is run for real. Searching works without the backend;
 * "Ask AI" interprets a description and can only pick entries that exist.
 */
export function Explore({ selectedId }: { selectedId: string | undefined }) {
  const [all, setAll] = useState<Algorithm[] | null>(null);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const [difficulty, setDifficulty] = useState<string>('');
  const [aiReady, setAiReady] = useState<boolean | null>(null);
  const [aiResult, setAiResult] = useState<{ ids: string[]; note: string; source: string } | null>(null);
  const [asking, setAsking] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => { void loadAlgorithms().then(setAll); }, []);
  useEffect(() => { void aiStatus().then((r) => setAiReady(r.ok ? r.value.available : false)); }, []);
  useEffect(() => { document.title = 'Explore algorithms · CodeFlow'; }, []);
  useEffect(() => { setAiResult(null); }, [query]);

  const results = useMemo(() => {
    if (!all) return [];
    let list: { entry: Algorithm; matched: string[] }[];
    if (aiResult) {
      list = aiResult.ids.map((id) => all.find((a) => a.id === id)).filter((a): a is Algorithm => !!a).map((entry) => ({ entry, matched: [] }));
    } else if (query.trim()) {
      list = rank(all, query).map((r) => ({ entry: r.entry, matched: r.matched }));
    } else {
      list = [...all]
        .sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category) || a.name.localeCompare(b.name))
        .map((entry) => ({ entry, matched: [] }));
    }
    return list.filter(({ entry }) => (!category || entry.category === category) && (!difficulty || entry.difficulty === difficulty));
  }, [all, query, category, difficulty, aiResult]);

  const selected = all?.find((a) => a.id === selectedId) ?? null;

  async function askAI() {
    if (!query.trim()) return;
    setAsking(true);
    const r = await aiSearch(query);
    setAsking(false);
    if (r.ok) setAiResult({ ids: r.value.results.map((x) => x.id), note: r.value.note, source: r.value.source });
    else setAiResult({ ids: [], note: r.failure.message, source: 'rules' });
  }

  // Browsing is grouped by category; a search keeps its ranking in one list.
  const groups: [string | null, typeof results][] = !aiResult && !query.trim()
    ? CATEGORY_ORDER.map((c) => [c, results.filter((r) => r.entry.category === c)] as [string, typeof results]).filter(([, list]) => list.length > 0)
    : [[null, results]];
  const list = useRef<HTMLDivElement>(null);
  // The open algorithm is visible in the list beside it, also when opened by a link.
  useEffect(() => {
    list.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
  }, [selectedId, all]);

  return (
    <div className="page explore" data-has-selection={selected ? 'true' : 'false'}>
      <AppNav current="explore" />
      <main className="page-main">
        <section className="explore-list" aria-label="Catalog">
          <div className="explore-top">
            <header className="page-head">
              {selected ? <h2 className="sr-only">All algorithms</h2> : <h1>Explore algorithms</h1>}
              <p>Read how one works, then open it and watch it run. Every step you see comes from a real run of the code.</p>
            </header>
            <form className="explore-search" role="search" onSubmit={(e) => { e.preventDefault(); if (aiReady) void askAI(); }}>
              <label htmlFor="explore-query" className="sr-only">Search algorithms</label>
              <span className="searchbox">
                <Icon name="search" />
                <input
                  id="explore-query" ref={input} type="search" className="input" value={query} autoComplete="off"
                  placeholder={selected ? 'Search the catalog' : 'Search by name, topic, data structure or what you need'}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </span>
              {aiReady && (
                <button type="submit" className="button" disabled={!query.trim() || asking} aria-busy={asking}>
                  {asking ? 'Asking…' : 'Ask AI'}
                </button>
              )}
            </form>
            <div className="explore-filters">
              <div className="chips" role="group" aria-label="Category">
                <button type="button" className="chip" aria-pressed={category === null} onClick={() => setCategory(null)}>All</button>
                {CATEGORY_ORDER.map((c) => (
                  <button key={c} type="button" className="chip" aria-pressed={category === c} onClick={() => setCategory(category === c ? null : c)}>{c}</button>
                ))}
              </div>
              <label className="field">
                <span>Level</span>
                <select className="select" value={difficulty} onChange={(e) => setDifficulty(e.target.value)}>
                  <option value="">Any</option>
                  {DIFFICULTIES.map((d) => <option key={d} value={d}>{d[0].toUpperCase() + d.slice(1)}</option>)}
                </select>
              </label>
            </div>
            {aiResult && (
              <p className="explore-note" role="status">
                {aiResult.source === 'ai' ? 'Chosen by AI from the catalog. ' : ''}{aiResult.note}
                {' '}<button type="button" className="button-link" onClick={() => setAiResult(null)}>Show keyword results</button>
              </p>
            )}
            {all && (
              <p className="explore-count" aria-live="polite">
                {results.length === 1 ? '1 algorithm' : `${results.length} algorithms`}
                {query.trim() && !aiResult ? ` match “${query.trim()}”` : ''}
              </p>
            )}
          </div>
          <div className="explore-results" ref={list}>
            {!all ? <p className="empty">Loading the catalog…</p> : results.length === 0 ? (
              <div className="empty">
                <strong>Nothing in the catalog matches</strong>
                <p>Try a broader word, such as “sort”, “graph” or “tree”{aiReady ? ', or Ask AI to interpret your description' : ''}.</p>
                <button type="button" className="button" onClick={() => { setQuery(''); setCategory(null); setDifficulty(''); }}>Clear search and filters</button>
              </div>
            ) : groups.map(([name, entries]) => (
              <section key={name ?? 'results'} className="explore-group">
                {name && <h2>{name} <span>{entries.length}</span></h2>}
                <ol>
                  {entries.map(({ entry }) => {
                    const written = LANGUAGES.filter((l) => entry.implementations[l.id]);
                    return (
                      <li key={entry.id}>
                        <a className="result" href={`#/explore/${entry.id}`} aria-current={entry.id === selectedId ? 'true' : undefined}>
                          <span className="result-main">
                            <span className="result-name">{entry.name}</span>
                            <span className="result-text">{entry.description}</span>
                          </span>
                          <span className="result-time" title="Average time">{entry.complexity.time.average}</span>
                          <span className="result-level">{entry.difficulty[0].toUpperCase() + entry.difficulty.slice(1)}</span>
                          <span className="result-langs">{written.length === LANGUAGES.length ? 'All five languages' : written.map((l) => l.name).join(', ')}</span>
                        </a>
                      </li>
                    );
                  })}
                </ol>
              </section>
            ))}
          </div>
        </section>
        {selected && (
          <section className="explore-detail" aria-label="Algorithm" key={selected.id}>
            <Detail entry={selected} all={all ?? []} />
          </section>
        )}
      </main>
    </div>
  );
}

function Detail({ entry, all }: { entry: Algorithm; all: Algorithm[] }) {
  const languages = LANGUAGES.filter((l) => entry.implementations[l.id]);
  const [language, setLanguage] = useState<LanguageId>(languages[0]?.id ?? 'python');
  useEffect(() => { setLanguage(languages[0]?.id ?? 'python'); }, [entry.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const impl = entry.implementations[language] ?? entry.implementations.python!;
  const shown = entry.implementations[language] ? language : 'python';
  return (
    <article className="algo-detail" aria-labelledby="algo-title">
      <p className="algo-back"><a href="#/explore">All algorithms</a></p>
      <header className="algo-head">
        <h1 id="algo-title">{entry.name}</h1>
        <p className="algo-meta">{entry.category}, {entry.difficulty}{entry.aliases.length ? `. Also called ${entry.aliases.join(', ')}` : ''}</p>
        <p className="algo-description">{entry.description}</p>
        <div className="algo-actions">
          <a className="button button-primary" href={`#/algorithm/${entry.id}/${shown}`}><Icon name="play" />Open in the workspace</a>
          {entry.sample && <a className="button" href={`#/workspace/${entry.sample}`}>Watch the recorded example</a>}
          <a className="button button-quiet" href={`#/learn/${entry.id}`}>Learn with AI</a>
        </div>
      </header>

      <div className="algo-body">
        <div className="algo-code">
          <div className="segmented" role="group" aria-label="Implementation language">
            {languages.map((l) => (
              <button key={l.id} type="button" aria-pressed={shown === l.id} onClick={() => setLanguage(l.id)}>{l.name}</button>
            ))}
          </div>
          <CodeBlock code={impl.code} language={shown} label={`${entry.name} in ${shown}`} />
        </div>
        <aside className="algo-facts" aria-label="Facts">
          <table className="complexity">
            <caption>Complexity</caption>
            <tbody>
              <tr><th scope="row">Best</th><td>{entry.complexity.time.best}</td></tr>
              <tr><th scope="row">Average</th><td>{entry.complexity.time.average}</td></tr>
              <tr><th scope="row">Worst</th><td>{entry.complexity.time.worst}</td></tr>
              <tr><th scope="row">Extra space</th><td>{entry.complexity.space}</td></tr>
            </tbody>
          </table>
          <div>
            <h2>What you will see</h2>
            <p>
              {impl.views.length
                ? <>The {impl.views.map((v) => VIEW_NAMES[v] ?? v).join(' and ')} view, drawn from the recording, with variables, output and calls beside it.</>
                : <>Code, variables, lists, calls and flow. There is no dedicated drawing for this one yet.</>}
            </p>
          </div>
          <div>
            <h2>Topics</h2>
            <p>{entry.topics.join(', ')}</p>
          </div>
          {entry.dataStructures.length > 0 && <div><h2>Data structures</h2><p>{entry.dataStructures.join(', ')}</p></div>}
          {entry.related.length > 0 && (
            <div>
              <h2>Related</h2>
              <p>
                {entry.related.map((id, i) => {
                  const other = all.find((a) => a.id === id);
                  return <span key={id}>{i ? ', ' : ''}<a href={`#/explore/${id}`}>{other?.name ?? id}</a></span>;
                })}
              </p>
            </div>
          )}
        </aside>
      </div>
    </article>
  );
}
