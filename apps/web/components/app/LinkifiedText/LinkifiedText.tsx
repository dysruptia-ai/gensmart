import React from 'react';
import { MESSAGE_LINK_REL, linkifySegments } from '@/lib/linkify';

export interface LinkifiedTextProps {
  text: string;
  /** Clase de los enlaces (cada vista los pinta a su manera). */
  linkClassName?: string;
}

/** web-78: el texto de un mensaje con sus enlaces http(s) que se abren con un clic, en otra pestaña. */
export default function LinkifiedText({ text, linkClassName }: LinkifiedTextProps) {
  return (
    <>
      {linkifySegments(text).map((seg, i) =>
        seg.type === 'link' ? (
          <a key={i} href={seg.href} target="_blank" rel={MESSAGE_LINK_REL} className={linkClassName}>
            {seg.text}
          </a>
        ) : (
          <React.Fragment key={i}>{seg.text}</React.Fragment>
        )
      )}
    </>
  );
}
