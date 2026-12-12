import {
  fourHourRange,
  priceRangePeriods,
  type PriceRanges,
  type ProjectProfile,
} from '../../src/coin-details';
import { HOUR, type Story } from '../../src/domain';
import type { Issued } from '../../src/outcomes';
import { usd, utc } from './format';
import { Icon } from './glyph';
import { EmptyState, Status } from './primitives';

export function CoinPriceRanges({ ranges }: { ranges: PriceRanges | null }) {
  return (
    <section className="surface data-panel">
      <div className="panel-heading">
        <div>
          <h2>Price ranges</h2>
          <p>Kraken USD highs and lows from closed hourly candles.</p>
        </div>
      </div>
      {ranges?.values.some(Boolean) ? (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Period</th>
                <th scope="col">Low</th>
                <th scope="col">High</th>
              </tr>
            </thead>
            <tbody>
              {priceRangePeriods.map(({ label, hours }, index) => {
                const range = ranges.values[index];
                return (
                  <tr key={label}>
                    <th scope="row">
                      {label}{' '}
                      <small className="range-period">
                        {hours === 24 ? '24h' : hours / 24 + 'd'}
                      </small>
                    </th>
                    {range ? (
                      <>
                        <td className="tabular">{usd(range.low)}</td>
                        <td className="tabular">{usd(range.high)}</td>
                      </>
                    ) : (
                      <td colSpan={2}>Incomplete candle history</td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState icon="chart" title="Waiting for 24 consecutive hourly candles" />
      )}
      {ranges && <div className="panel-footer">Windows ending {utc(ranges.asOf)}</div>}
    </section>
  );
}

export function CoinOutlook({ signal, state }: { signal?: Issued; state: string }) {
  const active = signal && ['BULLISH', 'BEARISH', 'WATCH'].includes(state);
  const range = active ? fourHourRange(signal.closes, signal.mid) : null;
  const digits = range && range.high < 1 ? 8 : 2;
  return (
    <section className="surface data-panel">
      <div className="panel-heading">
        <div>
          <h2>Four-hour volatility</h2>
          {active && <p>Horizon ends {utc(signal.issued + 4 * HOUR)}</p>}
        </div>
        <Status state={state} />
      </div>
      {active ? (
        <div className="research-body">
          <strong>
            {state === 'BULLISH'
              ? 'Upward bias'
              : state === 'BEARISH'
                ? 'Downward bias'
                : 'No directional call'}
          </strong>
          {range && (
            <div className="outlook-range">
              <span>Estimated USD range</span>
              <strong className="tabular">
                {usd(range.low, digits)} to {usd(range.high, digits)}
              </strong>
              <small>
                Based on the median absolute move across {range.samples} recent four-hour intervals,
                applied to the signal midprice.
              </small>
            </div>
          )}
        </div>
      ) : (
        <EmptyState icon="radar" title="Waiting for a usable hourly signal" />
      )}
      <p className="panel-footer">The price forecast appears when a current signal has technical and news coverage.</p>
    </section>
  );
}

function ResourceLink({ href, children }: { href: string; children: string }) {
  return (
    <a
      className="secondary-button research-link"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
    >
      {children} <Icon name="external" />
    </a>
  );
}

export function CoinProject({ name, profile }: { name: string; profile?: ProjectProfile | null }) {
  return (
    <section className="surface data-panel">
      <div className="panel-heading">
        <div>
          <h2>About {name}</h2>
          {profile?.type && <p>{profile.type === 'coin' ? 'Native coin' : 'Token'}</p>}
        </div>
      </div>
      {profile ? (
        <>
          <div className="research-body">
            <p className="project-description">
              {profile.description || 'Project description unavailable.'}
            </p>
            {(profile.website || profile.sourceCode || profile.whitepaper) && (
              <div className="research-links" aria-label="Project resources">
                {profile.website && (
                  <ResourceLink href={profile.website}>Project website</ResourceLink>
                )}
                {profile.sourceCode && (
                  <ResourceLink href={profile.sourceCode}>Source code</ResourceLink>
                )}
                {profile.whitepaper && (
                  <ResourceLink href={profile.whitepaper}>Whitepaper</ResourceLink>
                )}
              </div>
            )}
          </div>
          {profile.source && (
            <div className="panel-footer">
              <a href={profile.source.url}>Powered by {profile.source.name}</a>
            </div>
          )}
        </>
      ) : (
        <EmptyState
          icon="layers"
          title={
            profile === null ? 'Project profile unavailable' : 'Waiting for the project profile'
          }
        />
      )}
    </section>
  );
}

export function CoinThreads({
  name,
  id,
  reddit,
  forum,
}: {
  name: string;
  id: string;
  reddit?: string;
  forum?: string;
}) {
  const query = encodeURIComponent(name === id ? id + ' crypto' : name);
  return (
    <section className="surface data-panel">
      <div className="panel-heading">
        <div>
          <h2>Discussion threads</h2>
          <p>Browse public conversations about {name}.</p>
        </div>
      </div>
      <div className="research-body research-links">
        <ResourceLink href={'https://www.threads.com/search?q=' + query}>
          Search Threads
        </ResourceLink>
        <ResourceLink href={reddit ?? 'https://www.reddit.com/search/?q=' + query}>
          {reddit ? 'Reddit community' : 'Search Reddit'}
        </ResourceLink>
        {forum && <ResourceLink href={forum}>Project forum</ResourceLink>}
      </div>
    </section>
  );
}

export function HeadlineList({ stories }: { stories: Story[] }) {
  return (
    <ul className="headline-list">
      {stories.map((story) => (
        <li key={story.url}>
          <a href={story.url}>
            {story.title} <Icon name="external" />
          </a>
          <small>
            {story.source} · {utc(story.published)}
          </small>
        </li>
      ))}
    </ul>
  );
}
