import type {ReactNode} from 'react';
import {usePluginData} from '@docusaurus/useGlobalData';
import useBrokenLinks from '@docusaurus/useBrokenLinks';
import CodeBlock from '@theme/CodeBlock';
import Heading from '@theme/Heading';
import type {ExtensionDocs, Field, Key} from '../../extension-plugin';
import styles from './SettingsReference.module.css';

const useDocs = () => usePluginData('cedarloom-extension') as ExtensionDocs;

// Text with its backticked parts as code.
const rich = (text: string): ReactNode => text.split('`').map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part));
const codes = (names: string[]): ReactNode => (names.length ? rich(names.map((name) => `\`${name}\``).join(', ')) : 'none');

function Table({head, rows}: {head: string[]; rows: ReactNode[][]}): ReactNode {
  return (
    <div className={styles.scroll}>
      <table>
        <thead>
          <tr>
            {head.map((name) => (
              <th key={name}>{name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((cells, i) => (
            <tr key={i}>
              {cells.map((cell, j) => (
                <td key={j}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const Keys = ({keys}: {keys: Key[]}): ReactNode => (
  <Table head={['Key', 'Required', 'What it is', 'Must be']} rows={keys.map(({key, required, rule, meaning}) => [<code>{key}</code>, required ? 'yes' : 'no', rich(meaning), rule])} />
);

const Fields = ({fields}: {fields: Field[]}): ReactNode => (
  <Table
    head={['Field', 'Required', 'Type', 'Limits']}
    rows={fields.map(({path, required, type, limits, description}) => [
      <code>{path}</code>,
      required ? 'yes' : 'no',
      type,
      <>
        {rich(limits)}
        {limits && description && '. '}
        {description}
      </>,
    ])}
  />
);

/** A file of the example extension as it is in site/extension-example/. */
export function ExampleFile({name}: {name: string}): ReactNode {
  const text = useDocs().example[name];
  if (text === undefined) throw new Error(`extension-plugin.ts reads no example file ${name}`);
  return (
    <CodeBlock language={name.endsWith('.json') ? 'json' : 'js'} title={name}>
      {text}
    </CodeBlock>
  );
}

/** The manifest's own keys. */
export const ManifestKeys = (): ReactNode => <Keys keys={useDocs().reference.manifest} />;

/** The keys of each contribution point, one section each, with the point's name as its id. */
export function PointKeys(): ReactNode {
  const links = useBrokenLinks();
  return useDocs().reference.points.map(({point, keys}) => {
    links.collectAnchor(point);
    return (
      <section key={point}>
        <Heading as="h3" id={point}>
          <code>{point}</code>
        </Heading>
        <Keys keys={keys} />
      </section>
    );
  });
}

/** What each UI slot takes. */
export const SlotTable = (): ReactNode => (
  <Table
    head={['Slot', 'View kinds', 'Actions', 'Settings', 'Keys of when', 'Roles']}
    rows={useDocs().reference.slots.map(({slot, viewKinds, rowKey, settings, whenKeys, roles}) => [
      <code>{slot}</code>,
      codes(viewKinds),
      rowKey ? rich(`yes, with \`"row": "${rowKey}"\``) : 'yes',
      settings ? 'yes' : 'no',
      codes(whenKeys),
      codes(roles),
    ])}
  />
);

/** The values a when key takes. */
export function WhenTable(): ReactNode {
  const {when, maxWhenValues} = useDocs().reference;
  return <Table head={['Key', 'A value must be']} rows={[...when.map(({key, rule}) => [<code>{key}</code>, rule]), ['Any of them', `one value, or a list of 1 to ${maxWhenValues} different ones`]]} />;
}

/** The data each view kind draws. */
export const ViewData = (): ReactNode =>
  useDocs().reference.views.map(({kind, fields}) => (
    <section key={kind}>
      <p>
        <code>{kind}</code>:
      </p>
      <Fields fields={fields} />
    </section>
  ));

const Forms = ({name, forms}: {name: string; forms: Field[][]}): ReactNode =>
  forms.map((fields, i) => (
    <div key={i}>
      <p>{forms.length > 1 ? `${name}, form ${i + 1} of ${forms.length}:` : `${name}:`}</p>
      <Fields fields={fields} />
    </div>
  ));

/** What each subcommand of each provider capability takes and prints. */
export function ProviderSchemas(): ReactNode {
  const links = useBrokenLinks();
  return useDocs().reference.providers.map(({capability, subcommands}) => {
    const id = `provider-${capability}`;
    links.collectAnchor(id);
    return (
      <section key={capability}>
        <Heading as="h3" id={id}>
          <code>{capability}</code>
        </Heading>
        {subcommands.map(({name, input, output}) => (
          <details key={name}>
            <summary>
              <code>{name}</code>
            </summary>
            {input && <Forms name="Takes" forms={input} />}
            <Forms name="Prints" forms={output} />
          </details>
        ))}
      </section>
    );
  });
}

/** The limits of a run, or those of a JSON Schema in a manifest. */
export const LimitTable = ({of}: {of: 'limits' | 'schema'}): ReactNode => (
  <Table head={['What', 'Limit']} rows={useDocs().reference[of].map(([what, limit]) => [rich(what), rich(limit)])} />
);
