import type {ReactNode} from 'react';
import {usePluginData} from '@docusaurus/useGlobalData';
import useBrokenLinks from '@docusaurus/useBrokenLinks';
import Heading from '@theme/Heading';
import type {SettingsGroup} from '../../settings-plugin';
import styles from './SettingsTable.module.css';

// One table per group of cedarloom.json settings, read from the schema when the site builds. Each row's id is its dotted path with hyphens, for links.
export default function SettingsTable(): ReactNode {
  const groups = usePluginData('cedarloom-settings') as SettingsGroup[];
  // The build checks links to a row's id only for ids it is told about.
  const links = useBrokenLinks();
  for (const group of groups) for (const s of group.settings) links.collectAnchor(s.id);
  return groups.map((group) => (
    <section key={group.id}>
      <Heading as="h3" id={group.id}>
        {group.id === 'top-level' ? group.title : <code>{group.title}</code>}
      </Heading>
      {group.intro && <p>{group.intro}</p>}
      <div className={styles.scroll}>
        <table>
          <thead>
            <tr>
              <th>Setting</th>
              <th>Type</th>
              <th>Allowed values</th>
              <th>Default</th>
              <th>What it does, and when to change it</th>
            </tr>
          </thead>
          <tbody>
            {group.settings.map((s) => (
              <tr key={s.id} id={s.id}>
                <td>
                  <code>{s.path}</code>
                </td>
                <td>{s.type}</td>
                <td>{s.allowed ?? ''}</td>
                <td>{s.fallback.literal ? <code>{s.fallback.text}</code> : s.fallback.text}</td>
                <td className={styles.description}>{s.description}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  ));
}
