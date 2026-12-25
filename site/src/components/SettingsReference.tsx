import type {ReactNode} from 'react';
import {usePluginData} from '@docusaurus/useGlobalData';
import useBrokenLinks from '@docusaurus/useBrokenLinks';
import CodeBlock from '@theme/CodeBlock';
import Heading from '@theme/Heading';
import type {Field, Settings} from '../../settings-plugin';
import styles from './SettingsReference.module.css';

function Facts({field}: {field: Field}): ReactNode {
  return (
    <p>
      <strong>Type</strong> {field.type}
      {field.allowed && (
        <>
          {' · '}
          <strong>Allowed</strong> {field.allowed}
        </>
      )}
      {' · '}
      {field.required ? (
        <strong>Required</strong>
      ) : (
        <>
          <strong>Default</strong> {field.fallback.literal ? <code>{field.fallback.text}</code> : field.fallback.text}
        </>
      )}
    </p>
  );
}

function SameAs({field}: {field: Field}): ReactNode {
  return (
    field.sameAs && (
      <p>
        Its fields are listed under{' '}
        <a href={`#${field.sameAs.id}`}>
          <code>{field.sameAs.path}</code>
        </a>
        .
      </p>
    )
  );
}

// The title of a host.json setting, for the hand-written section; a path the form lacks fails the build.
export function HostTitle({path}: {path: string}): ReactNode {
  const title = (usePluginData('cedarloom-settings') as Settings).hostTitles[path];
  if (!title) throw new Error(`host.json has no setting ${path}`);
  return title;
}

// An overview table, then one section per cedarloom.json setting with its fields, read from the schema when the site builds. Each id is the setting's dotted path with hyphens, for links.
export default function SettingsReference(): ReactNode {
  const {settings} = usePluginData('cedarloom-settings') as Settings;
  // The build checks links to an id only for ids it is told about.
  const links = useBrokenLinks();
  for (const s of settings) for (const f of [s, ...s.fields]) links.collectAnchor(f.id);
  return (
    <>
      <div className={styles.scroll}>
        <table>
          <thead>
            <tr>
              <th>Setting</th>
              <th>Type</th>
              <th>Default</th>
            </tr>
          </thead>
          <tbody>
            {settings.map((s) => (
              <tr key={s.id}>
                <td>
                  {s.title}
                  <br />
                  <a href={`#${s.id}`}>
                    <code>{s.path}</code>
                  </a>
                </td>
                <td>{s.type}</td>
                <td>{s.fallback.literal ? <code>{s.fallback.text}</code> : s.fallback.text}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {settings.map((s) => (
        <section key={s.id}>
          <Heading as="h3" id={s.id}>
            {s.title} <code>{s.path}</code>
          </Heading>
          <Facts field={s} />
          <p>{s.description}</p>
          <SameAs field={s} />
          <CodeBlock language="json">{s.example}</CodeBlock>
          {s.fields.length > 0 && (
            <dl>
              {s.fields.map((f) => (
                <div key={f.id}>
                  <dt id={f.id}>
                    {f.title} <code>{f.path}</code>
                  </dt>
                  <dd>
                    <Facts field={f} />
                    <p>{f.description}</p>
                    <SameAs field={f} />
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </section>
      ))}
    </>
  );
}
