import { PageHeading } from './PageHeading';
import { useEffect, useState } from 'react';
import { repositoryStars, scrollPath } from './catalog';
import type { Scroll } from './model';
import { communityTopic, githubDiscovery, githubLogin, githubRepository, projectResults, scrollTopic,
  type CommunityRepo, type CommunitySnapshot, type ProjectIndex } from './community-model';

const base = import.meta.env.BASE_URL;
const unavailable: ProjectIndex = { status: 'unavailable', projects: [] };
const authorPath = (id: number) => '#/authors/' + id;
const href = (scroll: Scroll) => (scroll.package || scroll.certified) ? base + scrollPath(scroll.entry.id) : '#/scroll/' + scroll.entry.id;

export function ScrollAuthor({ scroll }: { scroll: Scroll }) {
  const { entry, metadata } = scroll;
  const profile = authorPath(entry.owner.githubId);
  const names = metadata.authors;
  const login = entry.owner.login;
  if (names.length === 1) {
    return <a className="author-link" href={profile}>{names[0]}
      {names[0].toLowerCase() !== login.toLowerCase() && <span className="author-handle"> · @{login}</span>}
    </a>;
  }
  return <>{names.join(', ')} · <a className="author-link" href={profile}>@{login}</a></>;
}


export function RepositoryStars({ scroll, snapshot }: { scroll: Scroll; snapshot?: CommunitySnapshot }) {
  const count = repositoryStars(scroll, snapshot);
  const freshness = snapshot?.generatedAt ? ` · GitHub snapshot ${snapshot.generatedAt}` : '';
  return <a className="repository-stars" href={scroll.entry.source.repository}
    title={`Stars belong to the source repository${freshness}`}>
    <span aria-hidden="true">☆</span> {count === undefined ? 'Repository stars unavailable' : `${count.toLocaleString('en')} repository stars`}
  </a>;
}

export function useCommunity() {
  const [snapshot, setSnapshot] = useState<CommunitySnapshot>();
  useEffect(() => {
    const controller = new AbortController();
    fetch(base + 'community.json', { signal: controller.signal }).then(async response => {
      if (!response.ok) return;
      const data: CommunitySnapshot = await response.json();
      if (data.version === 1 && data.projects && data.byScroll && data.repos && data.authors) setSnapshot(data);
    }).catch(() => undefined);
    return () => controller.abort();
  }, []);
  return snapshot;
}

function Freshness({ snapshot, index }: { snapshot?: CommunitySnapshot; index?: ProjectIndex }) {
  const date = snapshot && Number.isFinite(Date.parse(snapshot.generatedAt)) ? new Date(snapshot.generatedAt) : undefined;
  const stale = date && Date.now() - date.getTime() > 48 * 60 * 60 * 1000;
  return <p className="muted">
    {index?.status === 'unavailable' ? 'GitHub index unavailable. ' : index?.status === 'partial' ? 'GitHub results are incomplete. ' : ''}
    {date && <>{stale ? 'Stale snapshot from ' : 'Snapshot from '}<time dateTime={date.toISOString()}>{date.toLocaleString()}</time>.</>}
  </p>;
}

function ProjectCards({ projects, scrolls, topics }: {
  projects: CommunityRepo[]; scrolls: Scroll[]; topics: Record<string, string>;
}) {
  return <div className="results">{projects.filter(project => githubRepository.test(project.name)).map(project => {
    const [owner] = project.name.split('/');
    const associated = scrolls.filter(scroll => project.topics.includes(topics[scroll.entry.id]));
    return <article className="result" key={project.id}>
      <h3><a href={'https://github.com/' + project.name}>{project.name}</a></h3>
      {project.description && <p>{project.description}</p>}
      <p className="muted"><a href={Number.isSafeInteger(project.ownerId) && project.ownerId > 0 ? authorPath(project.ownerId) : 'https://github.com/' + owner}>{owner}</a> · {project.language || 'Language unavailable'} ·
        {' '}{project.stars ?? "—"} stars · {project.forks ?? "—"} forks · {project.license || 'License unavailable'}</p>
      {project.updated && <p className="muted">Updated <time dateTime={project.updated}>{new Date(project.updated).toLocaleDateString()}</time></p>}
      {associated.length > 0 && <p>Attributed EngiScrolls {associated.map((scroll, index) =>
        <span key={scroll.entry.id}>{index > 0 ? ', ' : ''}<a href={href(scroll)}>{scroll.metadata.title}</a></span>)}</p>}
    </article>;
  })}</div>;
}

