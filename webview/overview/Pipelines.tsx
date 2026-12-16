// Pipelines on the Overview: the card, every pipeline's latest runs, and one run. A pipeline's definition, a file that
// changes, is always shown apart from its runs, which are a record.

import { lastFinished, type Definition, type Outcome, type Pipeline, type PipelinesReady as Ready, type PipelinesState, type Reason, type Run, type RunState } from '../../src/studio/pipelines.mts';
import type { Pull } from '../../src/studio/pulls.mts';
import { When, plural } from '../shared.tsx';
import { mark } from './mark.mts';
import { Arriving, LiveCard, LiveScreen, NotRead, Refresh, type Act } from './Live.tsx';

export interface PipelinesNav {
  act: Act;
  list: () => void;
  run: (key: string) => void;
  browse: (key: string) => void;
  file: (key: string) => void;
  pull: (key: string) => void;
}

const OUTCOME: Record<Outcome, { mark: string; word: string; tone: 'ok' | 'warn' | 'bad' | 'quiet' }> = {
  succeeded: { mark: '✓', word: 'Succeeded', tone: 'ok' },
  partiallySucceeded: { mark: '!', word: 'Partly succeeded', tone: 'warn' },
  failed: { mark: '✗', word: 'Failed', tone: 'bad' },
  canceled: { mark: '–', word: 'Canceled', tone: 'quiet' },
  skipped: { mark: '–', word: 'Skipped', tone: 'quiet' },
  running: { mark: '…', word: 'Running', tone: 'quiet' },
  waiting: { mark: '…', word: 'Waiting', tone: 'quiet' },
  unknown: { mark: '?', word: 'Not known', tone: 'quiet' },
};

const REASON: Record<Reason, string> = {
  manual: 'Started by hand',
  push: 'A push',
  schedule: 'Its schedule',
  pullRequest: 'A pull request',
  pipeline: 'Another pipeline',
  other: 'Something else',
};

/** How many the card names; the rest are one click away. */
const ON_CARD = 5;

export function Result({ outcome }: { outcome: Outcome }) {
  const o = OUTCOME[outcome];
  return (
    <span className={`result result-${o.tone}`}>
      <span aria-hidden="true">{o.mark}</span> {o.word}
    </span>
  );
}

const Branch = ({ run }: { run: Run }) => (run.pull === null ? <code>{run.branch}</code> : <>pull request {run.pull}</>);

function Definitions({ state }: { state: Ready }) {
  return (
    <p className="definition">
      “Failed” counts the pipelines whose latest finished run failed, on any branch or pull request.{' '}
      {state.listed ? 'These are the pipelines the project file names.' : 'The project file names no pipelines, so these are the ones that build its Azure DevOps repositories.'}
      {state.more && ` Only the first ${state.items.length} are read.`}
    </p>
  );
}

function LastGood({ pipeline }: { pipeline: Pipeline }) {
  return pipeline.lastSucceededAt ? (
    <>
      Last succeeded <When iso={pipeline.lastSucceededAt} />
    </>
  ) : (
    <>No run has succeeded</>
  );
}

const RunLine = ({ label, run, nav }: { label: string; run: Run; nav: PipelinesNav }) => (
  <span className="row-detail">
    {label}{' '}
    <button type="button" className="link" onClick={() => nav.run(run.key)}>
      {run.number}
    </button>
    : <Result outcome={run.outcome} /> on <Branch run={run} />
  </span>
);

function Row({ pipeline, nav }: { pipeline: Pipeline; nav: PipelinesNav }) {
  const [latest] = pipeline.runs;
  const finished = lastFinished(pipeline);
  return (
    <li className="row">
      <span className="row-main">
        <span className="row-title">{pipeline.name}</span>
        {latest ? (
          <>
            <RunLine label="Latest" run={latest} nav={nav} />
            {finished && finished !== latest && <RunLine label="Last finished" run={finished} nav={nav} />}
            {latest.outcome !== 'succeeded' && (
              <span className="row-detail">
                <LastGood pipeline={pipeline} />
              </span>
            )}
          </>
        ) : (
          <span className="row-detail">No runs yet</span>
        )}
      </span>
    </li>
  );
}

export function PipelinesCard({ state, nav }: { state: PipelinesState; nav: PipelinesNav }) {
  return (
    <LiveCard
      id="pipelines"
      title="Pipelines"
      state={state}
      absent={{
        noProject: 'A project file at the top of this folder says which pipelines to look for.',
        notListed: 'The project file names no pipelines, and no repository on Azure DevOps to look for them by.',
        foot: 'No pipeline to read.',
      }}
      signIn="Sign in with your Microsoft work account to see how the latest runs went. Nothing can be started or changed from here."
      reading="Reading the pipelines…"
      refresh="pipelines.refresh"
      act={nav.act}
    >
      {(ready) => (
        <>
          {ready.items.length === 0 ? (
            <p className="muted">
              {ready.listed
                ? 'None of the pipelines in the project file could be read.'
                : 'No pipeline builds this project’s Azure DevOps repositories. If one lives elsewhere, add it to the project file under “pipelines”.'}
            </p>
          ) : (
            <>
              <p className="metric">
                <span className="metric-value">{ready.failing}</span>
                <span className="metric-label">of {plural(ready.items.length, 'pipeline', 'pipelines')} failed</span>
              </p>
              <ul className="rows">
                {ready.items.slice(0, ON_CARD).map((p) => (
                  <Row key={p.key} pipeline={p} nav={nav} />
                ))}
              </ul>
            </>
          )}
          <NotRead unread={ready.unread} />
          {ready.items.length > 0 && <Definitions state={ready} />}
          <div className="actions">
            {ready.items.length > 0 && (
              <button type="button" className="button button-quiet" onClick={nav.list}>
                See {ready.items.length > ON_CARD ? `all ${ready.items.length} pipelines` : 'the latest runs'}
              </button>
            )}
            <Refresh state={ready} type="pipelines.refresh" act={nav.act} />
          </div>
        </>
      )}
    </LiveCard>
  );
}

