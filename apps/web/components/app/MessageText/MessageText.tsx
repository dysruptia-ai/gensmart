import React from 'react';
import LinkifiedText from '@/components/app/LinkifiedText/LinkifiedText';
import { parseMessage, type FormatOptions, type FormatPiece } from '@/lib/message-format';
import styles from './MessageText.module.css';

export interface MessageTextProps extends FormatOptions {
  text: string;
  /** Clase de los enlaces (cada vista los pinta a su manera). */
  linkClassName?: string;
}

const TAG = { bold: 'strong', em: 'em', strike: 's' } as const;

function Pieces({ pieces, linkClassName }: { pieces: FormatPiece[]; linkClassName?: string }) {
  return (
    <>
      {pieces.map((p, i) => {
        if (p.kind === 'text') return <LinkifiedText key={i} text={p.text} linkClassName={linkClassName} />;
        if (!('pieces' in p)) return <code key={i} className={styles.code}>{p.text}</code>;
        const Tag = TAG[p.kind];
        return (
          <Tag key={i}>
            <Pieces pieces={p.pieces} linkClassName={linkClassName} />
          </Tag>
        );
      })}
    </>
  );
}

/**
 * web-106: el texto de un mensaje con el formato que vio el cliente (negrita, cursiva, listas) y sus enlaces.
 * El contenedor debe ser un `div` con `white-space: pre-wrap`. React escapa el contenido: nunca es HTML.
 */
export default function MessageText({ text, linkClassName, singleStar }: MessageTextProps) {
  const blocks = parseMessage(text, { singleStar });
  return (
    <>
      {blocks.map((b, i) => {
        if (b.kind === 'line') {
          return (
            <React.Fragment key={i}>
              {i > 0 && blocks[i - 1]!.kind === 'line' && '\n'}
              <Pieces pieces={b.pieces} linkClassName={linkClassName} />
              {/* una línea vacía junto a una lista conserva su espacio */}
              {b.pieces.length === 0 && blocks[i + 1]?.kind === 'list' && '\n'}
            </React.Fragment>
          );
        }
        const List = b.ordered ? 'ol' : 'ul';
        return (
          <List key={i} className={b.ordered ? styles.ordered : styles.list}>
            {b.items.map((item, j) => (
              <li key={j} value={item.value ?? undefined}>
                <Pieces pieces={item.pieces} linkClassName={linkClassName} />
              </li>
            ))}
          </List>
        );
      })}
    </>
  );
}
