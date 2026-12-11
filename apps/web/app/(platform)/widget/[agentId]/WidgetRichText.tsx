import React from 'react';
import LinkifiedText from '@/components/app/LinkifiedText/LinkifiedText';
import { parseWidgetMarkdown } from '@/lib/widget-markdown';
import styles from './widget.module.css';

export interface WidgetRichTextProps {
  text: string;
  /** Mensajes del agente o del equipo: con markdown corto. Los del visitante: texto tal cual. */
  markdown: boolean;
}

/** web-78: texto de un mensaje del widget, con enlaces que se abren con un clic (sin HTML crudo). */
export default function WidgetRichText({ text, markdown }: WidgetRichTextProps) {
  if (!markdown) {
    return (
      <span className={styles.msgText}>
        <LinkifiedText text={text} linkClassName={styles.msgLink} />
      </span>
    );
  }
  const lines = parseWidgetMarkdown(text);
  return (
    <span className={styles.msgText}>
      {lines.map((line, i) => {
        const pieces = line.pieces.map((p, j) =>
          p.kind === 'code' ? (
            <code key={j} className={styles.msgCode}>
              {p.text}
            </code>
          ) : p.kind === 'bold' ? (
            <strong key={j}>
              <LinkifiedText text={p.text} linkClassName={styles.msgLink} />
            </strong>
          ) : p.kind === 'em' ? (
            <em key={j}>
              <LinkifiedText text={p.text} linkClassName={styles.msgLink} />
            </em>
          ) : (
            <LinkifiedText key={j} text={p.text} linkClassName={styles.msgLink} />
          )
        );
        return (
          <React.Fragment key={i}>
            {i > 0 && !line.heading && !lines[i - 1]!.heading && <br />}
            {line.heading ? <strong className={styles.msgHeading}>{pieces}</strong> : pieces}
          </React.Fragment>
        );
      })}
    </span>
  );
}