function useTopics(scrolls: Scroll[]) {
  const [topics, setTopics] = useState<Record<string, string>>({});
  const ids = scrolls.map(scroll => scroll.entry.id).join(' ');
  useEffect(() => {
    let active = true;
    Promise.all(ids.split(' ').filter(Boolean).map(async id => [id, await scrollTopic(id)]))
      .then(entries => { if (active) setTopics(Object.fromEntries(entries)); }).catch(() => undefined);
    return () => { active = false; };
  }, [ids]);
  return topics;
}

export function CommunityProjects({ snapshot, scrolls }: { snapshot?: CommunitySnapshot; scrolls: Scroll[] }) {
  const [search, setSearch] = useState('');
  const [language, setLanguage] = useState('');
  const [association, setAssociation] = useState('');
  const [sort, setSort] = useState('updated');
  const topics = useTopics(scrolls);
  const index = snapshot?.projects ?? unavailable;
  const languages = [...new Set(index.projects.flatMap(project => project.language ? [project.language] : []))].sort();
  const results = projectResults(index.projects.filter(project => !association || project.topics.includes(topics[association])), search, language, sort);
  return <>
    <PageHeading label="Built with EngiScrolls" description={<>
      <p className="lead">Projects using the <code>engiscrolls</code> GitHub topic. Topic associations are self-declared attribution.</p>
      <a className="button" href={githubDiscovery(communityTopic)}>Discover projects on GitHub ↗</a>
    </>}>Community Projects</PageHeading>
    <Freshness snapshot={snapshot} index={index}/>
    <div className="panel project-filters">
      <label>Search projects<input type="search" value={search} onChange={event => setSearch(event.target.value)}/></label>
      <label>Language<select value={language} onChange={event => setLanguage(event.target.value)}>
        <option value="">All languages</option>{languages.map(value => <option key={value}>{value}</option>)}
      </select></label>
      <label>EngiScroll<select value={association} onChange={event => setAssociation(event.target.value)}>
        <option value="">All EngiScrolls</option>{scrolls.map(scroll => <option key={scroll.entry.id} value={scroll.entry.id}>{scroll.metadata.title}</option>)}
      </select></label>
      <label>Sort projects<select value={sort} onChange={event => setSort(event.target.value)}>
        <option value="updated">Recently updated</option><option value="stars">Stars</option>
        <option value="forks">Forks</option><option value="name">Name</option>
      </select></label>
    </div>
    {!!results.length ? <ProjectCards projects={results} scrolls={scrolls} topics={topics}/> :
      <p className="notice">{index.projects.length ? 'No matching projects.' : index.status === 'unavailable' ? 'Project metadata could not be loaded.' : 'No public projects found in this snapshot.'}</p>}
  </>;
}

export function AuthorProfile({ id, snapshot, scrolls }: { id: string; snapshot?: CommunitySnapshot; scrolls: Scroll[] }) {
  const publications = scrolls.filter(scroll => String(scroll.entry.owner.githubId) === id);
  const author = snapshot?.authors[id];
  const projects = [
    ...(snapshot?.projects.projects ?? []),
    ...Object.values(snapshot?.byScroll ?? {}).flatMap(index => index.projects),
  ].filter(project => String(project.ownerId) === id && githubRepository.test(project.name));
  const login = author?.login ?? projects[0]?.name.split('/')[0] ?? publications[0]?.entry.owner.login;
  if (!login || !githubLogin.test(login)) return <div className="notice"><h1>Author profile unavailable</h1><a href="#/catalog">Back to catalog</a></div>;
  const repositories = new Map(projects.map(project => [project.id, 'https://github.com/' + project.name]));
  for (const { entry } of publications) {
    const source = snapshot?.repos[entry.source.repositoryId];
    const currentName = source?.name;
    repositories.set(entry.source.repositoryId, currentName && githubRepository.test(currentName)
      ? 'https://github.com/' + currentName : entry.source.repository);
  }
  return <>
    <PageHeading label={author?.kind === 'Organization' ? 'About the organization' : 'About the author'}
      description={<><p className="author-handle">@{login}</p>{author?.bio && <p className="lead">{author.bio}</p>}</>}
    >{author?.name || login}</PageHeading>
    <div className="author-layout">
      <section className="panel author-publications">
        <h2>Published EngiScrolls</h2>
        {publications.length ? <ul className="author-scrolls">
          {publications.map(scroll => <li key={scroll.entry.id}>
            <p className="muted">{scroll.metadata.type} · v{scroll.metadata.version}</p>
            <h3><a href={href(scroll)}>{scroll.metadata.title}</a></h3>
            <p>{scroll.metadata.summary}</p>
          </li>)}
        </ul> : <p>No EngiScrolls published under this account.</p>}
      </section>
      <section className="panel author-repositories">
        <h2>GitHub</h2>
        <a className="button" href={'https://github.com/' + login}>@{login} on GitHub ↗</a>
        {author && <p className="muted">{author.publicRepos ?? "—"} public repositories · {author.followers ?? "—"} followers</p>}
        {repositories.size > 0 && <><h3>Source and community repositories</h3><ul>
          {[...repositories].map(([repositoryId, url]) => <li key={repositoryId}>
            <a href={url}>{url.slice('https://github.com/'.length)} ↗</a>
          </li>)}
        </ul></>}
        <Freshness snapshot={snapshot}/>
      </section>
    </div>
  </>;
}

