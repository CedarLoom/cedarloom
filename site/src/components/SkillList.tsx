import type {ReactNode} from 'react';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import {usePluginData} from '@docusaurus/useGlobalData';
import type {Skill, StartedBy} from '../../skills-plugin';
import Icon, {type IconName} from './Icon';
import styles from './SkillList.module.css';

const start: Record<StartedBy, [IconName, string]> = {
  you: ['person', 'you'],
  agent: ['bot', 'the agent'],
  both: ['bot', 'the agent, or you'],
};

export default function SkillList(): ReactNode {
  const skills = usePluginData('cedarloom-skills') as Skill[];
  const blob = useDocusaurusContext().siteConfig.customFields?.repoBlob as string;
  return (
    <ul className={styles.grid}>
      {skills.map((s) => {
        const [icon, label] = start[s.startedBy];
        return (
          <li key={s.name} className={styles.card}>
            <a className={styles.command} href={`${blob}/plugins/${s.plugin}/skills/${s.name}/SKILL.md`}>
              <code>
                /{s.plugin}:{s.name}
              </code>
            </a>
            <p className={styles.purpose}>{s.purpose}</p>
            <p className={styles.start}>
              <Icon name={icon} /> Started by {label}
            </p>
          </li>
        );
      })}
    </ul>
  );
}