export function PipelinesList({ state, nav }: { state: Ready; nav: PipelinesNav }) {
  return (
    <LiveScreen title="Pipelines" state={state}>
      <NotRead unread={state.unread} />
      <Definitions state={state} />
      <Refresh state={state} type="pipelines.refresh" act={nav.act} />
      {state.items.map((p) => (
        <div key={p.key}>
          <h3>
            {p.name}
            {p.repository && <span className="muted-inline"> ({p.repository})</span>}
          </h3>
          {p.runs.length === 0 ? (
            <p className="muted">No runs yet.</p>
          ) : (
            <>
              <p className="muted">
                <LastGood pipeline={p} />
              </p>
              <table className="table table-runs">
                <thead>
                  <tr>
                    <th scope="col">Run</th>
                    <th scope="col">Branch</th>
                    <th scope="col">Result</th>
                    <th scope="col">Started by</th>
                    <th scope="col">Queued</th>
                  </tr>
                </thead>
                <tbody>
                  {p.runs.map((r) => (
                    <tr key={r.key}>
                      <td>
                        <button type="button" className="link" onClick={() => nav.run(r.key)}>
                          {r.number}
                        </button>
                      </td>
                      <td>
                        <Branch run={r} />
                      </td>
                      <td>
                        <Result outcome={r.outcome} />
                      </td>
                      <td>{REASON[r.reason]}</td>
                      <td>
                        <When iso={r.queuedAt} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </div>
      ))}
    </LiveScreen>
  );
}

function Described({ definition, open }: { definition: Definition; open: () => void }) {
  if (definition.kind === 'website') return <>Set up on the Azure DevOps website, not in a file</>;
  if (definition.kind === 'unknown') return <>Not known</>;
  return (
    <>
      <code>{definition.path}</code>
      {definition.repository && <> in {definition.repository}</>}{' '}
      {definition.here && (
        <button type="button" className="button button-quiet button-small" onClick={open}>
          Open the file
        </button>
      )}
      <p className="definition">
        {definition.here ? 'This opens the file as it is in your clone now. ' : 'The file is not in a clone on this computer. '}
        The run is a record of what happened once, and may have used another version of the file.
      </p>
    </>
  );
}

/** `pulls` is the list on the Pull requests card, which can be opened from here. */
export function RunScreen({ state, pipeline, run, found, pulls, nav }: { state: Ready; pipeline: Pipeline; run: Run; found: RunState | undefined; pulls: readonly Pull[]; nav: PipelinesNav }) {
  const detail = found?.detail;
  const pull = run.pull === null ? undefined : pulls.find((p) => p.number === run.pull && p.repository === pipeline.repository);
  return (
    <LiveScreen title={`${pipeline.name}, run ${run.number}`} state={state}>
      <dl className="facts">
        <dt>Result</dt>
        <dd>
          <Result outcome={run.outcome} />
        </dd>
        <dt>{run.pull === null ? 'Branch' : 'Checked'}</dt>
        <dd>
          {pull ? (
            <button type="button" className="link" onClick={() => nav.pull(pull.key)}>
              Pull request {mark(pull)}: {pull.title}
            </button>
          ) : (
            <Branch run={run} />
          )}
          {run.commit && (
            <>
              {' '}
              at <code>{run.commit}</code>
            </>
          )}
        </dd>
        <dt>Started by</dt>
        <dd>
          {REASON[run.reason]}
          {run.by && `, for ${run.by}`}
        </dd>
        <dt>Queued</dt>
        <dd>
          <When iso={run.queuedAt} />
        </dd>
        {run.startedAt && (
          <>
            <dt>Ran</dt>
            <dd>
              <When iso={run.startedAt} /> to {run.finishedAt ? <When iso={run.finishedAt} /> : 'now'}
            </dd>
          </>
        )}
        {detail && (
          <>
            <dt>{detail.parts === 'stages' ? 'Stages' : 'Jobs'}</dt>
            <dd>
              {detail.steps.length === 0 ? (
                'None recorded'
              ) : (
                <ol className="stages">
                  {detail.steps.map((s, i) => (
                    <li key={i}>
                      {s.name}: <Result outcome={s.outcome} />
                    </li>
                  ))}
                </ol>
              )}
            </dd>
            <dt>Pipeline definition</dt>
            <dd>
              <Described definition={detail.definition} open={() => nav.file(run.key)} />
            </dd>
          </>
        )}
      </dl>
      <Arriving found={found} />
      <button type="button" className="button button-quiet" onClick={() => nav.browse(run.key)}>
        Open in Azure DevOps
      </button>
    </LiveScreen>
  );
}