export function ScrollCommunity({ scroll, scrolls, snapshot }: {
  scroll: Scroll; scrolls: Scroll[]; snapshot?: CommunitySnapshot;
}) {
  const { entry } = scroll;
  const topics = useTopics(scrolls);
  const source = snapshot?.repos[entry.source.repositoryId];
  const repo = source && githubRepository.test(source.name) ? 'https://github.com/' + source.name : entry.source.repository;
  const login = snapshot?.authors[entry.owner.githubId]?.login ?? entry.owner.login;
  const projectIndex = snapshot?.byScroll[entry.id] ?? unavailable;
  const rawTopic = 'engiscroll-' + entry.id.replace('/', '-');
  const topic = topics[entry.id] ?? (rawTopic.length <= 50 ? rawTopic : communityTopic);
  const other = scrolls.filter(item => item.entry.owner.githubId === entry.owner.githubId && item.entry.id !== entry.id);
  const issueText = encodeURIComponent('Scroll: ' + entry.id + '\nRevision: ' + entry.source.revision +
    '\n\nEnvironment:\n\nSteps to reproduce:\n\nExpected behavior:\n\nObserved behavior:\n\nVerified workaround (if any):\n');
  return <>
    <section className="panel">
      <h2>GitHub community</h2>
      <p><a href={authorPath(entry.owner.githubId)}>Author profile · @{login}</a></p>
      <ul className="community-links">
        <li><a href={repo}>Star on GitHub</a></li>
        <li><a href={'https://github.com/' + (githubLogin.test(login) ? login : entry.owner.login)}>Follow author on GitHub</a></li>
        {source?.issues !== false && <><li><a href={repo + '/issues'}>Repository Issues</a></li>
          <li><a href={repo + '/issues/new?body=' + issueText}>Report a Problem</a></li></>}
        {source?.discussions && <li><a href={repo + '/discussions'}>Discussions</a></li>}
        <li><a href={repo + '/forks'}>Forks</a></li>
        <li><a href={repo + '/pulls'}>Pull Requests</a></li>
        <li><a href={repo + '/fork'}>Contribute</a></li>
        <li><a href={repo + '/releases'}>Releases</a></li>
        <li><a href={repo + '/commits'}>Revision history</a></li>
      </ul>
      {source && <p className="muted">Source repository metrics · {source.stars ?? "—"} stars · {source.forks ?? "—"} forks</p>}
      <Freshness snapshot={snapshot}/>
    </section>
    <section className="panel"><h2>Projects built with this EngiScroll</h2>
      <p>Project owners declare this attribution using GitHub topics.</p>
      <p><a href={githubDiscovery(topic)}>Discover projects for this EngiScroll on GitHub ↗</a></p>
      <Freshness snapshot={snapshot} index={projectIndex}/>
      {projectIndex.projects.length ? <ProjectCards projects={projectIndex.projects} scrolls={scrolls} topics={topics}/> :
        <p>{projectIndex.status === 'unavailable' ? 'Project metadata could not be loaded.' : 'No matching public projects in this snapshot.'}</p>}
    </section>
    {other.length > 0 && <section className="panel"><h2>Other EngiScrolls by this author</h2><ul>
      {other.map(item => <li key={item.entry.id}><a href={href(item)}>{item.metadata.title}</a></li>)}
    </ul></section>}
  </>;
}
